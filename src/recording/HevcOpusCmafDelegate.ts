import type { CameraDeviceSource } from '@camera.ui/sdk';
import type { BufferActivityCommandRequest, CMAFClipRequest, CMAFRecordingDelegate, CMAFSegment } from '@homebridge/hap-nodejs';
import { Fmp4Inspector } from '../media/Fmp4Inspector.ts';
import { AudioRecordingInspector } from '../audio/AudioRecordingInspector.ts';
import { fullBox, isoBoxes, isoChild, isoChildren } from '../audio/IsoBmff.ts';
import { AudioOnlyFmp4Session, type RecordingFmp4Session } from './AudioOnlyFmp4Session.ts';
import { normalizeFragmentTfdt } from './RecordingTiming.ts';

interface Fragment { data: Buffer; start: number; end: number; duration: number }
interface Consumer { fragments: Fragment[]; wake?: () => void; error?: Error }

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
  constructor(source: CameraDeviceSource, private readonly report: (stage: string, error: Error) => void,
    private readonly factory = (audio: boolean): RecordingFmp4Session => new AudioOnlyFmp4Session(source, 'hevc', audio, undefined, undefined, 'opus'),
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
    this.diagnostic('buffer-activity', { activity: Number(request.activity), durationMs: Number(request.duration) });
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
    if (this.session && this.init && !this.failure) return Promise.resolve();
    this.starting = this.start().finally(() => { this.starting = undefined; });
    return this.starting;
  }
  private async start(): Promise<void> {
    const session = this.factory(this.audio); const abort = new AbortController();
    this.session = session; this.abort = abort; this.failure = undefined;
    try {
      await session.startStream({ boxMode: true, fragDuration: 2_000_000, supportedVideoCodecs: ['hevc'], supportedAudioCodecs: ['opus'] });
      const init = await deadline(session.initSegment, abort.signal);
      const video = Fmp4Inspector.inspectInit(init);
      if (video.codec !== 'hevc') throw new Error('HKSV3 CMAF source is not HEVC');
      opusTrack(init); // Validate an audio track when the muxer actually emits one.
      this.init = init;
      void (async () => {
        try {
          for await (const data of session.streamBoxes(abort.signal)) {
            let samples;
            try { samples = Fmp4Inspector.inspectFragment(data, video); }
            catch { continue; }
            const duration = samples.durations.reduce((sum, value) => sum + value, 0) / video.timescale;
            if (!(duration > 0) || !samples.keyframeIndices.includes(0)) continue;
            const end = Date.now(); const fragment = { data, start: end - duration * 1000, end, duration };
            this.buffered.push(fragment);
            while (this.buffered.length > 8 || this.buffered[0]!.end < end - 8_000 || this.buffered.reduce((sum, item) => sum + item.data.length, 0) > 64 * 1024 * 1024) this.buffered.shift();
            for (const consumer of this.consumers) {
              if (consumer.fragments.length >= 8) consumer.error = new Error('CMAF upload consumer exceeded bounded queue');
              else consumer.fragments.push(fragment);
              consumer.wake?.();
            }
          }
        } catch (error) {
          if (abort.signal.aborted) return;
          this.failure = asError(error); this.report('cmaf-fragments', this.failure);
          if (this.session === session) { this.session = undefined; this.init = undefined; }
          for (const consumer of this.consumers) { consumer.error = this.failure; consumer.wake?.(); }
        }
      })();
    } catch (error) { await session.stop(); if (this.session === session) { this.session = undefined; this.init = undefined; } throw error; }
  }
  async *streamClip(request: CMAFClipRequest): AsyncGenerator<CMAFSegment> {
    await this.lifecycle; await this.ensureStarted();
    if (!this.init) throw new Error('HKSV3 CMAF initialization unavailable');
    const start = request.command.start === undefined ? -Infinity : ntpMilliseconds(request.command.start);
    const stop = request.command.stop === undefined ? Infinity : ntpMilliseconds(request.command.stop);
    const matching = this.buffered.filter(fragment => fragment.end > start);
    const consumer: Consumer = { fragments: matching.length ? matching : this.buffered.slice(-1) };
    const offsets = new Map<number, bigint>();
    this.consumers.add(consumer);
    this.diagnostic('clip-start', { sessionId: String(request.cmafSessionId), command: request.command.command, prebuffered: consumer.fragments.length });
    const wake = () => consumer.wake?.(); request.signal.addEventListener('abort', wake, { once: true });
    try {
      const video = Fmp4Inspector.inspectInit(this.init);
      while (!consumer.fragments.length) {
        if (this.failure || consumer.error) throw this.failure ?? consumer.error;
        await deadline(new Promise<void>(resolve => { consumer.wake = resolve; }), request.signal); consumer.wake = undefined;
      }
      const bitrate = Math.round(consumer.fragments.reduce((sum, fragment) => sum + fragment.data.length * 8, 0) /
        consumer.fragments.reduce((sum, fragment) => sum + fragment.duration, 0));
      const track = opusTrack(this.init);
      const includeAudio = track && consumer.fragments.some(fragment => {
        try { return AudioRecordingInspector.inspectFragment(fragment.data, track).count > 0; }
        catch { return false; }
      });
      const clipInit = Buffer.from(this.init);
      if (track && !includeAudio) {
        // Retire the boxes in place so all container lengths and sample offsets remain valid.
        clipInit.write('free', track.trak.start + 4);
        if (track.trex) clipInit.write('free', track.trex.start + 4);
      }
      yield { type: 'init', data: clipInit, startedAt: new Date(Math.max(Number.isFinite(start) ? start : 0, consumer.fragments[0]?.start ?? Date.now())),
        media: { codecs: `${hevcCodec(this.init)}${includeAudio ? ',opus' : ''}`, width: video.width, height: video.height, bitrate } };
      while (this.active && !request.signal.aborted) {
        if (consumer.error || this.failure) throw consumer.error ?? this.failure;
        const fragment = consumer.fragments.shift();
        if (!fragment) { await deadline(new Promise<void>(resolve => { consumer.wake = resolve; }), request.signal); consumer.wake = undefined; continue; }
        if (fragment.start >= stop) return;
        const last = fragment.end >= stop;
        this.diagnostic('clip-segment', { sessionId: String(request.cmafSessionId), bytes: fragment.data.length, durationMs: Math.round(fragment.duration * 1000), last });
        const data = normalizeFragmentTfdt(fragment.data, offsets);
        if (track && !includeAudio) {
          for (const moof of isoBoxes(data).filter(box => box.type === 'moof')) {
            for (const traf of isoChildren(data, moof, 'traf')) {
              const tfhd = isoChild(data, traf, 'tfhd');
              if (data.readUInt32BE(tfhd.body + 4) === track.trackId) data.write('free', traf.start + 4);
            }
          }
        }
        yield { type: 'media', data, duration: fragment.duration, last };
        if (last) return;
      }
    } finally { request.signal.removeEventListener('abort', wake); this.consumers.delete(consumer); }
  }
  async close(): Promise<void> { this.active = false; ++this.revision; await this.lifecycle; await this.stop(); }
  private async stop(): Promise<void> {
    this.abort?.abort(); const session = this.session; this.session = undefined; this.init = undefined; this.failure = undefined; this.buffered.length = 0;
    for (const consumer of this.consumers) { consumer.error = new Error('CMAF recording stopped'); consumer.wake?.(); }
    if (session) await session.stop();
  }
}

