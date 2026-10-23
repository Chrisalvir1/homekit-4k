import { spawn, type ChildProcess } from 'node:child_process';
import type { CameraDeviceSource, Fmp4SessionOptions } from '@camera.ui/sdk';
import type { CameraRecordingConfiguration } from '@homebridge/hap-nodejs';
import { CameraUiHdsRecordingDelegate } from '../recording/CameraUiHdsRecordingDelegate.ts';
import type { RecordingFmp4Session } from '../recording/AudioOnlyFmp4Session.ts';
import { Fmp4Inspector, type Fmp4InitSummary } from '../media/Fmp4Inspector.ts';
import { AudioRecordingInspector, type AudioTrackInfo } from '../audio/AudioRecordingInspector.ts';
import { inputArgs, inspectH264AudioRuntime, probeH264Audio, safeError, stopChild } from './AudioRuntime.ts';
import { H264NativeRecordingSession } from './H264NativeRecordingSession.ts';
import { h264VideoEncoderArgs, h264VideoFilter, type H264VideoPlan } from './VideoProcessing.ts';

export function h264RecordingArgs(input: string, audio: boolean, bitrate: number, fragmentUs: number, videoPlan?: H264VideoPlan,
  videoBitrateKbps = 2500, fps = 30): string[] {
  const video = videoPlan?.mode === 'transcode-1080p'
    ? ['-vf', h264VideoFilter(videoPlan.outputWidth, videoPlan.outputHeight), ...h264VideoEncoderArgs(videoPlan.encoder!, videoBitrateKbps, fps)]
    : ['-c:v', 'copy'];
  const recordingInput = /^rtsps?:/iu.test(input)
    ? ['-probesize', '5000000', '-analyzeduration', '5000000', '-rtsp_transport', 'tcp', '-i', input]
    : inputArgs(input);
  return ['-hide_banner', '-loglevel', 'error', ...(!/^rtsps?:/iu.test(input) ? ['-re'] : []), ...recordingInput, '-map', '0:v:0', ...video,
    ...(audio ? ['-map', '0:a:0?', '-c:a', 'aac', '-profile:a', 'aac_low', '-ar', '48000', '-ac', '1',
      '-b:a', `${bitrate}k`, '-af', 'aresample=async=1:first_pts=0'] : ['-an']),
    '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-min_frag_duration', String(Math.min(2_000_000, fragmentUs)),
    '-flush_packets', '1', '-f', 'mp4', 'pipe:1'];
}
/** Ask Camera.UI's H.264 relay for a keyframe with its parameter sets on the recorder fallback path. */
export function h264RecordingSourceOptions(audio: boolean) {
  return { video: true, audio, backchannel: false, gop: true } as const;
}
/** H264-only fMP4 producer. Missing audio fails explicitly; synthetic silence is never substituted. */
export class H264RecordingSession implements RecordingFmp4Session {
  readonly initSegment: Promise<Buffer>;
  private resolveInit!: (data: Buffer) => void; private rejectInit!: (error: Error) => void;
  private child?: ChildProcess; private exited?: Promise<void>; private stopping = false; private closing?: Promise<void>;
  private watchdog?: ReturnType<typeof setInterval>; private lastOutput = Date.now();
  private error?: Error; private pending = Buffer.alloc(0); private initParts: Buffer[] = []; private init?: Buffer;
  private video?: Fmp4InitSummary; private audio?: AudioTrackInfo; private moof?: Buffer;
  private queue: Buffer[] = []; private wake?: () => void; private nextAudioTime?: number;
  constructor(private readonly source: CameraDeviceSource, private readonly audioEnabled: boolean,
    private readonly configuration: CameraRecordingConfiguration, private readonly binaryPath?: string,
    private readonly inputOverride?: string, private readonly report: (stage: string, details: Record<string, string | number | boolean>) => void = () => undefined,
    private readonly videoPlan?: H264VideoPlan) {
    this.initSegment = new Promise((resolve, reject) => { this.resolveInit = resolve; this.rejectInit = reject; }); void this.initSegment.catch(() => undefined);
  }
  async startStream(options: Fmp4SessionOptions): Promise<void> {
    if (this.child || this.stopping) throw new Error('H264 recording session already started or stopped');
    try {
      if (this.configuration.audioCodec.type !== 0 || this.configuration.audioCodec.samplerate !== 5 || this.configuration.audioCodec.audioChannels !== 1) throw new Error('H264 HKSV requires negotiated AAC-LC 48kHz mono');
      const bitrate = this.configuration.audioCodec.bitrate;
      if (!Number.isFinite(bitrate) || bitrate <= 0 || bitrate > 512) throw new Error('Invalid negotiated HKSV audio bitrate');
      const runtime = await inspectH264AudioRuntime(this.binaryPath);
      const input = this.inputOverride ?? this.source.generateRTSPUrl(h264RecordingSourceOptions(this.audioEnabled));
      if (this.audioEnabled) {
        try {
          const observed = await probeH264Audio(input, runtime.binary);
          this.report('h264-audio-input', { codec: observed.codec, sampleRate: observed.sampleRate, channels: observed.channels });
        } catch (probeError) {
          this.report('h264-audio-input-fallback', { message: probeError instanceof Error ? probeError.message : String(probeError) });
        }
      }
      if (this.stopping) throw new Error('H264 recording startup cancelled');
      const fragmentUs = options.fragDuration ?? 4_000_000;
      if (!Number.isFinite(fragmentUs) || fragmentUs <= 0 || fragmentUs > 10_000_000) throw new Error('Invalid HKSV fragment duration');
      const resolution = this.configuration.videoCodec.resolution;
      const videoBitrate = this.configuration.videoCodec.parameters?.bitRate || 2500;
      const child = spawn(runtime.binary, h264RecordingArgs(input, this.audioEnabled, bitrate, fragmentUs, this.videoPlan,
        videoBitrate, resolution[2]), { stdio: ['ignore', 'pipe', 'pipe'] });
      this.child = child; this.lastOutput = Date.now();
      this.watchdog = setInterval(() => { if (Date.now() - this.lastOutput > 60_000) this.fail(new Error('H264 HKSV produced no media for 60 seconds')); }, 1000); this.watchdog.unref();
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-4096); });
      child.stdout.on('data', (chunk: Buffer) => { try { this.consume(chunk); } catch (error) { this.fail(safeError(error)); } });
      this.exited = new Promise<void>(resolve => {
        child.once('error', error => { this.fail(safeError(error)); resolve(); });
        child.once('close', code => { if (!this.stopping) this.fail(safeError(new Error(`H264 HKSV FFmpeg exited ${String(code)}: ${stderr}`))); resolve(); });
      });
      await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
      this.report('h264-recording-started', { video: this.videoPlan?.mode ?? 'passthrough', outputWidth: this.videoPlan?.outputWidth ?? 0,
        outputHeight: this.videoPlan?.outputHeight ?? 0, videoEncoder: this.videoPlan?.encoder ?? 'none',
        audio: this.audioEnabled ? 'AAC_LC' : 'disabled', sampleRate: 48000, channels: 1, bitrateKbps: bitrate });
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
          if (this.nextAudioTime !== undefined && Math.abs(audio.decodeTime - this.nextAudioTime) > 48000) {
            this.report('h264-audio-discontinuous', { expected: this.nextAudioTime, actual: audio.decodeTime });
          }
          this.nextAudioTime = audio.endDecodeTime;
        }
        if (this.queue.length >= 8 || this.queue.reduce((sum, data) => sum + data.length, 0) + fragment.length > 64 * 1024 * 1024) throw new Error('H264 HKSV consumer queue exceeded bounds');
        this.lastOutput = Date.now(); this.resolveInit(this.init); this.queue.push(fragment); this.wake?.();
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
  private fail(error: Error): void {
    if (this.error || this.stopping) return;
    if (this.watchdog) clearInterval(this.watchdog);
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

/** Reuse the existing HDS lifecycle through its factory; never modify the HEVC producer or shared delegate. */
export class H264HksvRecordingDelegate extends CameraUiHdsRecordingDelegate {
  private readonly selectConfiguration: (configuration: CameraRecordingConfiguration | undefined) => void;
  private selectedKey?: string; private recordingActive = false;
  private retryTimer?: ReturnType<typeof setTimeout>; private retryAttempt = 0;
  constructor(source: CameraDeviceSource, report: (stage: string, error: Error) => void,
    diagnostic: (stage: string, details: Record<string, string | number | boolean>) => void = () => undefined,
    inputOverride?: string, videoPlan?: H264VideoPlan,
    private readonly onInactive?: () => void) {
    let selected: CameraRecordingConfiguration | undefined;
    let recover = () => {};
    super(source, (stage, error) => {
      report(stage, error);
      if (['start', 'reconfigure', 'audio-setting', 'session-restart-failed'].includes(stage)) recover();
    }, 8_000, 8, { videoCodec: 'h264', sessionFactory: audio => {
      if (!selected) throw new Error('HKSV has not negotiated a recording configuration');
      const configuration = selected;
      const fallback = () => new H264RecordingSession(source, audio, configuration, undefined, inputOverride, diagnostic, videoPlan);
      return new H264NativeRecordingSession(source, audio, configuration, videoPlan, fallback, diagnostic);
    } }, diagnostic);
    this.selectConfiguration = configuration => { selected = configuration; };
    recover = () => this.scheduleRecovery();
  }
  override updateRecordingActive(active: boolean): void {
    this.recordingActive = active;
    if (!active) {
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
      this.retryAttempt = 0;
      this.onInactive?.();
    }
    super.updateRecordingActive(active);
  }
  private scheduleRecovery(): void {
    if (!this.recordingActive || this.retryTimer || !this.selectedKey) return;
    const delay = Math.min(60_000, 3_000 * 2 ** Math.min(this.retryAttempt++, 5));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (!this.recordingActive) return;
      super.updateRecordingActive(false);
      super.updateRecordingActive(true);
    }, delay);
    this.retryTimer.unref();
  }
  override async close(): Promise<void> {
    this.recordingActive = false;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    await super.close();
  }
  override updateRecordingConfiguration(configuration: CameraRecordingConfiguration | undefined): void {
    const key = configuration ? JSON.stringify(configuration) : undefined;
    const restart = this.selectedKey !== undefined && key !== this.selectedKey && this.recordingActive;
    if (restart) super.updateRecordingActive(false);
    this.selectConfiguration(configuration); this.selectedKey = key; super.updateRecordingConfiguration(configuration);
    if (restart) super.updateRecordingActive(true);
  }
}
