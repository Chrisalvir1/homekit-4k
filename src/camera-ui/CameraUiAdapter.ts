import { capture } from '../h264/AudioRuntime.ts';
import { resolveCameraUiFfmpegPath } from '../hksv3/OpusRtpTranscoder.ts';
import { API_EVENT } from '@camera.ui/sdk';
import type { CameraDevice, PluginAPI, LoggerService, SensorLike, Disposable, RtpPacket } from '@camera.ui/sdk';
import type { CameraDeviceSource, ProbeStream } from '@camera.ui/sdk';
import type { LogInput, LogRecord } from '../types/diagnostics.ts';
import type { StreamCapabilities, VideoSourceRole } from '../types/media.ts';
import { CapabilityResolver } from '../capabilities/CapabilityResolver.ts';
import type { CameraCapabilityModel } from '../capabilities/CapabilityResolver.ts';
import { ServiceMapper } from '../services/ServiceMapper.ts';
import { withTimeout } from '../sessions/resilience.ts';
import { TimeoutError } from '../errors/errors.ts';
import { randomUUID, createHash } from 'node:crypto';
import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';
import { Fmp4Inspector, type Fmp4InitSummary } from '../media/Fmp4Inspector.ts';
import { H264RtpAssembler } from '../media/H264RtpAssembler.ts';
import { HevcRtpAssembler } from '../media/HevcRtpAssembler.ts';
import { AccessUnitMatcher } from '../media/AccessUnitMatcher.ts';
import { isVerifiedFixtureEvidence, type VerifiedFixtureEvidence } from '../media/FixtureProvenance.ts';
export interface MediaLabRunContext { runId: string; attemptId: string }
export interface CameraVideoSourceRef { sourceId: string; role: VideoSourceRole; roles: VideoSourceRole[]; declaredCodec?: string }
export interface AudioProbeSummary { codec: string; sampleRate: number; channels: number; payloadType: number }
export interface BackchannelProbeSummary { supported: boolean; codec?: string; disabled: boolean }
export type MediaLabStageName = 'FIXTURE_READ' | 'FIXTURE_REALPATH' | 'FIXTURE_STAT' | 'FIXTURE_READ_BYTES' | 'FIXTURE_READ_MANIFEST' | 'FIXTURE_HASH' | 'FIXTURE_EXTRACT' |
  'SOURCE_PROBE' | 'GENERATE_RTSP_URL' | 'RTP_SESSION_CREATE' | 'RTP_START_STREAM' | 'RTP_CAPTURE' |
  'SESSION_CREATE' | 'START_STREAM' | 'WAIT_INIT_SEGMENT' | 'WAIT_FIRST_FRAGMENT' | 'CAPTURE_FRAGMENTS' | 'STOP_SESSION';
