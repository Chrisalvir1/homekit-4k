import { spawn, type ChildProcess } from 'node:child_process';
import type { CameraDeviceSource, Fmp4SessionOptions } from '@camera.ui/sdk';
import { resolveCameraUiFfmpegPath } from '../hksv3/OpusRtpTranscoder.ts';
import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';

export type CameraUiRtspAudioCodec = 'auto' | 'aac' | 'opus' | 'pcma';

/** Map only codecs that Camera.UI's documented RTSP URL API can request. */
export function resolveCameraUiRtspAudioCodec(codec: string): CameraUiRtspAudioCodec | undefined {
  const normalized = codec.trim().toLowerCase().replace(/[^a-z0-9]/gu, '');
  // Camera.UI's explicit ?audio=aac route returned video-only for this host's
  // native 16 kHz AAC source. Its documented ?audio route exposes the probed
  // native track and FFmpeg can decode it, so use that route for AAC inputs.
  if (normalized === 'aac' || normalized === 'mpeg4generic') return 'auto';
  if (normalized === 'opus') return 'opus';
  if (normalized === 'pcma' || normalized === 'alaw' || normalized === 'g711alaw') return 'pcma';
  return undefined;
}

export interface RecordingFmp4Session {
  readonly initSegment: Promise<Buffer>;
  startStream(options: Fmp4SessionOptions): Promise<void>;
  streamBoxes(signal?: AbortSignal): AsyncGenerator<Buffer>;
  stop(): Promise<void>;
}

