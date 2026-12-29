import type { CameraDeviceSource } from '@camera.ui/sdk';
import type { CameraRecordingConfiguration, CameraRecordingDelegate, RecordingPacket } from '@homebridge/hap-nodejs';
import { AudioOnlyFmp4Session, type CameraUiRtspAudioCodec, type RecordingFmp4Session } from './AudioOnlyFmp4Session.ts';
import { normalizeFragmentTfdt, prependProducerReferenceTime } from './RecordingTiming.ts';
import { Fmp4Inspector } from '../media/Fmp4Inspector.ts';

interface RecordingConsumer { queue: Buffer[]; wake?: (value: Buffer | null) => void; closed: boolean; error?: Error }
interface TimedFragment { data: Buffer; at: number }
interface RecordingAttempt {
  streamId: number;
  attemptId: number;
  endAt?: number;
  consumer?: RecordingConsumer;
}

/** HAP HDS event recording backed by Camera.UI's fragmented-MP4 source. */
export class CameraUiHdsRecordingDelegate implements CameraRecordingDelegate {
  private active = false;
  private stopped = false;
  private closing?: Promise<void>;
  private configuration?: CameraRecordingConfiguration;
  private session?: RecordingFmp4Session;
  private audioEnabled = true;
  private collectorAbort?: AbortController;
  private startPromise?: Promise<void>;
  private restartPromise = Promise.resolve();
  private readonly prebuffer: TimedFragment[] = [];
  private readonly receivedAt = new WeakMap<Buffer, number>();
  private readonly consumers = new Set<RecordingConsumer>();
  private activeAttempt?: RecordingAttempt;
  private attemptSequence = 0;
  private motionEndAt?: number;
  private recoveryTimer?: ReturnType<typeof setTimeout>;
  private recoveryAttempts = 0;
  private recoveryProbe?: Promise<unknown>;
  private refreshSource = false;
  private skipRecoveryProbe = false;
  private useManagedRecordingInput = false;
  private fragmentWatchdog?: ReturnType<typeof setInterval>;
  private lastFragmentAt = 0;
  private silentAudioFallbackActive = false;
  private silentAudioFallbacks = 0;
  private silentAudioRetryTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly source: CameraDeviceSource, protected readonly report: (stage: string, error: Error) => void = () => undefined,
    private readonly maxPrebufferMs = 8_000, private readonly maxQueue = 8,
    private readonly options: { recoveryInput?: () => Promise<string | undefined>; sourceProvider?: () => CameraDeviceSource; audioSourceProvider?: () => CameraDeviceSource | undefined; videoCodec?: 'h264' | 'hevc'; inputAudioCodec?: CameraUiRtspAudioCodec; audioSource?: CameraDeviceSource; inputOverride?: string; audioFilter?: string; normalizeTiming?: boolean; silentAudioRetryMs?: number; beforeSilentAudioRetry?: () => void; sessionFactory?: (audioEnabled: boolean, inputOverride?: string, diagnostic?: (stage: string, details: Record<string, string | number | boolean>) => void) => RecordingFmp4Session } = {},
    private readonly diagnostic: (stage: string, details: Record<string, string | number | boolean>) => void = () => undefined) {
    if (!Number.isSafeInteger(maxPrebufferMs) || maxPrebufferMs < 0 || maxPrebufferMs > 30_000 ||
      !Number.isSafeInteger(maxQueue) || maxQueue < 1 || maxQueue > 32) throw new RangeError('Invalid HDS recording buffer limits');
  }

  setAudioEnabled(enabled: boolean): void {
    if (this.audioEnabled === enabled) return;
    this.audioEnabled = enabled;
    this.diagnostic('recording-audio-active', { enabled });
    if (this.active) void this.enqueue(async () => { await this.stopSession(); await this.startSession(); })
      .catch(error => this.report('audio-setting', asError(error)));
  }

  updateRecordingAudioActive(active: boolean): void {
    this.setAudioEnabled(active);
  }

  updateRecordingActive(active: boolean): void {
    if (this.stopped || this.active === active) return;
    this.active = active;
    this.diagnostic('recording-active', { active });
    if (active) void this.ensureSession().catch(error => this.report('start', asError(error)));
    else {
      this.motionEndAt = undefined;
      this.collectorAbort?.abort();
      void this.enqueue(() => this.stopSession());
    }
  }

  updateRecordingConfiguration(configuration: CameraRecordingConfiguration | undefined): void {
    const previous = this.configuration;
    this.configuration = configuration;
    if (!this.active) return;
    if (previous && configuration && this.session &&
      previous.videoCodec.type === configuration.videoCodec.type &&
      previous.audioCodec.type === configuration.audioCodec.type &&
      previous.mediaContainerConfiguration.fragmentLength === configuration.mediaContainerConfiguration.fragmentLength) {
      return;
    }
    void this.enqueue(async () => { await this.stopSession(); if (this.active && this.configuration) await this.startSession(); })
      .catch(error => this.report('reconfigure', asError(error)));
  }

  finishMotionRecording(postrollMs: number): void {
    if (!this.active || this.stopped) return;
    const endAt = this.motionEndAt ??= Date.now() + postrollMs;
    if (this.activeAttempt) this.activeAttempt.endAt ??= endAt;
  }

  resumeMotionRecording(): void {
    this.motionEndAt = undefined;
    const attempt = this.activeAttempt;
    if (attempt?.endAt !== undefined && Date.now() < attempt.endAt) attempt.endAt = undefined;
  }

  async *handleRecordingStreamRequest(streamId: number, signal?: AbortSignal,
    attemptId = --this.attemptSequence): AsyncGenerator<RecordingPacket> {
    if (this.stopped || !this.active || !this.configuration) throw new Error('HKSV recording is not active or configured');
    if (signal?.aborted) return;
    if (this.activeAttempt) throw new Error(`HDS stream ${this.activeAttempt.streamId} is already active`);
    const attempt: RecordingAttempt = { streamId, attemptId };
    if (this.motionEndAt !== undefined && Date.now() <= this.motionEndAt + this.maxPrebufferMs) {
      attempt.endAt = this.motionEndAt;
    }
    this.activeAttempt = attempt;
    const isCurrent = () => this.activeAttempt === attempt && !signal?.aborted;
    let finalized = false;
    let emittedFragments = 0;
    let emittedBytes = 0;
    try {
      // A failed restart can replace the retry timer while the same hub request waits.
      const deadline = Date.now() + 15_000;
      let waiting = false;
      while (true) {
        if (!isCurrent() || this.stopped || !this.active || !this.configuration) return;
        if (!this.recoveryTimer) {
          try {
            await this.ensureSession();
            break;
          } catch (error) {
            if (!this.recoveryTimer) throw error;
          }
        }
        if (Date.now() >= deadline) throw new Error('Recording source recovery timed out');
        if (!waiting) this.diagnostic('hds-waiting-for-recovery', { streamId, attemptId });
        waiting = true;
        await new Promise<void>(resolve => setTimeout(resolve, 100));
      }
      if (!this.configuration || this.stopped || !this.active || !isCurrent()) return;
      const current = this.session;
      const maxGap = Math.max(20_000, 5 * this.configuration.mediaContainerConfiguration.fragmentLength);
      if (current && isCurrent() && Date.now() - this.lastFragmentAt >= maxGap) {
        await this.enqueue(async () => {
          if (this.session !== current || this.consumers.size ||
            !isCurrent() || Date.now() - this.lastFragmentAt < maxGap) return;
          const hevc = this.options.videoCodec === 'hevc';
          this.diagnostic(hevc ? 'hevc-stalled-on-request' : 'h264-stalled-on-request', { gapMs: Date.now() - this.lastFragmentAt });
          await this.stopSession();
          if (hevc && this.options.recoveryInput) this.refreshSource = true;
          else if (hevc && this.options.inputOverride) this.switchRecordingInput();
          await this.startSession();
        });
      }
      if (!isCurrent()) return;
      const session = this.session;
      if (!session) throw new Error('Camera.UI FMP4 recording session is unavailable');
      const initial = await waitFor(session.initSegment, signal, 35_000, 'Init segment timeout');
      if (!isCurrent()) return;
      if (!initial.length) throw new Error('Camera.UI returned an empty FMP4 initialization segment');
      this.diagnostic('hds-stream-start', { streamId, attemptId, initBytes: initial.length, videoCodec: this.options.videoCodec ?? 'h264',
        audioCodec: this.audioEnabled ? 'aac-lc' : 'none', bufferedFragments: this.prebuffer.length });
      const now = Date.now();
      const buffered = this.prebuffer.filter(f => now - f.at <= this.prebufferDuration());
      const consumer: RecordingConsumer = { queue: [], closed: false };
      attempt.consumer = consumer;
      this.consumers.add(consumer);
      const offsets = new Map<number, bigint>();
      const video = this.options.videoCodec === 'hevc' || this.options.normalizeTiming ? Fmp4Inspector.inspectInit(initial) : undefined;
      const prepare = (data: Buffer) => {
        if (!video) return data;
        const samples = Fmp4Inspector.inspectFragment(data, video);
        if (!samples.keyframeIndices.includes(0)) throw new Error('HDS video fragment must start on a keyframe');
        const duration = samples.durations.reduce((sum, value) => sum + value, 0) / video.timescale * 1000;
        return prependProducerReferenceTime(normalizeFragmentTfdt(data, offsets), (this.receivedAt.get(data) ?? Date.now()) - duration);
      };
      emittedBytes += initial.length;
      yield { data: Buffer.from(initial), isLast: false };
      let prebufferIndex = 0;
      while (isCurrent() && !consumer.closed) {
        const fragment = prebufferIndex < buffered.length
          ? buffered[prebufferIndex++]!.data : await this.nextFragment(consumer, signal);
        if (!fragment || !isCurrent()) return;
        const data = prepare(fragment);
        emittedFragments++;
        emittedBytes += data.length;
        finalized = attempt.endAt !== undefined && (this.receivedAt.get(fragment) ?? 0) >= attempt.endAt;
        yield { data, isLast: finalized };
        if (finalized) return;
      }
    } catch (error) {
      if (!isCurrent()) return;
      throw error;
    } finally {
      this.diagnostic('hds-stream-end', { streamId, attemptId, emittedFragments, emittedBytes, finalized, aborted: signal?.aborted ?? false });
      if (attempt.consumer) this.closeConsumer(attempt.consumer);
      if (this.activeAttempt === attempt) this.activeAttempt = undefined;
    }
  }

  acknowledgeStream(streamId: number, attemptId?: number): void {
    this.diagnostic('hds-stream-acknowledged', { streamId, attemptId: attemptId ?? this.activeAttempt?.attemptId ?? 0 });
    this.releaseAttempt(streamId, attemptId);
  }

  closeRecordingStream(streamId: number, reason?: number, attemptId?: number): void {
    this.diagnostic('hds-stream-closed', { streamId, attemptId: attemptId ?? this.activeAttempt?.attemptId ?? 0, reason: reason ?? 'connection-closed' });
    this.releaseAttempt(streamId, attemptId);
  }

  recordingTransportClosed(details: { [key: string]: string | number | boolean }): void {
    this.diagnostic('hds-transport-closed', details);
  }

  private releaseAttempt(streamId: number, attemptId?: number): void {
    const attempt = this.activeAttempt;
    if (!attempt || attempt.streamId !== streamId || (attemptId !== undefined && attempt.attemptId !== attemptId)) return;
    this.activeAttempt = undefined;
    if (attempt.consumer) this.closeConsumer(attempt.consumer);
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.stopped = true; this.active = false;
    this.closing = this.enqueue(() => this.stopSession());
    this.collectorAbort?.abort();
    for (const consumer of [...this.consumers]) this.closeConsumer(consumer);
    return this.closing;
  }

  private async ensureSession(): Promise<void> {
    await this.restartPromise;
    if (this.session) return;
    if (this.startPromise) return this.startPromise;
    if (this.recoveryTimer) throw new Error('Recording source is recovering; retry scheduled');
    this.startPromise = this.enqueue(() => this.startSession()).finally(() => { this.startPromise = undefined; });
    return this.startPromise;
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.restartPromise.then(task, task);
    this.restartPromise = next.catch(() => undefined);
    return next;
  }

  protected async restartSession(): Promise<void> {
    await this.enqueue(async () => {
      await this.stopSession();
      if (this.active && this.configuration) await this.startSession();
    });
  }

  private async startSession(isResolutionRetry = false): Promise<void> {
    if (this.stopped || !this.active || !this.configuration || this.session) return;
    const configuration = this.configuration;
    if (configuration.videoCodec.type !== 0) throw new Error('Unsupported HAP recording configuration');
    if (configuration.audioCodec.type !== 0) throw new Error('Camera.UI FMP4 AAC route is verified only for AAC-LC recording');
    const codec = this.options.videoCodec ?? 'h264';
    const source = this.options.sourceProvider?.() ?? this.source;
    const canSwitchInput = codec === 'hevc' && !!this.options.inputOverride;
    if (this.refreshSource && source.probeStream && !canSwitchInput && !this.skipRecoveryProbe) {
      // Refresh the host route when possible. The recording producer can
      // still recover when the separate probe fails or remains in flight.
      this.recoveryProbe ??= Promise.resolve().then(() => source.probeStream(
        { video: true, audio: false, microphone: false }, true))
        .finally(() => { this.recoveryProbe = undefined; });
      try {
        await waitFor(this.recoveryProbe, undefined, 8_000, 'Recovery source probe timeout');
      } catch (error) {
        this.report('recovery-source-probe-failed', asError(error));
      }
      if (this.stopped || !this.active || !this.configuration) return;
    }
    this.skipRecoveryProbe = false;
    const inputOverride = this.useManagedRecordingInput ? undefined : this.options.inputOverride;
    const sessionDiagnostic = (stage: string, details: Record<string, string | number | boolean>) => {
      this.diagnostic(stage, details);
      if (stage === 'rtsp-input' || stage === 'ffmpeg-started') {
        const silentFallback = details.silentAudioFallback === true;
        if (silentFallback && !this.silentAudioFallbackActive) {
          this.silentAudioFallbacks++;
        }
        this.silentAudioFallbackActive = silentFallback;
        if (this.silentAudioFallbackActive && this.audioEnabled) {
          this.scheduleSilentAudioRecovery();
        } else if (!this.silentAudioFallbackActive && this.silentAudioRetryTimer) {
          clearTimeout(this.silentAudioRetryTimer);
          this.silentAudioRetryTimer = undefined;
        }
      }
    };
    const session = this.options.sessionFactory?.(this.audioEnabled, inputOverride, sessionDiagnostic) ?? (codec === 'hevc'
      ? new AudioOnlyFmp4Session(source, codec, this.audioEnabled, undefined, this.refreshSource && this.options.recoveryInput ? this.options.recoveryInput : inputOverride, 'aac', sessionDiagnostic, this.options.inputAudioCodec ?? 'auto', this.options.audioSourceProvider?.() ?? this.options.audioSource, this.options.audioFilter)
      : source.createFmp4Session({ video: true, audio: this.audioEnabled, backchannel: false, gop: true }));
    this.session = session;
    const collector = new AbortController(); this.collectorAbort = collector;
    try {
      await waitFor(session.startStream({ boxMode: true,
        fragDuration: configuration.mediaContainerConfiguration.fragmentLength * 1000,
        supportedVideoCodecs: [codec], supportedAudioCodecs: ['aac'] }), collector.signal, 45_000, 'Recording startup timeout');
      const init = await waitFor(session.initSegment, collector.signal, 45_000, 'Init segment timeout');
      if (codec === 'hevc' ? !containsBoxType(init, 'hvc1') && !containsBoxType(init, 'hev1')
        : !containsBoxType(init, 'avc1') && !containsBoxType(init, 'avc3')) throw new Error(`FMP4 recording output has no ${codec} sample entry`);
      if (this.audioEnabled && !containsBoxType(init, 'mp4a')) throw new Error('FMP4 recording output has no AAC sample entry');
      // An attempted real-audio restart can still fall back before init.
      if (this.audioEnabled && !this.silentAudioFallbackActive) this.silentAudioFallbacks = 0;
      this.refreshSource = false;
      this.diagnostic('hds-source-ready', { videoCodec: codec, audioCodec: this.audioEnabled ? 'aac-lc' : 'none', initBytes: init.length });
      this.lastFragmentAt = Date.now();
      this.fragmentWatchdog = setInterval(() => {
        if (this.session !== session || Date.now() - this.lastFragmentAt < 45_000) return;
        if (this.fragmentWatchdog) clearInterval(this.fragmentWatchdog);
        this.fragmentWatchdog = undefined;
        const failure = new Error('Recording producer delivered no fragments for 45 seconds');
        this.report('fragment-timeout', failure);
        for (const consumer of this.consumers) {
          consumer.error = failure; consumer.wake?.(null); consumer.wake = undefined;
        }
        void this.enqueue(async () => {
          if (this.session !== session) return;
          await this.stopSession();
          this.recoverProducer();
        }).catch(error => this.report('recovery-cleanup', asError(error)));
      }, 5_000);
      this.fragmentWatchdog.unref?.();
      void this.collect(session, collector);
    } catch (error) {
      if (this.session === session) this.session = undefined;
      this.collectorAbort = undefined;
      await session.stop().catch(stopError => this.report('failed-start-cleanup', asError(stopError)));
      if (collector.signal.aborted) return;
      if (isTransientVideoStartFailure(asError(error))) this.skipRecoveryProbe = true;
      if (canSwitchInput && inputOverride) {
        this.switchRecordingInput();
        return await this.startSession();
      }
      if (canSwitchInput) this.switchRecordingInput();
      if (!isResolutionRetry && codec === 'h264' && asError(error).message.includes('output dimensions')) {
        this.refreshSource = false;
        if (!this.stopped && this.active && this.configuration) {
          return await this.startSession(true);
        }
      }
      this.scheduleRecovery();
      throw error;
    }
  }

  private switchRecordingInput(): void {
    this.useManagedRecordingInput = !this.useManagedRecordingInput;
    this.diagnostic('recording-input-fallback', { route: this.useManagedRecordingInput ? 'camera-ui' : 'direct' });
  }

  private recoverProducer(): void {
    if (this.options.videoCodec === 'hevc' && this.options.inputOverride && this.active && !this.stopped) {
      this.switchRecordingInput();
    }
    this.scheduleRecovery();
  }

  private scheduleSilentAudioRecovery(delayMs?: number): void {
    if (this.silentAudioRetryTimer || this.stopped || !this.active || !this.audioEnabled || !this.configuration) return;
    const baseDelayMs = this.options.silentAudioRetryMs ?? 120_000;
    const effectiveDelayMs = delayMs ?? (this.options.silentAudioRetryMs !== undefined
      ? baseDelayMs
      : Math.min(1_920_000, baseDelayMs * 2 ** Math.min(Math.max(0, this.silentAudioFallbacks - 1), 4)));
    this.silentAudioRetryTimer = setTimeout(() => {
      this.silentAudioRetryTimer = undefined;
      if (this.stopped || !this.active || !this.audioEnabled || !this.silentAudioFallbackActive || !this.session) return;
      if (this.consumers.size > 0 || this.activeAttempt !== undefined) {
        this.scheduleSilentAudioRecovery(15_000);
        return;
      }
      this.diagnostic('silent-audio-recovery-restart', {});
      this.options.beforeSilentAudioRetry?.();
      void this.restartSession().catch(error => {
        this.report('silent-audio-recovery', asError(error));
        this.scheduleRecovery();
      });
    }, effectiveDelayMs);
    this.silentAudioRetryTimer.unref?.();
  }

  private scheduleRecovery(): void {
    this.refreshSource = true;
    if (this.recoveryTimer || this.stopped || !this.active || !this.configuration) return;
    const delayMs = this.skipRecoveryProbe && this.recoveryAttempts === 0
      ? 250 : Math.min(60_000, 1_000 * 2 ** Math.min(this.recoveryAttempts, 6));
    this.recoveryAttempts++;
    this.diagnostic('session-retry-scheduled', { delayMs });
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = undefined;
      if (this.stopped || !this.active || this.session) return;
      void this.ensureSession().catch(error => {
        this.report('session-restart-failed', asError(error));
        this.scheduleRecovery();
      });
    }, delayMs);
    this.recoveryTimer.unref?.();
  }

  private prebufferDuration(): number {
    return Math.max(0, Math.min(this.configuration?.prebufferLength ?? this.maxPrebufferMs, this.maxPrebufferMs));
  }

  private async collect(session: RecordingFmp4Session, abort: AbortController): Promise<void> {
    try {
      for await (const fragment of session.streamBoxes(abort.signal)) {
        if (abort.signal.aborted || this.session !== session) break;
        const copy = Buffer.from(fragment); const now = Date.now();
        this.lastFragmentAt = now; this.recoveryAttempts = 0;
        this.receivedAt.set(copy, now);
        this.prebuffer.push({ data: copy, at: now });
        // Keyframes can close fragments earlier than the negotiated maximum.
        const prebufferLength = this.prebufferDuration();
        while (this.prebuffer.length && (now - this.prebuffer[0]!.at > prebufferLength ||
          this.prebuffer.reduce((sum, part) => sum + part.data.length, 0) > 64 * 1024 * 1024)) this.prebuffer.shift();
        for (const consumer of this.consumers) this.push(consumer, copy);
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        const failure = asError(error);
        this.skipRecoveryProbe = isTransientVideoStartFailure(failure);
        this.report('fragment-stream', failure);
        for (const consumer of this.consumers) { consumer.error = failure; consumer.wake?.(null); consumer.wake = undefined; }
      }
    } finally {
      if (this.session === session) {
        const failure = new Error('Recording producer ended');
        for (const consumer of this.consumers) {
          consumer.error ??= failure; consumer.wake?.(null); consumer.wake = undefined;
        }
        await this.enqueue(async () => {
          if (this.session !== session) return;
          await this.stopSession();
          this.recoverProducer();
        });
      }
    }
  }

  private push(consumer: RecordingConsumer, fragment: Buffer): void {
    if (consumer.closed) return;
    if (consumer.wake) { const wake = consumer.wake; consumer.wake = undefined; wake(fragment); return; }
    if (consumer.queue.length >= this.maxQueue) { consumer.error = new Error('HDS fragment consumer exceeded bounded queue'); consumer.queue.length = 0; return; }
    consumer.queue.push(fragment);
  }

  private async nextFragment(consumer: RecordingConsumer, signal?: AbortSignal): Promise<Buffer | undefined> {
    if (consumer.error) throw new Error(consumer.error.message, { cause: consumer.error });
    if (consumer.closed || signal?.aborted) return undefined;
    if (consumer.queue.length) return consumer.queue.shift();
    let next: Buffer | null;
    try {
      next = await waitFor(new Promise<Buffer | null>(resolve => { consumer.wake = resolve; }), signal, 30_000, 'Fragment timeout');
    } catch (error) {
      if (signal?.aborted || consumer.closed) return undefined;
      throw error;
    }
    const failure = consumer.error as Error | undefined;
    if (!next && failure) throw new Error(failure.message, { cause: failure });
    return next ?? undefined;
  }

  private closeConsumer(consumer: RecordingConsumer): void {
    this.consumers.delete(consumer); consumer.closed = true; consumer.queue.length = 0;
    const wake = consumer.wake; consumer.wake = undefined; wake?.(null);
  }

  private async stopSession(): Promise<void> {
    if (this.fragmentWatchdog) clearInterval(this.fragmentWatchdog);
    this.fragmentWatchdog = undefined;
    if (this.recoveryTimer) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = undefined;
    if (this.silentAudioRetryTimer) clearTimeout(this.silentAudioRetryTimer);
    this.silentAudioRetryTimer = undefined;
    this.silentAudioFallbackActive = false;
    const session = this.session;
    this.session = undefined;
    this.collectorAbort?.abort(); this.collectorAbort = undefined;
    this.prebuffer.length = 0;
    if (session) await session.stop().catch(error => this.report('stop', asError(error)));
  }
}

function containsBoxType(buffer: Buffer, type: string): boolean {
  const needle = Buffer.from(type, 'ascii');
  for (let i = 4; i <= buffer.length - needle.length; i++) if (buffer.subarray(i, i + needle.length).equals(needle)) return true;
  return false;
}
function isTransientVideoStartFailure(error: Error): boolean {
  return error.name === 'ProducerChangedError' || error.name === 'H264VideoBootstrapError';
}

function asError(error: unknown): Error { return error instanceof Error ? error : new Error(String(error)); }
async function waitFor<T>(promise: Promise<T>, signal: AbortSignal | undefined, timeoutMs: number, label: string): Promise<T> {
  if (signal?.aborted) throw new Error(`${label}: aborted`);
  let timer: ReturnType<typeof setTimeout> | undefined; let onAbort: (() => void) | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(label)), timeoutMs); });
  const aborted = new Promise<never>((_, reject) => { if (signal) { onAbort = () => reject(new Error(`${label}: aborted`)); signal.addEventListener('abort', onAbort, { once: true }); } });
  try { return await Promise.race([promise, timeout, aborted]); }
  finally { if (timer) clearTimeout(timer); if (signal && onAbort) signal.removeEventListener('abort', onAbort); }
}
