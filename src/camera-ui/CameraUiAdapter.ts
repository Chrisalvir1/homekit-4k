import { API_EVENT } from '@camera.ui/sdk';
import type { CameraDevice, PluginAPI, LoggerService, SensorLike, Disposable, RtpPacket } from '@camera.ui/sdk';
import type { CameraDeviceSource, ProbeStream } from '@camera.ui/sdk';
import type { LogInput, LogRecord } from '../types/diagnostics.ts';
import type { StreamCapabilities, VideoSourceRole } from '../types/media.ts';
import { CapabilityResolver } from '../capabilities/CapabilityResolver.ts';
import type { CameraCapabilityModel } from '../capabilities/CapabilityResolver.ts';
import { ServiceMapper } from '../services/ServiceMapper.ts';
import { withTimeout } from '../sessions/resilience.ts';
import { randomUUID, createHash } from 'node:crypto';
import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';
export interface CameraVideoSourceRef { sourceId: string; role: VideoSourceRole; roles: VideoSourceRole[]; declaredCodec?: string }
export interface VideoMediaLabSample {
  sessionId: string; cameraId: string; sourceId: string; format: 'RTP' | 'FMP4'; codec: 'h264' | 'hevc';
  startedAt: string; durationMs: number; videoOnly: true; packetCount?: number; payloadTypes?: number[];
  markerPackets?: number; timestampCount?: number; sequenceCount?: number; payloadBytes?: number; payloadDigest?: string;
  initSegmentBytes?: number; initSegmentDigest?: string; fragmentCount?: number; fragmentBytes?: number;
  fragmentDigests?: string[]; videoInfo?: { codec: string; codecString: string; width: number; height: number; fps: number };
  pipelineTrace: 'NOT_EXPOSED_BY_CAMERA_UI'; classification: 'UNKNOWN_NOT_VERIFIED'; status: 'COMPLETE' | 'FAILED'; error?: string;
}
export interface CameraView {
  id: string; name: string; connected: boolean; manufacturer?: string; model?: string;
  sources: StreamCapabilities[]; capabilities: CameraCapabilityModel;
  neutralServices: Record<keyof CameraCapabilityModel, boolean | null>;
  homekitState: 'NOT_PUBLISHED'; services: { id: string; type: string; connected: boolean;
    capabilities: string[]; values: Record<string, unknown>; sourcePluginId?: string }[];
}
const observableProperties = new Set(['detected', 'motion', 'pressed', 'on', 'brightness', 'level', 'charging', 'low', 'active']);
/** SDK boundary. Host references remain live; no URLs, probes or second camera catalog. */
export class CameraUiAdapter {
  private readonly assigned = new Map<string, CameraDevice>();
  private readonly sensors = new Map<string, SensorLike>();
  private readonly cameraSubscriptions = new Map<string, Disposable[]>();
  private readonly sensorSubscriptions = new Map<string, Disposable[]>();
  private activeVideoProbes = 0;
  private readonly activeMediaSamples = new Set<string>();
  private readonly redactor = new SecretRedactor();
  private emit: (event: LogInput) => void = () => undefined;
  private readonly resolver = new CapabilityResolver();
  private readonly mapper = new ServiceMapper();
  constructor(private readonly api: PluginAPI, private readonly logger: LoggerService) {}
  setObserver(observer: (event: LogInput) => void): void { this.emit = observer; }
  private change(stage: string, cameraId?: string, details?: unknown): void {
    this.emit({ severity: 'INFO', message: `Host ${stage}`, component: 'camera-ui', stage, cameraId, details });
  }
  private dispose(map: Map<string, Disposable[]>, id: string): void {
    const subscriptions = map.get(id) ?? []; map.delete(id);
    for (const sub of subscriptions) {
      try { sub.dispose(); } catch (error) {
        this.emit({ severity: 'ERROR', message: 'Host subscription cleanup failed', component: 'camera-ui',
          stage: 'cleanup', errorCode: 'SUBSCRIPTION_CLEANUP_FAILED', details: error });
      }
    }
  }
  attach(camera: CameraDevice): void {
    if (this.assigned.get(camera.id) === camera) return;
    this.release(camera.id);
    this.assigned.set(camera.id, camera);
    const subscriptions: Disposable[] = []; this.cameraSubscriptions.set(camera.id, subscriptions);
    try {
      if (camera.onConnected) subscriptions.push(camera.onConnected.subscribe(connected => this.change('connection', camera.id, { connected })));
      if (camera.onPropertyChange) subscriptions.push(camera.onPropertyChange(['name', 'sources', 'info', 'disabled'])
        .subscribe(change => this.change(`property.${change.property}`, camera.id, { property: change.property })));
      // Detection payloads may contain images/objects. Record only the event kind, never raw payloads.
      if (camera.onDetectionEvent) subscriptions.push(camera.onDetectionEvent.subscribe(event =>
        this.change(`detection.${event.type}`, camera.id, { type: event.type, origin: 'unknown' })));
      this.change('camera-added', camera.id);
    } catch (error) {
      this.dispose(this.cameraSubscriptions, camera.id);
      this.emit({ severity: 'ERROR', message: 'Camera observation failed', component: 'camera-ui', stage: 'attach', cameraId: camera.id, details: error });
    }
  }
  /** Resolve only the explicitly selected host camera; never enumerate the host inventory. */
  async resolveCamera(cameraIdOrName: string): Promise<CameraView | undefined> {
    const selector = cameraIdOrName.trim();
    if (!selector) return undefined;
    const camera = await this.api.deviceManager.getCamera(selector);
    if (!camera) return undefined;
    this.attach(camera);
    return this.snapshot().find(candidate => candidate.id === camera.id);
  }
  release(cameraId: string): void {
    this.dispose(this.cameraSubscriptions, cameraId);
    if (this.assigned.delete(cameraId)) this.change('camera-released', cameraId);
  }
  sensorAdded(sensor: SensorLike): void {
    if (this.sensors.get(sensor.id) === sensor) return;
    this.sensorReleased(sensor.id); this.sensors.set(sensor.id, sensor);
    const subscriptions: Disposable[] = []; this.sensorSubscriptions.set(sensor.id, subscriptions);
    const changed = (stage: string, details?: unknown) => this.emit({ severity: 'INFO', component: 'camera-ui', stage,
      sensorId: sensor.id, message: `Host ${stage}`, cameraId: sensor.assignedCameraIds.length === 1 ? sensor.assignedCameraIds[0] : undefined,
      details: { type: sensor.type, cameraIds: [...sensor.assignedCameraIds], sourcePluginId: sensor.pluginId,
        ...typeof details === 'object' && details !== null ? details : {} } });
    try {
      if (sensor.onPropertyChanged) subscriptions.push(sensor.onPropertyChanged.subscribe(event => {
        if (observableProperties.has(event.property)) changed(`sensor-value.${event.property}`, { property: event.property,
          value: typeof event.value === 'boolean' || typeof event.value === 'number' ? event.value : undefined,
          observedAt: event.timestamp });
      }));
      if (sensor.onCapabilitiesChanged) subscriptions.push(sensor.onCapabilitiesChanged.subscribe(() => changed('sensor-capabilities')));
      if (sensor.onConnectedChanged) subscriptions.push(sensor.onConnectedChanged.subscribe(connected => changed('sensor-connection', { connected })));
      if (sensor.onAssignmentChanged) subscriptions.push(sensor.onAssignmentChanged.subscribe(() => changed('sensor-assignment')));
      changed('sensor-added');
    } catch (error) {
      this.dispose(this.sensorSubscriptions, sensor.id);
      this.emit({ severity: 'ERROR', message: 'Sensor observation failed', component: 'camera-ui', stage: 'attach', details: error });
    }
  }
  sensorReleased(id: string): void { this.dispose(this.sensorSubscriptions, id); this.sensors.delete(id); }
  videoSources(cameraId: string): CameraVideoSourceRef[] {
    const camera = this.assigned.get(cameraId);
    if (!camera) return [];
    const sourceRoles = new Map<string, Set<VideoSourceRole>>();
    const assign = (source: CameraDeviceSource | undefined, role: VideoSourceRole) => {
      if (!source) return;
      const roles = sourceRoles.get(source._id) ?? new Set<VideoSourceRole>();
      roles.add(role); sourceRoles.set(source._id, roles);
    };
    assign(camera.streamSource, 'DEFAULT');
    assign(camera.highResolutionSource, 'HIGH');
    assign(camera.midResolutionSource, 'MEDIUM');
    assign(camera.lowResolutionSource, 'LOW');
    return camera.sources.flatMap(source => {
      const roles = [...(sourceRoles.get(source._id) ?? [])];
      if (!roles.length) {
        if (source.role === 'high-resolution') roles.push('HIGH');
        else if (source.role === 'mid-resolution') roles.push('MEDIUM');
        else if (source.role === 'low-resolution') roles.push('LOW');
      }
      if (!roles.length) return [];
      const role = roles.includes('DEFAULT') ? 'DEFAULT' : roles[0]!;
      return [{ sourceId: source._id, role, roles, declaredCodec: source.videoCodec }];
    });
  }
  async probeVideoSource(cameraId: string, sourceId: string, options: { signal?: AbortSignal; refresh?: boolean; timeoutMs?: number } = {}): Promise<ProbeStream | undefined> {
    const camera = this.assigned.get(cameraId);
    const source = camera?.sources.find(candidate => candidate._id === sourceId);
    if (!source) throw new Error('Unknown camera source');
    const timeoutMs = options.timeoutMs ?? 8_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('Invalid timeout');
    options.signal?.throwIfAborted();
    if (this.activeVideoProbes >= 2) throw new Error('Video probe capacity reached');
    this.activeVideoProbes++;
    // Camera.UI 1.4 exposes no AbortSignal for probeStream. Keep the capacity
    // slot until the host operation really settles, even if our local wait
    // times out, so repeated clicks cannot pile up unbounded host RPCs.
    const operation = Promise.resolve().then(() => source.probeStream(
      { video: true, audio: false, microphone: false }, options.refresh ?? false));
    const tracked = operation.finally(() => { this.activeVideoProbes--; });
    void tracked.catch(() => undefined);
    return await withTimeout(() => tracked, timeoutMs, options.signal);
  }
  /** Bounded video-only packet/box observation through the real Camera.UI SDK; never captures audio or media payloads. */
  async captureVideoMediaSample(cameraId: string, sourceId: string, format: 'RTP' | 'FMP4', codec: 'h264' | 'hevc', durationMs = 2_500): Promise<VideoMediaLabSample> {
    if (!Number.isSafeInteger(durationMs) || durationMs < 500 || durationMs > 5_000) throw new RangeError('Media sample duration must be 500–5000 ms');
    const camera = this.assigned.get(cameraId);
    const source = camera?.sources.find(candidate => candidate._id === sourceId);
    if (!source) throw new Error('Unknown camera source');
    const key = `${cameraId}\0${sourceId}`;
    if (this.activeMediaSamples.has(key)) throw new Error('A media sample is already running for this source');
    this.activeMediaSamples.add(key);
    const sessionId = `HK4K-MEDIA-${randomUUID()}`;
    const startedAt = new Date().toISOString();
    const sample: VideoMediaLabSample = { sessionId, cameraId, sourceId, format, codec, startedAt, durationMs,
      videoOnly: true, pipelineTrace: 'NOT_EXPOSED_BY_CAMERA_UI', classification: 'UNKNOWN_NOT_VERIFIED', status: 'FAILED' };
    const url = source.generateRTSPUrl({ video: true, audio: false });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (format === 'RTP') {
        const session = source.createRtpSession(url);
        const payloadDigest = createHash('sha256');
        const payloadTypes = new Set<number>(); const timestamps = new Set<number>(); const sequences = new Set<number>();
        let packetCount = 0; let markerPackets = 0; let payloadBytes = 0;
        const subscription = session.onVideoRtp.subscribe((packet: RtpPacket) => {
          packetCount++; payloadBytes += packet.payload.byteLength; payloadDigest.update(packet.payload);
          payloadTypes.add(packet.header.payloadType); timestamps.add(packet.header.timestamp); sequences.add(packet.header.sequenceNumber);
          if (packet.header.marker) markerPackets++;
        });
        try {
          await withTimeout(() => session.startStream({ video: { codec } }), 8_000);
          await new Promise<void>(resolve => { timer = setTimeout(resolve, durationMs); });
          sample.packetCount = packetCount; sample.payloadTypes = [...payloadTypes].sort((a, b) => a - b);
          sample.markerPackets = markerPackets; sample.timestampCount = timestamps.size; sample.sequenceCount = sequences.size;
          sample.payloadBytes = payloadBytes; sample.payloadDigest = payloadDigest.digest('hex'); sample.status = 'COMPLETE';
        } finally { if (timer) clearTimeout(timer); subscription.dispose(); await session.stop(); }
      } else {
        const session = source.createFmp4Session(url);
        const controller = new AbortController();
        const initSegment = session.initSegment;
        try {
          await withTimeout(() => session.startStream({ supportedVideoCodecs: [codec] }), 15_000);
          const init = await withTimeout(() => initSegment, 8_000);
          sample.initSegmentBytes = init.byteLength; sample.initSegmentDigest = createHash('sha256').update(init).digest('hex');
          if (session.videoInfo) sample.videoInfo = { ...session.videoInfo };
          const iterator = session.streamBoxes(controller.signal);
          const fragmentDigests: string[] = []; let fragmentBytes = 0;
          const deadline = Date.now() + durationMs;
          while (fragmentDigests.length < 8 && Date.now() < deadline) {
            const next = await withTimeout(() => iterator.next(), Math.max(250, deadline - Date.now()));
            if (next.done) break;
            fragmentBytes += next.value.byteLength;
            fragmentDigests.push(createHash('sha256').update(next.value).digest('hex'));
          }
          controller.abort(); await iterator.return?.();
          sample.fragmentCount = fragmentDigests.length; sample.fragmentBytes = fragmentBytes;
          sample.fragmentDigests = fragmentDigests; sample.status = fragmentDigests.length ? 'COMPLETE' : 'FAILED';
          if (!fragmentDigests.length) sample.error = 'No FMP4 media fragments arrived within the sample window.';
        } finally { controller.abort(); if (timer) clearTimeout(timer); await session.stop(); }
      }
      return sample;
    } catch (error) {
      sample.error = this.redactor.text(error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 500);
      return sample;
    } finally { if (timer) clearTimeout(timer); this.activeMediaSamples.delete(key); }
  }
  snapshot(): CameraView[] {
    return [...this.assigned.values()].flatMap(camera => {
      try {
        const roles = [['DEFAULT', camera.streamSource], ['HIGH', camera.highResolutionSource],
          ['MEDIUM', camera.midResolutionSource], ['LOW', camera.lowResolutionSource]] as const;
        const sources = this.resolver.resolve(camera.sources.map(source => ({ sourceId: source._id,
          roles: roles.filter(([, selected]) => selected?._id === source._id).map(([role]) => role),
          videoCodec: source.videoCodec, audioCodecs: source.audioCodecs ? [...source.audioCodecs] : undefined,
          talkbackDeclared: source.backchannelAudioCodec ? !source.backchannelDisabled : undefined,
          provenance: 'HOST_DECLARATION' })));
        const services = [...this.sensors.values()].filter(s => s.assignedCameraIds.includes(camera.id)).map(s => ({
          id: s.id, type: s.type, connected: s.connected, capabilities: [...(s.capabilities ?? [])], sourcePluginId: s.pluginId,
          values: Object.fromEntries(Object.entries(s.getValues?.() ?? {}).filter(([key, value]) =>
            observableProperties.has(key) && (typeof value === 'number' || typeof value === 'boolean'))),
        }));
        const capabilities = this.resolver.camera(services, sources);
        return [{ id: camera.id, name: camera.name, connected: camera.connected,
          manufacturer: camera.info?.manufacturer, model: camera.info?.model, homekitState: 'NOT_PUBLISHED' as const,
          sources, services, capabilities, neutralServices: this.mapper.neutral(capabilities) }];
      } catch (error) {
        this.emit({ severity: 'ERROR', message: 'Camera metadata unavailable', component: 'camera-ui', stage: 'snapshot',
          cameraId: camera.id, details: error }); return [];
      }
    });
  }
  lifecycle(start: () => void | Promise<void>, stop: () => void | Promise<void>): () => void {
    this.api.on(API_EVENT.FINISH_LAUNCHING, start); this.api.on(API_EVENT.SHUTDOWN, stop);
    return () => { this.api.off(API_EVENT.FINISH_LAUNCHING, start); this.api.off(API_EVENT.SHUTDOWN, stop); };
  }
  writeLog(record: LogRecord): void {
    const text = JSON.stringify(record);
    if (record.severity === 'ERROR') this.logger.error(text);
    else if (record.severity === 'WARN') this.logger.warn(text);
    else if (record.severity === 'TRACE') this.logger.trace(text);
    else if (record.severity === 'DEBUG') this.logger.debug(text);
    else this.logger.log(text);
  }
  async download(filePath: string, filename: string): Promise<string> {
    const result = await this.api.downloadManager.createDownload({ filePath, filename, mimeType: 'application/zip',
      ttlMs: 10 * 60_000, cleanup: 'on-download' }); return result.url;
  }
  clear(): void {
    for (const id of this.cameraSubscriptions.keys()) this.dispose(this.cameraSubscriptions, id);
    for (const id of this.sensorSubscriptions.keys()) this.dispose(this.sensorSubscriptions, id);
    this.assigned.clear(); this.sensors.clear();
  }
}
