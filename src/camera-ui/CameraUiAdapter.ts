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
import { Fmp4Inspector, type Fmp4InitSummary } from '../media/Fmp4Inspector.ts';
import { H264RtpAssembler } from '../media/H264RtpAssembler.ts';
export interface CameraVideoSourceRef { sourceId: string; role: VideoSourceRole; roles: VideoSourceRole[]; declaredCodec?: string }
export type MediaLabStageName = 'SESSION_CREATE' | 'START_STREAM' | 'WAIT_INIT_SEGMENT' | 'WAIT_FIRST_FRAGMENT' | 'CAPTURE_FRAGMENTS' | 'STOP_SESSION';
export interface MediaLabStageTiming { stage: MediaLabStageName; startedAt: string; durationMs: number; timeoutMs: number; status: 'COMPLETE' | 'FAILED'; error?: string }
export interface VideoMediaLabSample {
  sessionId: string; cameraId: string; sourceId: string; format: 'RTP' | 'FMP4'; codec: 'h264' | 'hevc';
  startedAt: string; durationMs: number; videoOnly: true; packetCount?: number; payloadTypes?: number[];
  markerPackets?: number; timestampCount?: number; sequenceCount?: number; payloadBytes?: number; payloadDigest?: string;
  initSegmentBytes?: number; initSegmentDigest?: string; fragmentCount?: number; fragmentBytes?: number;
  fragmentDigests?: string[]; videoInfo?: { codec: string; codecString: string; width: number; height: number; fps: number };
  stageTimings?: MediaLabStageTiming[]; failureStage?: MediaLabStageName; cleanupError?: string;
  fmp4Track?: Omit<Fmp4InitSummary, 'trexDefaultSampleDuration' | 'trexDefaultSampleSize'>;
  fmp4SampleCount?: number; fmp4SampleBytes?: number; fmp4SampleDigest?: string;
  h264AccessUnitCount?: number; h264IncompleteAccessUnits?: number; h264LostPackets?: number;
  bitstreamComparison?: { basis: 'CROSS_SESSION_ACCESS_UNIT_HASH'; referenceFormat: 'RTP' | 'FMP4'; matchedAccessUnits: number; rtpAccessUnits: number; fmp4Samples: number; rtpSequenceDigest: string; fmp4SequenceDigest: string };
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
  private readonly recentAccessUnits = new Map<string, { format: 'RTP' | 'FMP4'; codec: 'h264' | 'hevc'; digests: string[]; capturedAt: number }>();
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
  async captureVideoMediaSample(cameraId: string, sourceId: string, format: 'RTP' | 'FMP4', codec: 'h264' | 'hevc', durationMs = 5_000): Promise<VideoMediaLabSample> {
    if (!Number.isSafeInteger(durationMs) || durationMs < 500 || durationMs > 8_000) throw new RangeError('Media sample duration must be 500–8000 ms');
    const camera = this.assigned.get(cameraId);
    const source = camera?.sources.find(candidate => candidate._id === sourceId);
    if (!source) throw new Error('Unknown camera source');
    const key = `${cameraId}\0${sourceId}`;
    if (this.activeMediaSamples.has(key)) throw new Error('A media sample is already running for this source');
    this.activeMediaSamples.add(key);
    const sessionId = `HK4K-MEDIA-${randomUUID()}`;
    const startedAt = new Date().toISOString();
    const sample: VideoMediaLabSample = { sessionId, cameraId, sourceId, format, codec, startedAt, durationMs,
      videoOnly: true, stageTimings: [], pipelineTrace: 'NOT_EXPOSED_BY_CAMERA_UI', classification: 'UNKNOWN_NOT_VERIFIED', status: 'FAILED' };
    const url = source.generateRTSPUrl({ video: true, audio: false });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (format === 'RTP') {
        const session = source.createRtpSession(url);
        const payloadDigest = createHash('sha256');
        const h264Assembler = codec === 'h264' ? new H264RtpAssembler() : undefined;
        const payloadTypes = new Set<number>(); const timestamps = new Set<number>(); const sequences = new Set<number>();
        let packetCount = 0; let markerPackets = 0; let payloadBytes = 0;
        const subscription = session.onVideoRtp.subscribe((packet: RtpPacket) => {
          packetCount++; payloadBytes += packet.payload.byteLength; payloadDigest.update(packet.payload);
          payloadTypes.add(packet.header.payloadType); timestamps.add(packet.header.timestamp); sequences.add(packet.header.sequenceNumber);
          if (h264Assembler) h264Assembler.push({ timestamp: packet.header.timestamp, sequenceNumber: packet.header.sequenceNumber,
            marker: packet.header.marker, payload: Buffer.from(packet.payload) });
          if (packet.header.marker) markerPackets++;
        });
        try {
          await withTimeout(() => session.startStream({ video: { codec } }), 8_000);
          await new Promise<void>(resolve => { timer = setTimeout(resolve, durationMs); });
          sample.packetCount = packetCount; sample.payloadTypes = [...payloadTypes].sort((a, b) => a - b);
          sample.markerPackets = markerPackets; sample.timestampCount = timestamps.size; sample.sequenceCount = sequences.size;
          sample.payloadBytes = payloadBytes; sample.payloadDigest = payloadDigest.digest('hex'); sample.status = 'COMPLETE';
          const h264 = h264Assembler?.finish();
          if (h264) {
            sample.h264AccessUnitCount = h264.accessUnitCount; sample.h264IncompleteAccessUnits = h264.incompleteAccessUnits; sample.h264LostPackets = h264.lostPackets;
            this.recordAccessUnitComparison(key, sample, h264.accessUnitDigests);
          }
        } finally { if (timer) clearTimeout(timer); subscription.dispose(); await session.stop(); }
      } else {
        const fmp4TimeoutMs = 15_000;
        const measure = async <T>(stage: MediaLabStageName, timeoutMs: number, operation: () => Promise<T>): Promise<T> => {
          const stageStarted = new Date().toISOString(); const clockStarted = performance.now();
          try {
            const result = await withTimeout(() => operation(), timeoutMs);
            sample.stageTimings!.push({ stage, startedAt: stageStarted, durationMs: Math.round(performance.now() - clockStarted), timeoutMs, status: 'COMPLETE' });
            return result;
          } catch (error) {
            sample.failureStage ??= stage;
            sample.stageTimings!.push({ stage, startedAt: stageStarted, durationMs: Math.round(performance.now() - clockStarted), timeoutMs,
              status: 'FAILED', error: this.redactor.text(error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 300) });
            throw error;
          }
        };
        const session = await measure('SESSION_CREATE', 5_000, async () => source.createFmp4Session(url));
        const controller = new AbortController();
        const initSegment = session.initSegment;
        let iterator: AsyncGenerator<Buffer> | undefined;
        let firstFragment: Promise<IteratorResult<Buffer>> | undefined;
        try {
          // Fmp4Session forwards the fMP4 callback's parsed boxes only in boxMode.
          // Subscribe to streamBoxes immediately after starting; its Subject does not replay fragments.
          const startAt = new Date().toISOString(); const startClock = performance.now();
          const startPromise = Promise.resolve(session.startStream({ supportedVideoCodecs: [codec], boxMode: true, fragDuration: 1_000_000 }));
          iterator = session.streamBoxes(controller.signal);
          firstFragment = iterator.next();
          try {
            await withTimeout(() => startPromise, fmp4TimeoutMs);
            sample.stageTimings!.push({ stage: 'START_STREAM', startedAt: startAt, durationMs: Math.round(performance.now() - startClock), timeoutMs: fmp4TimeoutMs, status: 'COMPLETE' });
          } catch (error) {
            sample.failureStage ??= 'START_STREAM';
            sample.stageTimings!.push({ stage: 'START_STREAM', startedAt: startAt, durationMs: Math.round(performance.now() - startClock), timeoutMs: fmp4TimeoutMs,
              status: 'FAILED', error: this.redactor.text(error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 300) });
            throw error;
          }
          const init = await measure('WAIT_INIT_SEGMENT', fmp4TimeoutMs, () => initSegment);
          sample.initSegmentBytes = init.byteLength; sample.initSegmentDigest = createHash('sha256').update(init).digest('hex');
          const fmp4Init = Fmp4Inspector.inspectInit(init);
          sample.fmp4Track = { trackId: fmp4Init.trackId, codec: fmp4Init.codec, sampleEntry: fmp4Init.sampleEntry,
            timescale: fmp4Init.timescale, configurationDigest: fmp4Init.configurationDigest };
          let fmp4SampleCount = 0; let fmp4SampleBytes = 0; const fmp4SampleDigests: string[] = []; const fmp4SampleDigest = createHash('sha256');
          const addFragment = (fragment: Buffer) => {
            const parsed = Fmp4Inspector.inspectFragment(fragment, fmp4Init);
            fmp4SampleCount += parsed.count; fmp4SampleBytes += parsed.bytes;
            fmp4SampleDigest.update(parsed.accessUnitDigest);
            fmp4SampleDigests.push(...parsed.accessUnitDigests);
          };
          if (session.videoInfo) sample.videoInfo = { ...session.videoInfo };
          const first = await measure('WAIT_FIRST_FRAGMENT', fmp4TimeoutMs, () => firstFragment!);
          const fragmentDigests: string[] = []; let fragmentBytes = 0;
          if (!first.done) { fragmentBytes += first.value.byteLength; fragmentDigests.push(createHash('sha256').update(first.value).digest('hex')); addFragment(first.value); }
          const captureStarted = new Date().toISOString(); const captureClock = performance.now();
          const deadline = Date.now() + durationMs;
          try {
            while (fragmentDigests.length < 8 && Date.now() < deadline) {
              const remainingMs = deadline - Date.now();
              if (remainingMs <= 0) break;
              let next: IteratorResult<Buffer>;
              try { next = await withTimeout(() => iterator!.next(), remainingMs); }
              catch (error) {
                // The observation window ending while waiting for another fragment is expected.
                // Only treat it as a sample failure if the deadline did not actually expire.
                if (Date.now() >= deadline && fragmentDigests.length > 0) break;
                throw error;
              }
              if (next.done) break;
              fragmentBytes += next.value.byteLength;
              fragmentDigests.push(createHash('sha256').update(next.value).digest('hex'));
              addFragment(next.value);
            }
            sample.stageTimings!.push({ stage: 'CAPTURE_FRAGMENTS', startedAt: captureStarted, durationMs: Math.round(performance.now() - captureClock), timeoutMs: durationMs, status: 'COMPLETE' });
          } catch (error) {
            sample.failureStage ??= 'CAPTURE_FRAGMENTS';
            sample.stageTimings!.push({ stage: 'CAPTURE_FRAGMENTS', startedAt: captureStarted, durationMs: Math.round(performance.now() - captureClock), timeoutMs: durationMs,
              status: 'FAILED', error: this.redactor.text(error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 300) });
            throw error;
          }
          sample.fragmentCount = fragmentDigests.length; sample.fragmentBytes = fragmentBytes;
          sample.fmp4SampleCount = fmp4SampleCount; sample.fmp4SampleBytes = fmp4SampleBytes; sample.fmp4SampleDigest = fmp4SampleDigest.digest('hex');
          sample.fragmentDigests = fragmentDigests; sample.status = fragmentDigests.length ? 'COMPLETE' : 'FAILED';
          if (sample.status === 'COMPLETE' && codec === 'h264') this.recordAccessUnitComparison(key, sample, fmp4SampleDigests);
          if (!fragmentDigests.length) sample.error = 'No FMP4 media fragments arrived within the sample window.';
        } finally {
          controller.abort();
          try { await iterator?.return?.(undefined); } catch { /* session.stop below owns final cleanup */ }
          const stopAt = new Date().toISOString(); const stopClock = performance.now();
          try {
            await withTimeout(() => session.stop(), 5_000);
            sample.stageTimings!.push({ stage: 'STOP_SESSION', startedAt: stopAt, durationMs: Math.round(performance.now() - stopClock), timeoutMs: 5_000, status: 'COMPLETE' });
          } catch (error) {
            sample.cleanupError = this.redactor.text(error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 300);
            sample.stageTimings!.push({ stage: 'STOP_SESSION', startedAt: stopAt, durationMs: Math.round(performance.now() - stopClock), timeoutMs: 5_000, status: 'FAILED', error: sample.cleanupError });
          }
        }
      }
      return sample;
    } catch (error) {
      sample.error = this.redactor.text(error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 500);
      return sample;
    } finally { if (timer) clearTimeout(timer); this.activeMediaSamples.delete(key); }
  }
  private recordAccessUnitComparison(key: string, sample: VideoMediaLabSample, digests: string[]): void {
    if (!digests.length || sample.status !== 'COMPLETE') return;
    const now = Date.now(); const previous = this.recentAccessUnits.get(key);
    if (previous && previous.format !== sample.format && previous.codec === sample.codec && now - previous.capturedAt <= 5 * 60_000) {
      const rtp = previous.format === 'RTP' ? previous.digests : digests;
      const fmp4 = previous.format === 'FMP4' ? previous.digests : digests;
      const counts = new Map<string, number>(); for (const digest of rtp) counts.set(digest, (counts.get(digest) ?? 0) + 1);
      let matchedAccessUnits = 0; for (const digest of fmp4) { const count = counts.get(digest) ?? 0; if (count > 0) { matchedAccessUnits++; counts.set(digest, count - 1); } }
      const sequenceDigest = (items: string[]) => createHash('sha256').update(items.join('')).digest('hex');
      sample.bitstreamComparison = { basis: 'CROSS_SESSION_ACCESS_UNIT_HASH', referenceFormat: previous.format,
        matchedAccessUnits, rtpAccessUnits: rtp.length, fmp4Samples: fmp4.length,
        rtpSequenceDigest: sequenceDigest(rtp), fmp4SequenceDigest: sequenceDigest(fmp4) };
      this.recentAccessUnits.delete(key);
    } else {
      this.recentAccessUnits.set(key, { format: sample.format, codec: sample.codec, digests: [...digests].slice(0, 4096), capturedAt: now });
      while (this.recentAccessUnits.size > 32) this.recentAccessUnits.delete(this.recentAccessUnits.keys().next().value!);
    }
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
