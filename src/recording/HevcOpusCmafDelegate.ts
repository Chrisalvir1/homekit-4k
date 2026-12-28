import type { CameraDeviceSource } from '@camera.ui/sdk';
import type { BufferActivityCommandRequest, BufferUploadCommandRequest, CMAFClipRequest, CMAFRecordingDelegate, CMAFSegment } from '@homebridge/hap-nodejs';
import { Fmp4Inspector } from '../media/Fmp4Inspector.ts';
import { isoBoxes, isoChild, isoChildren } from '../audio/IsoBmff.ts';
import { AudioOnlyFmp4Session, type RecordingFmp4Session } from './AudioOnlyFmp4Session.ts';
import { normalizeFragmentTfdt, prependProducerReferenceTime } from './RecordingTiming.ts';

interface Fragment { data: Buffer; start: number; end: number; receivedAt: number; duration: number; decodeTime?: number; firstNalTypes: number[] }
interface Consumer { ended?: boolean; sessionId: bigint; fragments: Fragment[]; stopMs: number; wake?: () => void; error?: Error }

const MAX_PREBUFFER_AGE_MS = 20_000;
const FRAGMENT_WATCHDOG_TIMEOUT_MS = 35_000;

/** Native HEVC + audio-only Opus encoding for HKSV3 CMAF recording. */
export class HevcOpusCmafDelegate implements CMAFRecordingDelegate {
  private active = false;
  private audio = false;
  private session?: RecordingFmp4Session;
  private starting?: Promise<void>;
  private abort?: AbortController;
  private revision = 0;
  private lifecycle = Promise.resolve();
  private readonly buffered: Fragment[] = [];
  private readonly consumers = new Set<Consumer>();
  private init?: Buffer;
  private failure?: Error;
  private lastFragmentAt = 0;
  private watchdogTimer?: ReturnType<typeof setInterval>;
  private recoveryTimer?: ReturnType<typeof setTimeout>;
  private recoveryAttempts = 0;
  private lastResetWasInitOnly = false;
  constructor(source: CameraDeviceSource, private readonly report: (stage: string, error: Error) => void,
    private readonly factory = (audio: boolean, preferGop = false): RecordingFmp4Session => new AudioOnlyFmp4Session(source, 'hevc', audio, undefined, undefined, 'opus', undefined, 'auto', undefined, undefined, preferGop),
    private readonly reportState: (active: boolean, audioActive: boolean) => void = () => undefined,
    private readonly diagnostic: (stage: string, details: Record<string, string | number | boolean>) => void = () => undefined) {}