export interface MediaLabStageTiming { stage: MediaLabStageName; startedAt: string; durationMs: number; timeoutMs: number; status: 'COMPLETE' | 'FAILED'; error?: string }
export interface VideoMediaLabSample {
  sessionId: string; cameraId: string; sourceId: string; format: 'RTP' | 'FMP4'; codec: 'h264' | 'hevc';
  runId?: string; attemptId?: string; provenanceState: 'VERIFIED' | 'FAILED' | 'NOT_APPLICABLE';
  fixtureFilename?: string; fixtureFileSha256?: string; fixtureManifestSha256?: string; fixtureManifestGitBlobId?: string;
  manifestCommit?: string; generatorVersion?: string; generationRecipeDigest?: string; ffmpegVersion?: string;
  parserCodecBasis?: 'FIXTURE' | 'HOST_DECLARATION' | 'PROBE';
  startedAt: string; durationMs: number; videoOnly: true; packetCount?: number; payloadTypes?: number[];
  markerPackets?: number; timestampCount?: number; sequenceCount?: number; payloadBytes?: number; payloadDigest?: string;
  initSegmentBytes?: number; initSegmentDigest?: string; fragmentCount?: number; fragmentBytes?: number; measuredFps?: number;
  fragmentDigests?: string[]; videoInfo?: { codec: string; codecString: string; width: number; height: number; fps: number };
  stageTimings?: MediaLabStageTiming[]; failureStage?: MediaLabStageName; cleanupError?: string;
  fmp4Track?: Omit<Fmp4InitSummary, 'trexDefaultSampleDuration' | 'trexDefaultSampleSize' | 'trexDefaultSampleFlags' | 'nalLengthSize'>;
  fmp4SampleCount?: number; fmp4SampleBytes?: number; fmp4SampleDigest?: string;
  h264AccessUnitCount?: number; h264IncompleteAccessUnits?: number; h264LostPackets?: number;
  hevcAccessUnitCount?: number; hevcIncompleteAccessUnits?: number; hevcLostPackets?: number;
  hevcPacketizationTypes?: { single: number; aggregation: number; fragmentation: number };
  fixtureId?: string; sourceAuCount?: number; outputAuCount?: number; matchedAuCount?: number; mismatchedAuCount?: number; mismatchCount?: number; unmatchedAuCount?: number;
  incompleteAuCount?: number; matchRatio?: number; consecutiveMatchCount?: number; matchDurationMs?: number;
  distinctMatchedAuCount?: number; lostPacketCount?: number;
  hasAlignedKeyframe?: boolean;
  firstMatchedSourceIndex?: number; firstMatchedOutputIndex?: number; sourceSequenceDigest?: string; outputSequenceDigest?: string;
  bitstreamEvidence?: { source: { kind: 'SOURCE_BITSTREAM'; state: 'OBSERVED'; fixtureId: string; codec: 'h264' | 'hevc'; auCount: number;
      parameterSetTypes: number[]; sequenceDigest: string };
    output: { kind: 'OUTPUT_RTP_BITSTREAM' | 'OUTPUT_FMP4_BITSTREAM'; state: 'OBSERVED'; sessionId: string; fixtureId: string; codec: 'h264' | 'hevc'; auCount: number; sequenceDigest: string };
    comparison: 'NOT_AVAILABLE' | 'OBSERVED' | 'MATCHED' | 'MISMATCHED'; processingTraceState: 'NOT_EXPOSED';
    reason: string };
  displaySummary?: { ES: string; EN: string };
  pipelineTrace: 'NOT_EXPOSED_BY_CAMERA_UI'; classification: 'VERIFIED_PASSTHROUGH' | 'REMUX_REPACKETIZATION' | 'VIDEO_TRANSCODING' | 'UNKNOWN_NOT_VERIFIED'; status: 'COMPLETE' | 'FAILED'; error?: string;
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
  private backchannelProbeQueue: Promise<void> = Promise.resolve();
  private readonly activeMediaSamples = new Set<string>();
  private readonly matcher = new AccessUnitMatcher();
  private readonly redactor = new SecretRedactor();
  private emit: (event: LogInput) => void = () => undefined;
  private readonly resolver = new CapabilityResolver();
  private readonly mapper = new ServiceMapper();
  private readonly sensorChangeListeners = new Set<() => void>();
  constructor(private readonly api: PluginAPI, private readonly logger: LoggerService) {}
  setObserver(observer: (event: LogInput) => void): void { this.emit = observer; }
  reportDiagnostic(event: LogInput): void { this.emit(event); }
  onSensorsChanged(listener: () => void): () => void {
    this.sensorChangeListeners.add(listener);
    return () => { this.sensorChangeListeners.delete(listener); };
  }
  private notifySensorsChanged(): void {
    for (const listener of this.sensorChangeListeners) {
      try { listener(); } catch { /* ignore */ }
    }
  }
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
      if (!camera.connected) {
        try {
          const rawProxy = (this.api as unknown as { proxy?: { createProxy(ns: string): { connect(): Promise<void> } } }).proxy;
          if (rawProxy) {
            void rawProxy.createProxy(`camera.${camera.id}.controller.rpc`).connect().catch(err => {
              this.emit({ severity: 'WARN', message: `Camera connect RPC failed: ${err instanceof Error ? err.message : String(err)}`,
                component: 'camera-ui', stage: 'connect', cameraId: camera.id });
            });
          }
        } catch { /* ignore */ }
      }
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
      if (sensor.onAssignmentChanged) subscriptions.push(sensor.onAssignmentChanged.subscribe(() => {
        changed('sensor-assignment');
        this.notifySensorsChanged();
      }));
      changed('sensor-added');
      this.notifySensorsChanged();
    } catch (error) {
      this.dispose(this.sensorSubscriptions, sensor.id);
      this.emit({ severity: 'ERROR', message: 'Sensor observation failed', component: 'camera-ui', stage: 'attach', details: error });
    }
  }
  sensorReleased(id: string): void {
    this.dispose(this.sensorSubscriptions, id);
    this.sensors.delete(id);
    this.notifySensorsChanged();
  }
  sourceForAudioLab(cameraId: string, sourceId: string): CameraDeviceSource {
    const camera = this.assigned.get(cameraId);
    if (!camera || camera.name !== 'HOMEKIT 4K LAB CAMERA') throw new Error('Only the explicitly named synthetic laboratory camera is allowed for audio captures');
    const source = camera.sources.find(s => s._id === sourceId);
    if (!source) throw new Error('Unknown synthetic audio source');
    return source;
  }
  cameraDevice(cameraId: string): CameraDevice | undefined { return this.assigned.get(cameraId); }
  cameraSource(cameraId: string, sourceId: string): CameraDeviceSource | undefined {
    return this.assigned.get(cameraId)?.sources.find(source => source._id === sourceId);
  }
  sensorsForCamera(cameraId: string): SensorLike[] {
    return [...this.sensors.values()].filter(sensor => sensor.assignedCameraIds.includes(cameraId));
  }
  /** Current sensor handles delivered to this plugin by Camera.UI. */
  allSensors(): SensorLike[] { return [...this.sensors.values()]; }
  async snapshotJpeg(cameraId: string, width?: number, height?: number): Promise<Buffer | undefined> {
    const camera = this.assigned.get(cameraId);
    const source = camera?.snapshotSource ?? camera?.streamSource;
    if (!source) return undefined;
    let result = await source.snapshot(false);
    if (!result) {
      try {
        result = await Promise.race([
          source.snapshot(true),
          new Promise<undefined>(resolve => setTimeout(resolve, 2_000)),
        ]);
      } catch { /* ignore fallback errors */ }
    }
    if (!result) return undefined;
    // Camera.UI's snapshot API does not accept requested dimensions. Do not
    // imply a resize; HAP's snapshot callback can return the host JPEG as-is.
    void width; void height;
    return Buffer.from(result);
  }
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
  async measureVideoFrame(cameraId: string, sourceId: string): Promise<{ width: number; height: number } | undefined> {
    const source = this.cameraSource(cameraId, sourceId);
    if (!source || this.activeVideoProbes >= 2) return undefined;
    this.activeVideoProbes++;
    try {
      const input = source.generateRTSPUrl({ video: true, audio: false, backchannel: false, gop: true });
      if (!/^rtsps?:\/\//iu.test(input)) return undefined;
      const configured = await this.api.coreManager?.getFFmpegPath?.().catch(() => undefined);
      const binary = configured || process.env.CAMERAUI_FFMPEG_PATH || await resolveCameraUiFfmpegPath();
      const output = await capture(binary, ['-hide_banner', '-loglevel', 'info', '-rtsp_transport', 'tcp',
        '-analyzeduration', '4000000', '-probesize', '5000000', '-i', input, '-map', '0:v:0',
        '-frames:v', '1', '-an', '-vf', 'showinfo', '-f', 'null', '-'], 7_000);
      const match = output.match(/Parsed_showinfo[^\n]+\bs:(\d+)x(\d+)\b/u);
      return match ? { width: Number(match[1]), height: Number(match[2]) } : undefined;
    } catch {
      return undefined;
    } finally {
      this.activeVideoProbes--;
    }
  }

  /** Audio-only probe for secure-video eligibility; raw SDP is discarded before returning. */
  async probeAudioSource(cameraId: string, sourceId: string, options: { signal?: AbortSignal; refresh?: boolean; timeoutMs?: number } = {}): Promise<AudioProbeSummary[]> {
    const camera = this.assigned.get(cameraId);
    const source = camera?.sources.find(candidate => candidate._id === sourceId);
    if (!source) throw new Error('Unknown camera source');
    const timeoutMs = options.timeoutMs ?? 8_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('Invalid timeout');
    options.signal?.throwIfAborted();
    if (this.activeVideoProbes >= 2) throw new Error('Camera.UI probe capacity reached');
    this.activeVideoProbes++;
    const operation = Promise.resolve().then(() => source.probeStream(
      { video: false, audio: true, microphone: false }, options.refresh ?? false));
    const tracked = operation.finally(() => { this.activeVideoProbes--; });
    void tracked.catch(() => undefined);
    const result = await withTimeout(() => tracked, timeoutMs, options.signal);
    return (result?.audio ?? []).slice(0, 8).flatMap(track => {
      const { sampleRate, channels, payloadType } = track.properties;
      if (!track.codec || !Number.isSafeInteger(sampleRate) || sampleRate <= 0 || !Number.isSafeInteger(channels) || channels <= 0 ||
        !Number.isSafeInteger(payloadType) || payloadType < 0 || payloadType > 127) return [];
      return [{ codec: String(track.codec), sampleRate, channels, payloadType }];
    });
  }
  /** Explicitly ask Camera.UI/go2rtc to inspect microphone/backchannel support before an HAP service graph is built. */
  async probeBackchannel(cameraId: string, sourceId: string, options: { signal?: AbortSignal; refresh?: boolean; timeoutMs?: number } = {}): Promise<BackchannelProbeSummary> {
    const camera = this.assigned.get(cameraId);
    const source = camera?.sources.find(candidate => candidate._id === sourceId);
    if (!source) throw new Error('Unknown camera source');
    const timeoutMs = options.timeoutMs ?? 8_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('Invalid timeout');
    options.signal?.throwIfAborted();
    let probedCodec: string | undefined;
    if (typeof source.probeStream === 'function') {
      const runProbe = async () => {
        if (options.signal?.aborted) return;
        const probeResult = await source.probeStream(
          { video: false, audio: false, microphone: true },
          options.refresh ?? false,
        );
        if (probeResult && typeof probeResult === 'object' && Array.isArray(probeResult.audio)) {
          const backchannelTrack = probeResult.audio.find(
            track => track && track.direction === 'recvonly' &&
              typeof track.codec === 'string' && track.codec.trim().length > 0,
          ) ?? probeResult.audio.find(
            track => track && track.direction === 'sendrecv' &&
              typeof track.codec === 'string' && track.codec.trim().length > 0,
          );
          if (backchannelTrack?.codec) {
            probedCodec = backchannelTrack.codec;
          }
        }
      };
      const queuedProbe = this.backchannelProbeQueue.then(runProbe, runProbe);
      this.backchannelProbeQueue = queuedProbe.then(() => undefined, () => undefined);
      await withTimeout(() => queuedProbe, timeoutMs, options.signal);
    }
    // Camera.UI 2.3.0 applies the go2rtc backchannel offer to this SDK source
    // while resolving probeStream. Re-read the source from the host-owned camera
    // object so we do not rely on a stale property snapshot.
    const current = this.assigned.get(cameraId)?.sources.find(candidate => candidate._id === sourceId);
    const codec = current?.backchannelAudioCodec ?? probedCodec;
    const disabled = current?.backchannelDisabled === true;
    return { supported: typeof codec === 'string' && codec.length > 0 && !disabled,
      ...(typeof codec === 'string' && codec.length ? { codec: String(codec) } : {}), disabled };
  }
  /** Bounded video-only packet/box observation through the real Camera.UI SDK; never captures audio or media payloads. */
  async captureVideoMediaSample(cameraId: string, sourceId: string, format: 'RTP' | 'FMP4', codec: 'h264' | 'hevc', durationMs = 5_000,
    fixture?: VerifiedFixtureEvidence, onStage?: (stage: MediaLabStageName) => void,
    runContext?: MediaLabRunContext): Promise<VideoMediaLabSample> {
    if (!Number.isSafeInteger(durationMs) || durationMs < 500 || durationMs > 8_000) throw new RangeError('Media sample duration must be 500–8000 ms');
    const camera = this.assigned.get(cameraId);
    const source = camera?.sources.find(candidate => candidate._id === sourceId);
    if (!source) throw new Error('Unknown camera source');
    if (fixture && !isVerifiedFixtureEvidence(fixture)) throw new Error('Fixture provenance is not verified.');
    if (fixture && (!runContext?.runId.trim() || !runContext.attemptId.trim())) throw new Error('Verified fixture captures require run and attempt IDs.');
    if (fixture && fixture.codec !== codec) throw new Error('Fixture codec does not match the selected Camera.UI source codec');
    const key = `${cameraId}\0${sourceId}`;
    if (this.activeMediaSamples.has(key)) throw new Error('A media sample is already running for this source');
    const sessionId = `HK4K-MEDIA-${randomUUID()}`;
    const startedAt = new Date().toISOString();
    const sample: VideoMediaLabSample = { sessionId, cameraId, sourceId, format, codec, startedAt, durationMs,
      runId: runContext?.runId, attemptId: runContext?.attemptId,
      provenanceState: fixture ? 'VERIFIED' : 'NOT_APPLICABLE',
      videoOnly: true, stageTimings: [], pipelineTrace: 'NOT_EXPOSED_BY_CAMERA_UI', classification: 'UNKNOWN_NOT_VERIFIED', status: 'FAILED' };
    if (fixture) sample.parserCodecBasis = 'FIXTURE';
    if (fixture) {
      sample.fixtureId = fixture.fixtureId; sample.sourceAuCount = fixture.sourceAuCount; sample.sourceSequenceDigest = fixture.sourceSequenceDigest;
      Object.assign(sample, fixture.provenance);
    }
    let activeStage: MediaLabStageName | undefined;
    const setStage = (stage: MediaLabStageName) => { activeStage = stage; onStage?.(stage); };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let acquiredMediaSampleLock = false;
    try {
      this.activeMediaSamples.add(key); acquiredMediaSampleLock = true;
      setStage('GENERATE_RTSP_URL');
      const url = source.generateRTSPUrl({ video: true, audio: false });
      if (format === 'RTP') {
        const measure = async <T>(stage: MediaLabStageName, timeoutMs: number, operation: () => Promise<T>): Promise<T> => {
          setStage(stage);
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
        setStage('RTP_SESSION_CREATE');
        const session = source.createRtpSession(url);
        const payloadDigest = createHash('sha256');
        const h264Assembler = codec === 'h264' ? new H264RtpAssembler() : undefined;
        const payloadTypes = new Set<number>(); const timestamps = new Set<number>(); const sequences = new Set<number>();
        let packetCount = 0; let markerPackets = 0; let payloadBytes = 0;
        const hevcAssembler = codec === 'hevc' ? new HevcRtpAssembler() : undefined;
        const subscription = session.onVideoRtp.subscribe((packet: RtpPacket) => {
          packetCount++; payloadBytes += packet.payload.byteLength; payloadDigest.update(packet.payload);
          payloadTypes.add(packet.header.payloadType); timestamps.add(packet.header.timestamp); sequences.add(packet.header.sequenceNumber);
          if (h264Assembler) h264Assembler.push({ timestamp: packet.header.timestamp, sequenceNumber: packet.header.sequenceNumber,
            marker: packet.header.marker, payload: Buffer.from(packet.payload) });
          if (hevcAssembler) hevcAssembler.push({ timestamp: packet.header.timestamp, sequenceNumber: packet.header.sequenceNumber,
            marker: packet.header.marker, payload: Buffer.from(packet.payload) });
          if (packet.header.marker) markerPackets++;
        });
        try {
          await measure('RTP_START_STREAM', 8_000, () => session.startStream({ video: { codec } }));
          setStage('RTP_CAPTURE');
          const captureStartedAt = new Date().toISOString(); const captureClock = performance.now();
          await new Promise<void>(resolve => { timer = setTimeout(resolve, durationMs); });
          sample.stageTimings!.push({ stage: 'RTP_CAPTURE', startedAt: captureStartedAt, durationMs: Math.round(performance.now() - captureClock), timeoutMs: durationMs, status: 'COMPLETE' });
          sample.packetCount = packetCount; sample.payloadTypes = [...payloadTypes].sort((a, b) => a - b);
          sample.markerPackets = markerPackets; sample.timestampCount = timestamps.size; sample.sequenceCount = sequences.size;
          sample.payloadBytes = payloadBytes; sample.payloadDigest = payloadDigest.digest('hex'); sample.status = 'COMPLETE';
          const h264 = h264Assembler?.finish();
          if (h264) {
            sample.h264AccessUnitCount = h264.accessUnitCount; sample.h264IncompleteAccessUnits = h264.incompleteAccessUnits; sample.h264LostPackets = h264.lostPackets;
            this.compareFixture(sample, fixture, h264.accessUnitDigests, h264.keyframeIndices, h264.incompleteAccessUnits, h264.lostPackets);
          }
          const hevc = hevcAssembler?.finish();
          if (hevc) {
            sample.hevcAccessUnitCount = hevc.accessUnitCount; sample.hevcIncompleteAccessUnits = hevc.incompleteAccessUnits; sample.hevcLostPackets = hevc.lostPackets;
            sample.hevcPacketizationTypes = { ...hevc.packetizationTypes };
            this.compareFixture(sample, fixture, hevc.accessUnitDigests, hevc.keyframeIndices, hevc.incompleteAccessUnits, hevc.lostPackets);
          }
        } finally {
          if (timer) clearTimeout(timer);
          subscription.dispose();
          const stopAt = new Date().toISOString(); const stopClock = performance.now(); setStage('STOP_SESSION');
          try {
            await withTimeout(() => session.stop(), 5_000);
            sample.stageTimings!.push({ stage: 'STOP_SESSION', startedAt: stopAt, durationMs: Math.round(performance.now() - stopClock), timeoutMs: 5_000, status: 'COMPLETE' });
          } catch (error) {
            sample.cleanupError = this.redactor.text(error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 300);
            sample.failureStage ??= 'STOP_SESSION'; sample.status = 'FAILED';
            sample.error = `RTP session cleanup failed: ${sample.cleanupError}`;
            sample.stageTimings!.push({ stage: 'STOP_SESSION', startedAt: stopAt, durationMs: Math.round(performance.now() - stopClock), timeoutMs: 5_000, status: 'FAILED', error: sample.cleanupError });
          }
        }
      } else {
        const fmp4TimeoutMs = 15_000;
        const measure = async <T>(stage: MediaLabStageName, timeoutMs: number, operation: () => Promise<T>): Promise<T> => {
          setStage(stage);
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
          setStage('START_STREAM');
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
            width: fmp4Init.width, height: fmp4Init.height,
            timescale: fmp4Init.timescale, configurationDigest: fmp4Init.configurationDigest };
          let fmp4SampleCount = 0; let fmp4SampleBytes = 0; let fmp4DurationTicks = 0; const fmp4SampleDigests: string[] = [];
          const fmp4KeyframeIndices: number[] = []; const fmp4SampleDigest = createHash('sha256');
          const addFragment = (fragment: Buffer) => {
            const parsed = Fmp4Inspector.inspectFragment(fragment, fmp4Init);
            const baseIndex = fmp4SampleCount; fmp4SampleCount += parsed.count; fmp4SampleBytes += parsed.bytes;
            fmp4DurationTicks += parsed.durations.reduce((sum, duration) => sum + duration, 0);
            fmp4SampleDigest.update(parsed.accessUnitDigest);
            for (const index of parsed.keyframeIndices) fmp4KeyframeIndices.push(baseIndex + index);
            for (const digest of parsed.accessUnitDigests) if (fmp4SampleDigests.length < 4096) fmp4SampleDigests.push(digest);
          };
          if (session.videoInfo) sample.videoInfo = { ...session.videoInfo };
          const first = await measure('WAIT_FIRST_FRAGMENT', fmp4TimeoutMs, () => firstFragment!);
          const fragmentDigests: string[] = []; let fragmentBytes = 0;
          if (!first.done) { fragmentBytes += first.value.byteLength; fragmentDigests.push(createHash('sha256').update(first.value).digest('hex')); addFragment(first.value); }
          setStage('CAPTURE_FRAGMENTS');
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
                if (fragmentDigests.length > 0 && (Date.now() >= deadline ||
                  (error instanceof TimeoutError && error.context.stage === 'deadline'))) break;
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
          if (fmp4DurationTicks > 0 && fmp4Init.timescale > 0 && fmp4SampleCount > 1) {
            sample.measuredFps = Number(((fmp4SampleCount - 1) * fmp4Init.timescale / fmp4DurationTicks).toFixed(3));
          }
          sample.fragmentDigests = fragmentDigests; sample.status = fragmentDigests.length ? 'COMPLETE' : 'FAILED';
          if (sample.status === 'COMPLETE') this.compareFixture(sample, fixture, fmp4SampleDigests, fmp4KeyframeIndices, 0, 0);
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
      sample.failureStage ??= activeStage;
      sample.error = this.redactor.text(error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 500);
      return sample;
    } finally {
      if (timer) clearTimeout(timer);
      if (acquiredMediaSampleLock) this.activeMediaSamples.delete(key);
    }
  }
  private compareFixture(sample: VideoMediaLabSample, fixture: VerifiedFixtureEvidence | undefined, outputDigests: string[], outputKeyframeIndices: number[],
    incompleteAuCount: number, lostPacketCount: number): void {
    if (!fixture || sample.status !== 'COMPLETE' || !outputDigests.length) return;
    const result = this.matcher.compare({ fixtureId: fixture.fixtureId, sessionId: sample.sessionId, codec: fixture.codec,
      sourceDigests: fixture.accessUnits.map(unit => unit.digest), outputDigests,
      sourceKeyframeIndices: fixture.keyframeIndices, outputKeyframeIndices, fps: fixture.fps,
      incompleteAuCount, lostPacketCount });
    sample.outputAuCount = result.outputAuCount; sample.matchedAuCount = result.matchedAuCount;
    sample.mismatchedAuCount = result.mismatchedAuCount; sample.mismatchCount = result.mismatchedAuCount;
    sample.unmatchedAuCount = result.unmatchedAuCount; sample.incompleteAuCount = result.incompleteAuCount;
    sample.matchRatio = result.matchRatio; sample.consecutiveMatchCount = result.consecutiveMatchCount;
    sample.matchDurationMs = result.matchDurationMs; sample.distinctMatchedAuCount = result.distinctMatchedAuCount;
    sample.hasAlignedKeyframe = result.hasAlignedKeyframe; sample.lostPacketCount = result.lostPacketCount;
    sample.firstMatchedSourceIndex = result.firstMatchedSourceIndex;
    sample.firstMatchedOutputIndex = result.firstMatchedOutputIndex; sample.sourceSequenceDigest = result.sourceSequenceDigest;
    sample.outputSequenceDigest = result.outputSequenceDigest;
    if (result.status === 'VERIFIED') sample.classification = 'REMUX_REPACKETIZATION';
    const comparison: VideoMediaLabSample['bitstreamEvidence'] = { source: { kind: 'SOURCE_BITSTREAM', state: 'OBSERVED',
      fixtureId: fixture.fixtureId, codec: fixture.codec, auCount: fixture.sourceAuCount,
      parameterSetTypes: [...fixture.parameterSetTypes], sequenceDigest: fixture.sourceSequenceDigest },
      output: { kind: sample.format === 'RTP' ? 'OUTPUT_RTP_BITSTREAM' : 'OUTPUT_FMP4_BITSTREAM', state: 'OBSERVED',
        sessionId: sample.sessionId, fixtureId: fixture.fixtureId, codec: fixture.codec, auCount: result.outputAuCount,
        sequenceDigest: result.outputSequenceDigest },
      comparison: result.status === 'VERIFIED' ? 'MATCHED' : result.status === 'OBSERVED' ? 'OBSERVED' : 'MISMATCHED',
      processingTraceState: 'NOT_EXPOSED', reason: result.reason };
    sample.bitstreamEvidence = comparison;
    sample.displaySummary = result.status === 'VERIFIED' ? {
      ES: `Procedencia: verificada. Fixture: ${fixture.fixtureId}; SHA del archivo y manifiesto canónico verificados; bitstream de origen: verificado; salida: coincidente (${result.consecutiveMatchCount} AU consecutivas, ${result.matchDurationMs} ms); traza de procesamiento: no expuesta. Clasificación de la ventana observada: REMUX / REPACKETIZATION.`,
      EN: `Provenance: verified. Fixture: ${fixture.fixtureId}; file SHA and canonical manifest verified; source bitstream: verified; output: matched (${result.consecutiveMatchCount} consecutive AUs, ${result.matchDurationMs} ms); processing trace: not exposed. Classification for the observed window: REMUX / REPACKETIZATION.`,
    } : {
      ES: `No verificado: ${fixture.fixtureId} frente a ${sample.format}. Coincidencia continua: ${result.consecutiveMatchCount} AU; pérdidas: ${result.lostPacketCount}; incompletas: ${result.incompleteAuCount}. Procesamiento interno no expuesto.`,
      EN: `Not verified: ${fixture.fixtureId} versus ${sample.format}. Consecutive match: ${result.consecutiveMatchCount} AUs; loss: ${result.lostPacketCount}; incomplete: ${result.incompleteAuCount}. Internal processing trace not exposed.`,
    };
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
    // Detailed diagnostics are explicitly opt-in and must remain visible even
    // when Camera.UI's terminal filters TRACE/DEBUG host logger levels.
    else if (record.severity === 'TRACE' || record.severity === 'DEBUG') this.logger.log(text);
    else this.logger.log(text);
  }
  async download(filePath: string, filename: string, mimeType = 'application/zip'): Promise<string> {
    const result = await this.api.downloadManager.createDownload({ filePath, filename, mimeType,
      ttlMs: 10 * 60_000, cleanup: 'on-download' }); return result.url;
  }
  clear(): void {
    for (const id of this.cameraSubscriptions.keys()) this.dispose(this.cameraSubscriptions, id);
    for (const id of this.sensorSubscriptions.keys()) this.dispose(this.sensorSubscriptions, id);
    this.assigned.clear(); this.sensors.clear();
  }
}
