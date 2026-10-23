import type { CameraDeviceSource, Fmp4SessionOptions } from '@camera.ui/sdk';
import type { CameraRecordingConfiguration } from '@homebridge/hap-nodejs';
import type { RecordingFmp4Session } from '../recording/AudioOnlyFmp4Session.ts';
import { Fmp4Inspector } from '../media/Fmp4Inspector.ts';
import { AudioRecordingInspector } from '../audio/AudioRecordingInspector.ts';
import { safeError } from './AudioRuntime.ts';
import type { H264VideoPlan } from './VideoProcessing.ts';

/** H.264 only: prefer Camera.UI's native muxer, retaining the negotiated AAC contract. */
export class H264NativeRecordingSession implements RecordingFmp4Session {
  readonly initSegment: Promise<Buffer>;
  private resolveInit!: (data: Buffer) => void;
  private rejectInit!: (error: Error) => void;
  private session?: RecordingFmp4Session;
  private stopped = false;
  constructor(private readonly source: CameraDeviceSource, private readonly audio: boolean,
    private readonly configuration: CameraRecordingConfiguration, private readonly plan: H264VideoPlan | undefined,
    private readonly fallback: () => RecordingFmp4Session,
    private readonly report: (stage: string, details: Record<string, string | number | boolean>) => void,
    private readonly stallMs = 25_000) {
    this.initSegment = new Promise((resolve, reject) => { this.resolveInit = resolve; this.rejectInit = reject; });
    void this.initSegment.catch(() => undefined);
  }
  async startStream(options: Fmp4SessionOptions): Promise<void> {
    const native = this.source.createFmp4Session({ video: true, audio: this.audio, backchannel: false, gop: false });
    this.session = native;
    try {
      const [width, height, fps] = this.configuration.videoCodec.resolution;
      await deadline(native.startStream({ ...options, supportedVideoCodecs: ['h264'], supportedAudioCodecs: ['aac'],
        ...(this.plan?.mode === 'transcode-1080p' ? { video: { width, height, fps,
          bitrate: this.configuration.videoCodec.parameters.bitRate * 1000 } } : {}),
        audio: { encoderOptions: { b: this.configuration.audioCodec.bitrate * 1000 } } }), this.stallMs);
      const init = await deadline(native.initSegment, this.stallMs);
      const video = Fmp4Inspector.inspectInit(init);
      if (video.codec !== 'h264' || !video.width || !video.height || video.width > 1920 || video.height > 1080) throw new Error('Native recording output exceeds H.264 HomeKit profile');
      if (this.audio) {
        const audio = AudioRecordingInspector.inspectInit(init);
        if (audio.config.profile !== 'AAC_LC' || audio.config.sampleRate !== 48000 || audio.config.channels !== 1 || audio.timescale !== 48000) {
          throw new Error('Native audio does not match negotiated AAC-LC 48kHz mono');
        }
      }
      if (this.stopped) throw new Error('H264 native recording stopped during startup');
      this.report('h264-native-recording-ready', { width: video.width, height: video.height });
      this.resolveInit(init);
    } catch (error) {
      await native.stop();
      if (this.stopped) { this.rejectInit(safeError(error)); throw error; }
      this.report('h264-native-recording-fallback', { reason: safeError(error).message });
      const fallback = this.fallback(); this.session = fallback;
      try {
        await fallback.startStream(options);
        this.resolveInit(await deadline(fallback.initSegment, this.stallMs));
      } catch (failure) { this.rejectInit(safeError(failure)); await fallback.stop(); throw failure; }
    }
  }
  async *streamBoxes(signal?: AbortSignal): AsyncGenerator<Buffer> {
    const session = this.session;
    if (!session || this.stopped) return;
    const abort = new AbortController();
    const cancel = () => abort.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) abort.abort();
    const iterator = session.streamBoxes(abort.signal);
    try {
      while (!this.stopped && !abort.signal.aborted) {
        const next = await deadline(iterator.next(), this.stallMs);
        if (next.done) break;
        yield next.value;
      }
    } finally {
      abort.abort(); signal?.removeEventListener('abort', cancel);
      await session.stop();
    }
  }
  async stop(): Promise<void> {
    this.stopped = true;
    this.rejectInit(new Error('H264 recording stopped'));
    await this.session?.stop();
  }
}
async function deadline<T>(operation: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('H264 recording delivered no media within 25 seconds')), ms);
    })]);
  } finally { if (timer) clearTimeout(timer); }
}