  updateRecordingActive(active: boolean, audioActive: boolean): void {
    if (active === this.active && audioActive === this.audio) return;
    this.active = active; this.audio = audioActive;
    this.reportState(active, audioActive);
    const revision = ++this.revision;
    this.lifecycle = this.lifecycle.then(async () => {
      await this.stop();
      if (this.active && revision === this.revision) await this.ensureStarted();
    }).catch(error => this.report('cmaf-recording-start', asError(error)));
  }
  handleBufferActivity(request: BufferActivityCommandRequest): void {
    if (Number(request.activity) !== 2) return;
    this.diagnostic('cmaf-hub-skip', {
      producerReady: Boolean(this.session && this.init && this.buffered.length && !this.failure),
      fragmentAgeMs: this.buffered.length && this.session ? Date.now() - this.lastFragmentAt : -1,
      buffered: this.buffered.length,
    });
  }
  handleUploadStop(request: BufferUploadCommandRequest): void {
    const stopMs = request.stop === undefined ? Date.now() : ntpMilliseconds(request.stop);
    this.diagnostic('clip-stop', { sessionId: String(request.sessionId), hasStop: request.stop !== undefined });
    for (const consumer of this.consumers) {
      if (consumer.sessionId === request.sessionId) {
        consumer.stopMs = Math.min(consumer.stopMs, stopMs);
        consumer.wake?.();
      }
    }
  }
  updatePublishingPoint(publishingPoint: { url: string } | undefined): void {
    this.diagnostic('publishing-point', { configured: Boolean(publishingPoint) });
  }
  updateClientCertificate(installed: boolean): void {
    this.diagnostic('client-certificate', { installed });
  }
  handleUploadResult(cmafSessionId: bigint, error?: number, detail?: string): void {
    if (error !== undefined) {
      this.report('cmaf-upload', new Error(`CMAF upload ${String(cmafSessionId)} failed (error=${String(error)}${detail ? `: ${detail}` : ''})`));
    } else {
      this.diagnostic('clip-uploaded', { sessionId: String(cmafSessionId), detail: detail ?? 'ok' });
    }
  }
  private ensureStarted(): Promise<void> {
    if (!this.active) return Promise.reject(new Error('HKSV3 recording is disabled by Apple Home'));
    if (this.starting) return this.starting;
    if (this.session && this.init && !this.failure) {
      if (this.lastFragmentAt > 0 && Date.now() - this.lastFragmentAt >= FRAGMENT_WATCHDOG_TIMEOUT_MS) {
        this.resetStuckSession('stale-session-on-demand');
      } else {
        return Promise.resolve();
      }
    }
    this.clearRecoveryTimer();
    this.starting = this.start().finally(() => {
      this.starting = undefined;
      // Startup failure or immediate EOF can occur before this promise settles.
      if (!this.session) this.scheduleRecovery();
    });
    return this.starting;
  }
  private async start(): Promise<void> {
    const preferGop = this.lastResetWasInitOnly;
    const session = this.factory(this.audio, preferGop); const abort = new AbortController();
    this.session = session; this.abort = abort; this.failure = undefined;
    try {
      await deadline(session.startStream({ boxMode: true, fragDuration: 2_000_000, supportedVideoCodecs: ['hevc'], supportedAudioCodecs: ['opus'] }), abort.signal);
      const init = await deadline(session.initSegment, abort.signal);
      const video = Fmp4Inspector.inspectInit(init);
      if (video.codec !== 'hevc') throw new Error('HKSV3 CMAF source is not HEVC');
      if (this.audio && !hasOpusTrack(init)) throw new Error('HKSV3 CMAF output has no valid mono Opus audio track');
      // A new init must never describe samples collected by a different producer.
      this.buffered.length = 0;
      this.init = init;
      this.lastFragmentAt = Date.now();
      let awaitingMedia = true;
      this.clearWatchdog();
      this.watchdogTimer = setInterval(() => {
        if (this.session !== session || !this.active || Date.now() - this.lastFragmentAt < (awaitingMedia ? 20_000 : FRAGMENT_WATCHDOG_TIMEOUT_MS)) return;
        const timeoutErr = new Error(awaitingMedia ? 'CMAF init received without media for 20 seconds' : `CMAF recording producer delivered no fragments for ${FRAGMENT_WATCHDOG_TIMEOUT_MS / 1000} seconds`);
        this.report('cmaf-fragment-timeout', timeoutErr);
        for (const consumer of this.consumers) { consumer.error = timeoutErr; consumer.wake?.(); }
        this.resetStuckSession('fragment-watchdog', session, awaitingMedia);
      }, 5_000);
      this.watchdogTimer.unref?.();
      this.diagnostic('media-init', {
        codec: video.codec,
        sampleEntry: video.sampleEntry,
        width: video.width,
        height: video.height,
        timescale: video.timescale,
        opus: this.audio,
      });
      void (async () => {
        let anchorWallMs: number | undefined;
        let anchorDecodeTime: number | undefined;
        let lastEndMs = 0;
        let rejectedCount = 0;
        try {
          for await (const data of session.streamBoxes(abort.signal)) {
            if (abort.signal.aborted || this.session !== session) return;
            let samples;
            try { samples = Fmp4Inspector.inspectFragment(data, video); }
            catch (error) {
              rejectedCount += 1;
              this.diagnostic('fragment-rejected', {
                reason: 'fmp4-parse-error',
                bytes: data.length,
                count: rejectedCount,
                error: asError(error).message.slice(0, 160),
              });
              continue;
            }
            const duration = samples.durations.reduce((sum, value) => sum + value, 0) / video.timescale;
            const firstNalTypes = samples.nalTypes[0] ?? [];
            if (!(duration > 0)) {
              this.diagnostic('fragment-skipped', { reason: 'zero-duration', bytes: data.length, samples: samples.count });
              continue;
            }
            if (!samples.keyframeIndices.includes(0)) {
              this.diagnostic('fragment-skipped', {
                reason: 'no-leading-random-access',
                bytes: data.length,
                samples: samples.count,
                firstNalTypes: firstNalTypes.join(','),
              });
              continue;
            }
            const durationMs = duration * 1000;
            let start: number;
            let end: number;
            if (samples.decodeTime !== undefined && video.timescale > 0) {
              if (anchorWallMs === undefined || anchorDecodeTime === undefined || samples.decodeTime < anchorDecodeTime) {
                end = Date.now();
                start = end - durationMs;
                anchorWallMs = start;
                anchorDecodeTime = samples.decodeTime;
              } else {
                const deltaMs = ((samples.decodeTime - anchorDecodeTime) / video.timescale) * 1000;
                start = anchorWallMs + deltaMs;
                end = start + durationMs;
              }
            } else {
              end = Math.max(Date.now(), lastEndMs + durationMs);
              start = end - durationMs;
            }
            lastEndMs = end;
            const now = Date.now();
            awaitingMedia = false;
            this.lastResetWasInitOnly = false;
            this.lastFragmentAt = now;
            this.recoveryAttempts = 0;
            const fragment: Fragment = { data, start, end, receivedAt: now, duration, decodeTime: samples.decodeTime, firstNalTypes };
            this.buffered.push(fragment);
            while (
              this.buffered.length > 0 && (this.buffered.length > 8 ||
              this.buffered[0]!.end < end - 8_000 ||
              now - this.buffered[0]!.receivedAt > MAX_PREBUFFER_AGE_MS ||
              this.buffered.reduce((sum, item) => sum + item.data.length, 0) > 64 * 1024 * 1024)
            ) this.buffered.shift();
            for (const consumer of this.consumers) {
              if (consumer.ended || consumer.error) continue;
              if (consumer.fragments.length >= 8) consumer.error = new Error('CMAF upload consumer exceeded bounded queue');
              else consumer.fragments.push(fragment);
              consumer.wake?.();
            }
          }
          if (!abort.signal.aborted && this.session === session) {
            this.clearWatchdog();
            this.session = undefined;
            void session.stop().catch(() => undefined);
            for (const consumer of this.consumers) {
              consumer.ended = true;
              consumer.wake?.();
            }
            this.diagnostic('cmaf-producer-ended', { active: this.active });
            if (this.active) this.scheduleRecovery();
          }
        } catch (error) {
          if (abort.signal.aborted) return;
          this.failure = asError(error); this.report('cmaf-fragments', this.failure);
          if (this.session === session) {
            this.clearWatchdog();
            this.session = undefined;
            this.init = undefined;
          }
          void session.stop().catch(() => undefined);
          for (const consumer of this.consumers) { consumer.error = this.failure; consumer.wake?.(); }
          if (this.active) this.scheduleRecovery();
        }
      })();
    } catch (error) {
      this.clearWatchdog();
      if (this.session === session) { this.session = undefined; this.init = undefined; }
      await session.stop().catch(stopError => this.report('cmaf-start-cleanup', asError(stopError)));
      throw error;
    }
  }
  async *streamClip(request: CMAFClipRequest): AsyncGenerator<CMAFSegment> {
    await this.lifecycle; await this.ensureStarted();
    const producer = this.session;
    const init = this.init;
    if (!init) throw new Error('HKSV3 CMAF initialization unavailable');
    const now = Date.now();
    while (this.buffered.length && now - this.buffered[0]!.receivedAt > MAX_PREBUFFER_AGE_MS) {
      this.buffered.shift();
    }
    const start = request.command.start === undefined ? -Infinity : ntpMilliseconds(request.command.start);
    const initialStop = request.command.stop === undefined ? Infinity : ntpMilliseconds(request.command.stop);
    const matching = this.buffered.filter(fragment => fragment.end > start);
    const consumer: Consumer = {
      sessionId: request.command.sessionId,
      ended: !producer,
      fragments: matching.length ? matching : this.buffered.slice(-1),
      stopMs: initialStop,
    };
    const offsets = new Map<number, bigint>();
    this.consumers.add(consumer);
    this.diagnostic('clip-start', {
      sessionId: String(request.cmafSessionId ?? request.command.sessionId),
      command: request.command.command,
      prebuffered: consumer.fragments.length,
    });
    const wake = () => consumer.wake?.(); request.signal.addEventListener('abort', wake, { once: true });
    try {
      while (!consumer.fragments.length) {
        if (consumer.ended) throw new Error('CMAF producer ended before first fragment');
        if (this.failure || consumer.error) throw this.failure ?? consumer.error;
        try {
          await deadline(new Promise<void>(resolve => { consumer.wake = resolve; }), request.signal);
        } catch (error) {
          if (producer && asError(error).message === 'CMAF segment timeout') this.resetStuckSession('clip-initial-segment-timeout', producer);
          throw error;
        }
        consumer.wake = undefined;
      }
      yield { type: 'init', data: init };
      while (this.active && !request.signal.aborted) {
        if (consumer.error || this.failure) throw consumer.error ?? this.failure;
        const fragment = consumer.fragments.shift();
        if (!fragment) {
          if (consumer.ended) throw new Error('CMAF producer ended before clip stop');
          try {
            await deadline(new Promise<void>(resolve => { consumer.wake = resolve; }), request.signal);
          } catch (error) {
            if (producer && asError(error).message === 'CMAF segment timeout') this.resetStuckSession('clip-stream-segment-timeout', producer);
            throw error;
          }
          consumer.wake = undefined;
          continue;
        }
        if (fragment.start >= consumer.stopMs) return;
        const last = fragment.end >= consumer.stopMs;
        const normalized = normalizeFragmentTfdt(fragment.data, offsets);
        const withPrft = prependProducerReferenceTime(normalized, fragment.start);
        this.diagnostic('clip-segment', {
          sessionId: String(request.cmafSessionId ?? request.command.sessionId),
          bytes: withPrft.length,
          durationMs: Math.round(fragment.duration * 1000),
          firstNalTypes: fragment.firstNalTypes.join(','),
          last,
        });
        yield { type: 'media', data: withPrft, duration: fragment.duration, last };
        if (last) return;
      }
    } finally { request.signal.removeEventListener('abort', wake); this.consumers.delete(consumer); }
  }
  private clearWatchdog(): void {
    if (this.watchdogTimer) { clearInterval(this.watchdogTimer); this.watchdogTimer = undefined; }
  }
  private clearRecoveryTimer(): void {
    if (this.recoveryTimer) { clearTimeout(this.recoveryTimer); this.recoveryTimer = undefined; }
  }
  private resetStuckSession(reason: string, targetSession = this.session, initOnly = false): void {
    if (!targetSession || this.session !== targetSession) return;
    this.lastResetWasInitOnly = initOnly;
    this.clearWatchdog();
    this.abort?.abort();
    this.session = undefined;
    this.init = undefined;
    this.buffered.length = 0;
    for (const consumer of this.consumers) {
      consumer.error ??= new Error('CMAF producer reset');
      consumer.wake?.();
    }
    this.diagnostic('cmaf-session-reset', { reason, initOnly });
    void targetSession.stop().catch(() => undefined);
    if (this.active) this.scheduleRecovery();
  }
  private scheduleRecovery(): void {
    if (this.recoveryTimer || !this.active || this.session || this.starting) return;
    // When the camera answered with media-init (alive) but missed its first keyframe/fragment,
    // cap backoff at 15s so prebuffer recovers quickly instead of going blind for a full minute.
    const maxDelayMs = this.lastResetWasInitOnly ? 15_000 : 60_000;
    const delayMs = Math.min(maxDelayMs, 2_000 * 2 ** Math.min(this.recoveryAttempts++, 5));
    this.diagnostic('cmaf-retry-scheduled', { delayMs, initOnly: this.lastResetWasInitOnly });
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = undefined;
      if (!this.active || this.session || this.starting) return;
      void this.ensureStarted().catch(error => this.report('cmaf-recovery', asError(error)));
    }, delayMs);
    this.recoveryTimer.unref?.();
  }
  async close(): Promise<void> { this.active = false; ++this.revision; this.clearRecoveryTimer(); await this.lifecycle; await this.stop(); }
  private async stop(): Promise<void> {
    this.clearRecoveryTimer(); this.clearWatchdog();
    this.abort?.abort(); const session = this.session; this.session = undefined; this.init = undefined; this.failure = undefined; this.lastResetWasInitOnly = false; this.buffered.length = 0;
    for (const consumer of this.consumers) { consumer.error = new Error('CMAF recording stopped'); consumer.wake?.(); }
    if (session) await session.stop();
  }
}