function opusTrack(init: Buffer) {
  const moov = isoBoxes(init).find(box => box.type === 'moov'); if (!moov) return;
  for (const trak of isoChildren(init, moov, 'trak')) {
    const mdia = isoChild(init, trak, 'mdia'); const hdlr = isoChild(init, mdia, 'hdlr');
    if (init.toString('ascii', hdlr.body + 8, hdlr.body + 12) !== 'soun') continue;
    const stsd = isoChild(init, isoChild(init, isoChild(init, mdia, 'minf'), 'stbl'), 'stsd');
    const entry = isoBoxes(init, stsd.body + 8, stsd.end)[0];
    if (!entry || entry.type !== 'Opus' || entry.end - entry.body < 28) throw new Error('Invalid Opus track');
    const channels = init.readUInt16BE(entry.body + 16);
    const sampleRate = init.readUInt32BE(entry.body + 24) >>> 16;
    const dops = isoBoxes(init, entry.body + 28, entry.end).find(box => box.type === 'dOps');
    const valid = channels === 1 && sampleRate === 48000 && !!dops && dops.end - dops.body >= 11 &&
      init[dops.body] === 0 && init[dops.body + 1] === 1 && init[dops.body + 10] === 0;
    if (!valid) throw new Error('Invalid mono Opus configuration');
    const tkhd = fullBox(init, isoChild(init, trak, 'tkhd'));
    const trackId = init.readUInt32BE(tkhd.cursor + (tkhd.version === 1 ? 16 : 8));
    const trex = isoChildren(init, isoChild(init, moov, 'mvex'), 'trex').find(box => init.readUInt32BE(box.body + 4) === trackId);
    return { trackId, trak, trex, timescale: sampleRate, defaultSize: trex ? init.readUInt32BE(trex.body + 16) : 0,
      defaultDuration: trex ? init.readUInt32BE(trex.body + 12) : 0 };
  }
}
function hevcCodec(init: Buffer): string {
  const moov = isoBoxes(init).find(box => box.type === 'moov')!;
  for (const trak of isoChildren(init, moov, 'trak')) {
    const mdia = isoChild(init, trak, 'mdia'); const hdlr = isoChild(init, mdia, 'hdlr');
    if (init.toString('ascii', hdlr.body + 8, hdlr.body + 12) !== 'vide') continue;
    const stsd = isoChild(init, isoChild(init, isoChild(init, mdia, 'minf'), 'stbl'), 'stsd');
    const entry = isoBoxes(init, fullBox(init, stsd).cursor + 4, stsd.end)[0]!;
    const hvcc = isoBoxes(init, entry.body + 78, entry.end).find(box => box.type === 'hvcC');
    if (!hvcc || hvcc.end - hvcc.body < 13) throw new Error('Missing HEVC codec configuration');
    const data = init.subarray(hvcc.body, hvcc.end); const profile = data[1]!;
    let compatibility = data.readUInt32BE(2); let reversed = 0;
    for (let i = 0; i < 32; i++) { reversed = (reversed * 2 + (compatibility & 1)) >>> 0; compatibility >>>= 1; }
    const constraints = [...data.subarray(6, 12)]; while (constraints.length && constraints.at(-1) === 0) constraints.pop();
    return `${entry.type}.${['', 'A', 'B', 'C'][profile >> 6]}${profile & 31}.${reversed.toString(16).toUpperCase()}.${profile & 32 ? 'H' : 'L'}${data[12]}${constraints.map(value => `.${value.toString(16).toUpperCase()}`).join('')}`;
  }
  throw new Error('Missing HEVC track');
}
function ntpMilliseconds(value: bigint): number { return Number(value >> 32n) * 1000 + Number(value & 0xffffffffn) * 1000 / 4294967296 - 2208988800000; }
function asError(error: unknown): Error { return error instanceof Error ? error : new Error(String(error)); }
async function deadline<T>(value: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted(); let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try { return await Promise.race([value, new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('CMAF segment timeout')), 15_000);
    abort = () => reject(new Error('CMAF upload aborted')); signal.addEventListener('abort', abort, { once: true });
  })]); } finally { if (timer) clearTimeout(timer); if (abort) signal.removeEventListener('abort', abort); }
}
