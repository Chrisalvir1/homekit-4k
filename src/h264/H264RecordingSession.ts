import { producerId, ProducerMonitor } from '../recording/SourceRecovery.ts';
import { spawn, type ChildProcess } from 'node:child_process';
import type { CameraDeviceSource, Fmp4SessionOptions } from '@camera.ui/sdk';
import type { CameraRecordingConfiguration } from '@homebridge/hap-nodejs';
import { CameraUiHdsRecordingDelegate } from '../recording/CameraUiHdsRecordingDelegate.ts';
import type { RecordingFmp4Session } from '../recording/AudioOnlyFmp4Session.ts';
import { Fmp4Inspector, type Fmp4InitSummary } from '../media/Fmp4Inspector.ts';
import { AudioRecordingInspector, type AudioTrackInfo } from '../audio/AudioRecordingInspector.ts';
import { inspectH264AudioRuntime, safeError, stopChild } from './AudioRuntime.ts';
import { h264VideoEncoderArgs, h264VideoFilter, type H264VideoPlan } from './VideoProcessing.ts';

export function h264RecordingArgs(input: string, audio: boolean, bitrate: number, fragmentUs: number, videoPlan?: H264VideoPlan,
  videoBitrateKbps = 2500, fps = 30, directVideoOnly = false): string[] {
  const video = videoPlan?.mode === 'transcode-1080p'
    ? ['-vf', h264VideoFilter(videoPlan.outputWidth, videoPlan.outputHeight), ...h264VideoEncoderArgs(videoPlan.encoder!, videoBitrateKbps, fps)]
    : ['-c:v', 'copy'];
  const source = /^rtsps?:/iu.test(input)
    ? ['-fflags', '+discardcorrupt', '-rtsp_transport', 'tcp', '-timeout', '20000000',
      ...(directVideoOnly ? ['-allowed_media_types', 'video'] : []),
      '-probesize', '1000000', '-analyzeduration', '2000000', '-i', input]
    : ['-re', '-i', input];
  const silentAudio = directVideoOnly && audio;
  return ['-hide_banner', '-loglevel', 'error', ...source,
    ...(silentAudio ? ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono'] : []),
    '-map', '0:v:0', ...video,
    ...(audio ? ['-map', silentAudio ? '1:a:0' : '0:a:0?', '-c:a', 'aac', '-profile:a', 'aac_low', '-ar', '48000', '-ac', '1',
      '-b:a', `${bitrate}k`, '-af', 'aresample=async=1:first_pts=0'] : ['-an']),
    ...(silentAudio ? ['-shortest'] : []),
    '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-min_frag_duration', String(Math.min(2_000_000, fragmentUs)),
    '-flush_packets', '1', '-f', 'mp4', 'pipe:1'];
}
/** Allow an established Ring feed time to recover from a P2P interruption.
 * Keep the general 30-second limit for startup and incomplete fragments. */
export function recordingStallLimitMs(ring: boolean, established: boolean, fragmentMs: number, uptimeMs = 0): number {
  // Only shorten complete stdout silence around observed Ring source renewals.
  if (ring && established && uptimeMs >= 680_000 && uptimeMs <= 740_000) {
    return Math.min(30_000, Math.max(12_000, 3 * fragmentMs));
  }
  return ring && established ? Math.min(30_000, Math.max(25_000, 4 * fragmentMs)) : 30_000;
}

interface H264InputRecovery {
  normalize: boolean;
  retryWithoutGop?: boolean;
  preferDirectVideo?: boolean;
}

/** H.264 fMP4 producer. Only the configured direct-video fallback can supply silent AAC. */
export class H264RecordingSession implements RecordingFmp4Session {
  readonly initSegment: Promise<Buffer>;
  private resolveInit!: (data: Buffer) => void; private rejectInit!: (error: Error) => void;
  private child?: ChildProcess; private exited?: Promise<void>; private stopping = false; private closing?: Promise<void>;
  private hasMedia = false;
  private directVideoOnly = false;
  private watchdog?: ReturnType<typeof setInterval>; private lastOutput = Date.now();
  private error?: Error; private pending = Buffer.alloc(0); private initParts: Buffer[] = []; private init?: Buffer;
  private video?: Fmp4InitSummary; private audio?: AudioTrackInfo; private moof?: Buffer;
  private queue: Buffer[] = []; private wake?: () => void; private nextAudioTime?: number;
  constructor(private readonly source: CameraDeviceSource, private readonly audioEnabled: boolean,
    private readonly configuration: CameraRecordingConfiguration, private readonly binaryPath?: string,
    private readonly inputOverride?: string, private readonly report: (stage: string, details: Record<string, string | number | boolean>) => void = () => undefined,
    private readonly videoPlan?: H264VideoPlan,
    private readonly resolutionRecovery?: H264InputRecovery, private readonly ring = false,
    private readonly directVideoRecovery?: () => Promise<string | undefined>) {
    this.initSegment = new Promise((resolve, reject) => { this.resolveInit = resolve; this.rejectInit = reject; }); void this.initSegment.catch(() => undefined);
  }
  async startStream(options: Fmp4SessionOptions): Promise<void> {
    if (this.child || this.stopping) throw new Error('H264 recording session already started or stopped');
    try {
      if (this.configuration.audioCodec.type !== 0 || this.configuration.audioCodec.samplerate !== 5 || this.configuration.audioCodec.audioChannels !== 1) throw new Error('H264 HKSV requires negotiated AAC-LC 48kHz mono');
      const bitrate = this.configuration.audioCodec.bitrate;
      if (!Number.isFinite(bitrate) || bitrate <= 0 || bitrate > 512) throw new Error('Invalid negotiated HKSV audio bitrate');
      const runtime = await inspectH264AudioRuntime(this.binaryPath);
      const directVideo = this.resolutionRecovery?.preferDirectVideo ? await this.directVideoRecovery?.() : undefined;
      this.directVideoOnly = !!directVideo;
      if (!directVideo && this.resolutionRecovery) this.resolutionRecovery.preferDirectVideo = false;
      const input = directVideo ?? this.inputOverride ?? this.source.generateRTSPUrl({ video: true, audio: this.audioEnabled, backchannel: false, gop: !this.resolutionRecovery?.retryWithoutGop });
      if (this.stopping) throw new Error('H264 recording startup cancelled');
      const fragmentUs = options.fragDuration ?? 4_000_000;
      if (!Number.isFinite(fragmentUs) || fragmentUs <= 0 || fragmentUs > 10_000_000) throw new Error('Invalid HKSV fragment duration');
      const resolution = this.configuration.videoCodec.resolution;
      if (this.videoPlan && (resolution[0] !== this.videoPlan.outputWidth || resolution[1] !== this.videoPlan.outputHeight)) {
        throw new Error(`H.264 HKSV negotiated ${resolution[0]}x${resolution[1]}, expected selected output ${this.videoPlan.outputWidth}x${this.videoPlan.outputHeight}`);
      }
      const videoBitrate = this.configuration.videoCodec.parameters?.bitRate || 2500;
      let plan = this.videoPlan;
      if (!this.directVideoOnly && this.resolutionRecovery?.normalize && plan?.mode === 'passthrough') {
        if (!runtime.h264VideoEncoder) throw new Error('H.264 HKSV resolution recovery requires a verified H.264 encoder');
        plan = { ...plan, mode: 'transcode-1080p', encoder: runtime.h264VideoEncoder };
      }
      const child = spawn(runtime.binary, h264RecordingArgs(input, this.audioEnabled, bitrate, fragmentUs, plan,
        videoBitrate, resolution[2], !!directVideo), { stdio: ['ignore', 'pipe', 'pipe'] });
      this.child = child;
      const startedAt = Date.now();
      this.lastOutput = startedAt;
      let lastByteAt = startedAt;
      const streamName = !directVideo && !this.inputOverride && input.startsWith('rtsp://') ? new URL(input).pathname.slice(1) : undefined;
      const monitor = streamName ? new ProducerMonitor(() => producerId(streamName)) : undefined;
      this.watchdog = setInterval(() => {
        const now = Date.now();
        const gapMs = now - this.lastOutput;
        const idleMs = now - lastByteAt;
        if (monitor && (this.ring || idleMs >= 3000 || !this.hasMedia)) {
          const interval = this.ring ? 2000 : 5000;
          void monitor.poll(now, lastByteAt, interval).then(changed => {
            if (!changed || this.stopping || this.error || lastByteAt > now - 4500) return;
            if (!this.hasMedia && now - startedAt < 10000) return;
            this.report('h264-producer-changed', { idleMs, ring: this.ring });
            const error = new Error('Camera.UI replaced an inactive H264 producer');
            error.name = 'ProducerChangedError';
            this.fail(error, true);
          });
        }
        const limit = recordingStallLimitMs(this.ring, this.hasMedia, fragmentUs / 1000, now - startedAt);
        if (gapMs <= 30_000 && idleMs <= limit) return;
        this.report('h264-producer-stall', { gapMs, idleMs, limitMs: limit, uptimeMs: now - startedAt, ring: this.ring, established: this.hasMedia });
        this.fail(new Error(`H264 HKSV produced no media for ${Math.floor(gapMs / 1000)} seconds`), true);
      }, 1000);
      this.watchdog.unref();
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-4096); });
      child.stdout.on('data', (chunk: Buffer) => { lastByteAt = Date.now(); try { this.consume(chunk); } catch (error) { this.fail(safeError(error)); } });
      this.exited = new Promise<void>(resolve => {
        child.once('error', error => { this.fail(safeError(error)); resolve(); });
        child.once('close', code => {
          if (!this.stopping) {
            const error = safeError(new Error(`H264 HKSV FFmpeg exited ${String(code)}: ${stderr}`));
            if (this.directVideoRecovery && !this.hasMedia && /dimensions not set|unspecified size/u.test(stderr)) {
              error.name = 'H264VideoBootstrapError';
            }
            this.fail(error, true);
          }
          resolve();
        });
      });
      await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
      this.report('h264-recording-started', { video: plan?.mode ?? 'passthrough', outputWidth: this.videoPlan?.outputWidth ?? 0,
        outputHeight: this.videoPlan?.outputHeight ?? 0, videoEncoder: plan?.encoder ?? 'none',
        audio: this.audioEnabled ? (directVideo ? 'AAC_LC_SILENCE' : 'AAC_LC') : 'disabled', sampleRate: 48000, channels: 1, bitrateKbps: bitrate });
    } catch (error) { this.fail(safeError(error)); await this.stop(); throw safeError(error); }
  }
  private consume(chunk: Buffer): void {
    if (this.stopping || this.error) return;
    if (this.pending.length + chunk.length > 32 * 1024 * 1024) throw new Error('H264 fMP4 pending buffer exceeded 32MiB');
    this.pending = Buffer.concat([this.pending, chunk]);
    while (this.pending.length >= 8) {
      const size = this.pending.readUInt32BE(0);
      if (size < 8 || size > 32 * 1024 * 1024) throw new Error('Invalid H264 fMP4 box size');
      if (this.pending.length < size) break;
      const box = Buffer.from(this.pending.subarray(0, size)); this.pending = this.pending.subarray(size);
      const type = box.toString('ascii', 4, 8);
      if (type === 'ftyp' || type === 'moov') {
        this.initParts.push(box);
        if (type === 'moov') {
          this.init = Buffer.concat(this.initParts); this.initParts = [];
          this.video = Fmp4Inspector.inspectInit(this.init);
          if (this.video.codec !== 'h264') throw new Error('H264 recording refuses a non-H264 source');
          if (!this.video.width || !this.video.height) throw new Error('Native H264 dimensions are missing');
          if (this.videoPlan && (this.video.width !== this.videoPlan.outputWidth || this.video.height !== this.videoPlan.outputHeight)) {
            if (!this.directVideoOnly && this.videoPlan.mode === 'passthrough' && this.resolutionRecovery && !this.resolutionRecovery.normalize) {
              this.resolutionRecovery.normalize = true;
              this.report('h264-recording-resolution-recovery', {
                width: this.video.width, height: this.video.height,
                expectedWidth: this.videoPlan.outputWidth, expectedHeight: this.videoPlan.outputHeight,
              });
            }
            throw new Error(`H.264 HKSV output dimensions ${this.video.width}x${this.video.height} do not match selected ${this.videoPlan.outputWidth}x${this.videoPlan.outputHeight}`);
          }
          if (this.audioEnabled) {
            this.audio = AudioRecordingInspector.inspectInit(this.init);
            if (this.audio.config.profile !== 'AAC_LC' || this.audio.config.sampleRate !== 48000 || this.audio.config.channels !== 1 || this.audio.timescale !== 48000) throw new Error('Invalid AAC-LC 48kHz mono AudioSpecificConfig');
          }
        }
      } else if (type === 'moof') { if (this.moof) throw new Error('H264 fMP4 fragment is missing mdat'); this.moof = box; }
      else if (type === 'mdat' && this.moof) {
        if (!this.init || !this.video) throw new Error('H264 media arrived before init');
        const fragment = Buffer.concat([this.moof, box]); this.moof = undefined;
        const video = Fmp4Inspector.inspectFragment(fragment, this.video);
        if (!video.count || video.keyframeIndices[0] !== 0) throw new Error('H264 HKSV fragment must contain video and start at a keyframe');
        if (this.audio) {
          const audio = AudioRecordingInspector.inspectFragment(fragment, this.audio);
          if (this.nextAudioTime !== undefined && Math.abs(audio.decodeTime - this.nextAudioTime) > 1) throw new Error('H264 HKSV AAC decode timeline is discontinuous');
          this.nextAudioTime = audio.endDecodeTime;
        }
        if (this.queue.length >= 8 || this.queue.reduce((sum, data) => sum + data.length, 0) + fragment.length > 64 * 1024 * 1024) throw new Error('H264 HKSV consumer queue exceeded bounds');
        if (!this.hasMedia && this.directVideoOnly) {
          this.report('ffmpeg-started', { route: 'direct-video', silentAudioFallback: this.audioEnabled });
        }
        this.hasMedia = true; this.lastOutput = Date.now(); this.resolveInit(this.init); this.queue.push(fragment); this.wake?.();
      }
    }
  }
  async *streamBoxes(signal?: AbortSignal): AsyncGenerator<Buffer> {
    const abort = () => this.wake?.(); signal?.addEventListener('abort', abort, { once: true });
    try {
      while (!this.stopping && !signal?.aborted) {
        if (this.error) throw this.error;
        if (this.queue.length) { yield this.queue.shift()!; continue; }
        await new Promise<void>(resolve => { this.wake = resolve; }); this.wake = undefined;
      }
    } finally { signal?.removeEventListener('abort', abort); }
  }
  private fail(error: Error, retryRoute = false): void {
    if (this.error || this.stopping) return;
    if (this.watchdog) clearInterval(this.watchdog);
    if (this.directVideoRecovery && this.resolutionRecovery) {
      if (this.resolutionRecovery.preferDirectVideo) this.resolutionRecovery.preferDirectVideo = false;
      else if (!this.hasMedia && retryRoute) {
        this.resolutionRecovery.preferDirectVideo = true;
        this.report('h264-direct-video-retry', { reason: error.name });
      }
    }
    // RTSP may close before the startup watchdog runs. Alternate the keyframe
    // request on that path too, once per failed producer, never on disposal.
    if (retryRoute && !this.hasMedia && !this.inputOverride && !this.ring && this.resolutionRecovery) {
      this.resolutionRecovery.retryWithoutGop = !this.resolutionRecovery.retryWithoutGop;
      this.report('h264-retry-route', { gop: !this.resolutionRecovery.retryWithoutGop });
    }
    this.error = error; this.rejectInit(error); this.wake?.();
    this.report('h264-recording-failed', { message: error.message });
    void stopChild(this.child, this.exited);
  }
  async stop(): Promise<void> {
    if (this.closing) return await this.closing;
    this.stopping = true; if (this.watchdog) clearInterval(this.watchdog); this.rejectInit(this.error ?? new Error('H264 recording stopped')); this.wake?.();
    this.closing = (async () => { await stopChild(this.child, this.exited); this.queue = []; this.pending = Buffer.alloc(0); })();
    await this.closing;
  }
}