/** Remux compressed video unchanged; decode/encode only the audio for the HDS AAC contract. */
export class AudioOnlyFmp4Session implements RecordingFmp4Session {
  readonly initSegment: Promise<Buffer>;
  private resolveInit!: (data: Buffer) => void;
  private rejectInit!: (error: Error) => void;
  private initResolved = false;
  private firstFragmentLogged = false;
  private silentFallbackUsed = false;
  private directInputFallbackUsed = false;
  private fallbackTimer?: ReturnType<typeof setTimeout>;
  private child?: ChildProcess;
  private exit?: Promise<void>;
  private stopping = false;
  private error?: Error;
  private pending = Buffer.alloc(0);
  private init: Buffer[] = [];
  private moof?: Buffer;
  private queue: Buffer[] = [];
  private wake?: () => void;
  private stderr = '';
  constructor(private readonly source: CameraDeviceSource, private readonly codec: 'h264' | 'hevc',
    private readonly audioEnabled = true, private readonly binaryPath?: string, private readonly inputOverride?: string | (() => Promise<string | undefined>),
    private readonly audioCodec: 'aac' | 'opus' = 'aac',
    private readonly diagnostic?: (stage: string, details: Record<string, string | number | boolean>) => void,
    private readonly inputAudioCodec: CameraUiRtspAudioCodec = 'auto',
    private readonly audioSource?: CameraDeviceSource, private readonly audioFilter?: string,
    private readonly preferGop = false) {
    this.initSegment = new Promise((resolve, reject) => { this.resolveInit = resolve; this.rejectInit = reject; });
    void this.initSegment.catch(() => undefined);
  }
  async startStream(options: Fmp4SessionOptions): Promise<void> {
    if (this.child || this.stopping) throw new Error('Recording process already started or stopped');
    const binary = this.binaryPath ?? await resolveCameraUiFfmpegPath();
    await this.spawnFfmpeg(binary, options, false, this.inputAudioCodec);
  }
  private async spawnFfmpeg(binary: string, options: Fmp4SessionOptions, silentAudioFallback: boolean,
    requestedAudioCodec: CameraUiRtspAudioCodec = this.inputAudioCodec): Promise<void> {
    if (this.stopping) return;
    const override = this.directInputFallbackUsed ? undefined : this.inputOverride;
    const effectiveInputOverride = typeof override === 'function' ? await override() : override;
    if (this.stopping) return;
    const sameSource = Boolean(effectiveInputOverride) || !this.audioSource || this.audioSource === this.source || this.audioSource._id === this.source._id;
    // Keep the first keyframe during probing on managed video-only retries,
    // Go2RTC fallbacks after direct-route failures, or retries after init-without-media.
    const retryVideo = (silentAudioFallback || this.directInputFallbackUsed || this.preferGop) && !effectiveInputOverride && this.codec === 'hevc';
    const input = effectiveInputOverride ?? this.source.generateRTSPUrl({
      video: true, audio: sameSource && this.audioEnabled && !silentAudioFallback
        ? requestedAudioCodec === 'auto' ? true : requestedAudioCodec : false, backchannel: false, gop: retryVideo });
    const audioUrl = !sameSource && this.audioEnabled && !silentAudioFallback
      ? this.audioSource!.generateRTSPUrl({ video: false, audio: true, backchannel: false })
      : undefined;
    this.diagnostic?.('rtsp-input', {
      input: typeof override === 'function' ? 'onvif-managed' : new SecretRedactor().text(input),
      audioInput: audioUrl ? new SecretRedactor().text(audioUrl) : 'same',
      inputAudioCodec: this.audioEnabled && !silentAudioFallback ? requestedAudioCodec : 'none',
      silentAudioFallback,
    });
    const args = ['-hide_banner', '-loglevel', 'error',
      ...(input.startsWith('rtsp:')
        ? ['-fflags', retryVideo ? '+discardcorrupt' : '+nobuffer+discardcorrupt', '-flags', 'low_delay', '-probesize', '262144', '-analyzeduration', '500000', '-rtsp_transport', 'tcp', '-timeout', '15000000']
        : []),
      ...(effectiveInputOverride && !effectiveInputOverride.startsWith('rtsp:') ? ['-re'] : []), '-i', input,
      ...(audioUrl
        ? ['-fflags', '+nobuffer+discardcorrupt', '-flags', 'low_delay', '-probesize', '262144', '-analyzeduration', '500000', '-rtsp_transport', 'tcp', '-timeout', '15000000', '-i', audioUrl]
        : []),
      ...(silentAudioFallback && this.audioEnabled ? ['-re', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono'] : []),
      '-map', '0:v:0',
      ...(this.audioEnabled
        ? ['-map', silentAudioFallback ? (audioUrl ? '2:a:0' : '1:a:0') : (audioUrl ? '1:a:0' : '0:a:0?')]
        : []),
      '-c:v', 'copy',
      ...(this.codec === 'hevc' ? ['-tag:v', 'hvc1'] : []),
      ...(this.audioEnabled ? [...(this.audioCodec === 'opus' ? ['-c:a', 'libopus', '-frame_duration', '20', '-b:a', '24k']
        : ['-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '64k']), '-ar', '48000', '-ac', '1',
        ...(silentAudioFallback ? [] : ['-af', this.audioFilter ?? 'highpass=f=150:poles=2,lowpass=f=3500:poles=2,afftdn=nf=-40,volume=2.0,aresample=48000:first_pts=0:async=1'])] : ['-an']),
      '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-flush_packets', '1',
      ...(silentAudioFallback ? ['-shortest'] : ['-min_frag_duration', String(Math.min(2_000_000, options.fragDuration ?? 2_000_000))]),
      '-f', 'mp4', 'pipe:1'];
    this.stderr = ''; this.pending = Buffer.alloc(0); this.init = []; this.moof = undefined; this.firstFragmentLogged = false;
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    this.diagnostic?.('ffmpeg-started', { pid: child.pid ?? -1, codec: this.codec, audio: this.audioCodec, silentAudioFallback });
    const retireChild = () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const force = setTimeout(() => child.kill('SIGKILL'), 1000);
      force.unref();
      child.once('close', () => clearTimeout(force));
      child.kill('SIGTERM');
    };
    const canDirectFallback = Boolean(effectiveInputOverride) && !this.directInputFallbackUsed;
    const triggerDirectFallback = (reason = 'input-closed') => {
      if (this.stopping || this.initResolved || this.child !== child || !canDirectFallback) return false;
      if (this.fallbackTimer) { clearTimeout(this.fallbackTimer); this.fallbackTimer = undefined; }
      this.directInputFallbackUsed = true;
      this.diagnostic?.('direct-rtsp-fallback', {
        reason, route: 'go2rtc', stderr: this.safeStderr().slice(-1200) });
      retireChild();
      void this.spawnFfmpeg(binary, options, silentAudioFallback, requestedAudioCodec)
        .catch(err => this.fail(err instanceof Error ? err : new Error(String(err))));
      return true;
    };
    const canFallback = !silentAudioFallback && this.audioEnabled;
    const triggerFallback = (reason: 'audio-timeout' | 'input-closed') => {
      if (this.stopping || this.initResolved || this.child !== child) return false;
      if (this.fallbackTimer) { clearTimeout(this.fallbackTimer); this.fallbackTimer = undefined; }
      if (this.silentFallbackUsed) return false;
      this.silentFallbackUsed = true;
      this.diagnostic?.('audio-input-fallback', {
        reason, route: 'silent', stderr: this.safeStderr().slice(-1200) });
      retireChild();
      void this.spawnFfmpeg(binary, options, true, requestedAudioCodec)
        .catch(err => this.fail(err instanceof Error ? err : new Error(String(err))));
      return true;
    };
    if (canFallback) {
      // Fallback silencioso: 8s en Opus/CMAF (para entrar dentro del deadline de 25s del upload)
      // y 15s en HDS/AAC para dejar margen amplio antes del Init segment timeout de 45s.
      const fallbackMs = this.audioCodec === 'opus' ? 8_000 : 15_000;
      this.fallbackTimer = setTimeout(() => {
        if (!triggerDirectFallback('direct-timeout')) triggerFallback('audio-timeout');
      }, fallbackMs);
      this.fallbackTimer.unref();
    }
    child.stderr?.on('data', (data: Buffer) => { if (this.child === child) this.stderr = (this.stderr + data.toString()).slice(-4096); });
    child.stdout?.on('data', (data: Buffer) => {
      if (this.child !== child) return;
      try { this.consume(data); } catch (error) { this.fail(error instanceof Error ? error : new Error(String(error))); }
    });
    const childExit = new Promise<void>(resolve => {
      child.once('error', error => { if (this.child === child) this.fail(error); resolve(); });
      child.once('close', code => {
        if (this.child === child) {
          if (triggerDirectFallback()) { resolve(); return; }
          if (canFallback && triggerFallback('input-closed')) { resolve(); return; }
          if (!this.stopping) this.fail(new Error(`Recording FFmpeg ended (code=${String(code)}): ${this.safeStderr()}`));
          this.wake?.();
        }
        resolve();
      });
    });
    this.exit = childExit;
    await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  }
  private safeStderr(): string {
    return typeof this.inputOverride === 'function' ? '[private source]' : new SecretRedactor().text(this.stderr);
  }
  private consume(data: Buffer): void {
    if (this.stopping || this.error) return;
    if (this.pending.length + data.length > 32 * 1024 * 1024) throw new Error('FMP4 box exceeds 32 MiB');
    this.pending = Buffer.concat([this.pending, data]);
    while (this.pending.length >= 8) {
      const size = this.pending.readUInt32BE(0);
      if (size < 8 || size > 32 * 1024 * 1024) throw new Error('Invalid bounded FMP4 box size');
      if (this.pending.length < size) break;
      const box = Buffer.from(this.pending.subarray(0, size)); this.pending = this.pending.subarray(size);
      const type = box.toString('ascii', 4, 8);
      if (type === 'ftyp' || type === 'moov') {
        this.init.push(box);
        if (type === 'moov') {
          const init = Buffer.concat(this.init);
          this.initResolved = true;
          if (this.fallbackTimer) { clearTimeout(this.fallbackTimer); this.fallbackTimer = undefined; }
          this.diagnostic?.('init-boxes', { bytes: init.length, boxes: this.init.map(part => part.toString('ascii', 4, 8)).join(',') });
          this.resolveInit(init); this.init = [];
        }
      } else if (type === 'moof') this.moof = box;
      else if (type === 'mdat' && this.moof) {
        if (this.queue.length >= 8 || this.queue.reduce((sum, part) => sum + part.length, 0) + box.length > 64 * 1024 * 1024) {
          throw new Error('FMP4 consumer exceeded bounded queue');
        }
        const fragment = Buffer.concat([this.moof, box]);
        if (!this.firstFragmentLogged) {
          this.firstFragmentLogged = true;
          this.diagnostic?.('first-fragment', { bytes: fragment.length });
        }
        this.queue.push(fragment); this.moof = undefined; this.wake?.();
      }
    }
  }
  async *streamBoxes(signal?: AbortSignal): AsyncGenerator<Buffer> {
    const abort = () => this.wake?.(); signal?.addEventListener('abort', abort, { once: true });
    try {
      while (!this.stopping && !signal?.aborted) {
        if (this.queue.length) { yield this.queue.shift()!; continue; }
        if (this.error) throw this.error;
        await new Promise<void>(resolve => { this.wake = resolve; });
        this.wake = undefined;
      }
    } finally { signal?.removeEventListener('abort', abort); }
  }
  private fail(error: Error): void {
    if (this.error || this.stopping) return;
    if (this.fallbackTimer) { clearTimeout(this.fallbackTimer); this.fallbackTimer = undefined; }
    this.error = error; this.rejectInit(error); this.wake?.(); this.child?.kill('SIGTERM');
  }
  async stop(): Promise<void> {
    if (this.stopping) { await this.exit; return; }
    this.stopping = true;
    if (this.fallbackTimer) { clearTimeout(this.fallbackTimer); this.fallbackTimer = undefined; }
    this.rejectInit(new Error('Recording stopped')); this.wake?.();
    const child = this.child;
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const timer = setTimeout(() => child?.kill('SIGKILL'), 1000); timer.unref();
    try { await this.exit; } finally { clearTimeout(timer); this.pending = Buffer.alloc(0); this.queue = []; this.init = []; this.moof = undefined; }
  }
}