function hasOpusTrack(init: Buffer): boolean {
  const moov = isoBoxes(init).find(box => box.type === 'moov'); if (!moov) return false;
  for (const trak of isoChildren(init, moov, 'trak')) {
    const mdia = isoChild(init, trak, 'mdia'); const hdlr = isoChild(init, mdia, 'hdlr');
    if (init.toString('ascii', hdlr.body + 8, hdlr.body + 12) !== 'soun') continue;
    const stsd = isoChild(init, isoChild(init, isoChild(init, mdia, 'minf'), 'stbl'), 'stsd');
    const entry = isoBoxes(init, stsd.body + 8, stsd.end)[0];
    if (!entry || entry.type !== 'Opus' || entry.end - entry.body < 28) return false;
    const channels = init.readUInt16BE(entry.body + 16);
    const sampleRate = init.readUInt32BE(entry.body + 24) >>> 16;
    const dops = isoBoxes(init, entry.body + 28, entry.end).find(box => box.type === 'dOps');
    return channels === 1 && sampleRate === 48000 && !!dops && dops.end - dops.body >= 11 &&
      init[dops.body] === 0 && init[dops.body + 1] === 1 && init[dops.body + 10] === 0;
  }
  return false;
}
function ntpMilliseconds(value: bigint): number { return Number(value >> 32n) * 1000 + Number(value & 0xffffffffn) * 1000 / 4294967296 - 2208988800000; }
function asError(error: unknown): Error { return error instanceof Error ? error : new Error(String(error)); }
async function deadline<T>(value: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted(); let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try { return await Promise.race([value, new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('CMAF segment timeout')), 25_000);
    abort = () => reject(new Error('CMAF upload aborted')); signal.addEventListener('abort', abort, { once: true });
  })]); } finally { if (timer) clearTimeout(timer); if (abort) signal.removeEventListener('abort', abort); }
}