/** H.264 recording producer backed by the shared HDS lifecycle. */
export class H264HksvRecordingDelegate extends CameraUiHdsRecordingDelegate {
  private readonly selectConfiguration: (configuration: CameraRecordingConfiguration | undefined) => void;
  private selectedKey?: string; private recordingActive = false;
  constructor(source: CameraDeviceSource, report: (stage: string, error: Error) => void,
    diagnostic: (stage: string, details: Record<string, string | number | boolean>) => void = () => undefined,
    inputOverride?: string, videoPlan?: H264VideoPlan, sourceProvider?: () => CameraDeviceSource, normalizeVideo = false, ring = false, directVideoRecovery?: () => Promise<string | undefined>) {
    let selected: CameraRecordingConfiguration | undefined;
    const resolutionRecovery: H264InputRecovery = { normalize: normalizeVideo };
    super(source, report, 8_000, 8, { videoCodec: 'h264', sourceProvider, normalizeTiming: true,
      beforeSilentAudioRetry: directVideoRecovery ? () => { resolutionRecovery.preferDirectVideo = false; } : undefined,
      sessionFactory: (audio, _inputOverride, sessionDiagnostic) => {
        if (!selected) throw new Error('HKSV has not negotiated a recording configuration');
        return new H264RecordingSession(sourceProvider?.() ?? source, audio, selected, undefined, inputOverride,
          sessionDiagnostic, videoPlan, resolutionRecovery, ring, directVideoRecovery);
      } }, diagnostic);
    this.selectConfiguration = configuration => { selected = configuration; };
  }
  override updateRecordingActive(active: boolean): void { this.recordingActive = active; super.updateRecordingActive(active); }
  override updateRecordingConfiguration(configuration: CameraRecordingConfiguration | undefined): void {
    const key = configuration ? JSON.stringify(configuration) : undefined;
    const changed = this.selectedKey !== undefined && key !== this.selectedKey && this.recordingActive;
    this.selectConfiguration(configuration); this.selectedKey = key;
    super.updateRecordingConfiguration(configuration);
    if (changed) void this.restartSession().catch(error => this.report('reconfigure', error instanceof Error ? error : new Error(String(error))));
  }
}
