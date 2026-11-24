import { spawn, type ChildProcess } from 'node:child_process';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createSocket, type RemoteInfo, type Socket } from 'node:dgram';
import { fileURLToPath } from 'node:url';

export const G711_PCM_SAMPLE_RATE = 8_000;
export const OPUS_RTP_SAMPLE_RATE = 48_000;
export const OPUS_PACKET_DURATION_MS = 20;
export const G711_SILENCE_FRAME_BYTES = G711_PCM_SAMPLE_RATE * OPUS_PACKET_DURATION_MS / 1_000 * 2;

/** Resolve Camera.UI's bundled FFmpeg without assuming an installation path. */
export async function resolveCameraUiFfmpegPath(options: {
  resourcesPath?: string; executablePath?: string; moduleUrl?: string; explicitPath?: string;
} = {}): Promise<string> {
  const candidates: string[] = [];
  if (options.explicitPath) candidates.push(options.explicitPath);
  const resourcesPath = options.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    candidates.push(join(resourcesPath, 'app', 'node_modules', 'node-av', 'binary', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'));
    candidates.push(join(resourcesPath, 'node_modules', 'node-av', 'binary', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'));
  }
  const executablePath = options.executablePath ?? process.execPath;
  if (process.platform === 'darwin') {
    candidates.push(
      resolve(dirname(executablePath), '../../../../Resources/app/node_modules/node-av/binary/ffmpeg'),
      resolve(dirname(executablePath), '..', 'Resources', 'app', 'node_modules', 'node-av', 'binary', 'ffmpeg'),
    );
    if (!options.executablePath && !options.resourcesPath) {
      candidates.push('/Applications/camera.ui.app/Contents/Resources/app/node_modules/node-av/binary/ffmpeg');
    }
    candidates.push('/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg');
  } else if (process.platform === 'win32') {
    candidates.push('C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe', 'C:\\ffmpeg\\bin\\ffmpeg.exe');
  } else {
    candidates.push('/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg');
  }
  if (options.moduleUrl) {
    const moduleDirectory = dirname(fileURLToPath(options.moduleUrl));
    candidates.push(resolve(moduleDirectory, '../../../node-av/binary', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'));
  }
  for (const candidate of [...new Set(candidates)]) {
    try { await access(candidate, constants.X_OK); return candidate; } catch { /* Try the next host-supported location. */ }
  }
  throw new Error('Camera.UI bundled FFmpeg was not found; audio-only Opus transcoding is unavailable');
}

/** Decode one RFC 3551 G.711 RTP payload into mono signed 16-bit little-endian PCM. */
export function decodeG711RtpPayload(payload: Buffer, codec: 'PCMA' | 'PCMU'): Buffer {
  if (payload.length === 0 || payload.length > 4096) throw new RangeError('G.711 RTP payload length is outside the accepted bound');
  const pcm = Buffer.allocUnsafe(payload.length * 2);
  for (let index = 0; index < payload.length; index++) {
    const byte = payload[index]!;
    let sample: number;
    if (codec === 'PCMA') {
      const value = byte ^ 0x55;
      let magnitude = (value & 0x0f) << 4;
      const segment = (value & 0x70) >> 4;
      if (segment === 0) magnitude += 8;
      else if (segment === 1) magnitude += 0x108;
      else { magnitude += 0x108; magnitude <<= segment - 1; }
      sample = (value & 0x80) !== 0 ? magnitude : -magnitude;
    } else {
      const value = (~byte) & 0xff;
      const magnitude = (((value & 0x0f) << 3) + 0x84) << ((value & 0x70) >> 4);
      sample = (value & 0x80) !== 0 ? 0x84 - magnitude : magnitude - 0x84;
    }
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, sample)), index * 2);
  }
  return pcm;
}

/** Audio-only G.711 → PCM → Opus RTP pipeline. Video never enters this process. */
export class OpusRtpTranscoder {
  private socket?: Socket;
  private child?: ChildProcess;
  private closing?: Promise<void>;
  private stderrBytes = 0;
  private exited?: Promise<void>;
  private expectedSsrc?: number;
  private keepaliveTimer?: ReturnType<typeof setInterval>;
  private lastInputAt = 0;
  constructor(private readonly binaryPath: string,
    private readonly onPacket: (packet: Buffer) => void,
    private readonly onError: (error: Error) => void = () => undefined,
    private readonly rtspInput?: string, private readonly audioFilter?: string) {}

  async start(outputSsrc?: number): Promise<void> {
    if (this.child || this.socket) throw new Error('Opus RTP transcoder has already been started');
    this.expectedSsrc = outputSsrc;
    const socket = createSocket('udp4');
    this.socket = socket;
    await new Promise<void>((resolveBind, reject) => {
      const onError = (error: Error) => { socket.off('listening', onListening); reject(error); };
      const onListening = () => { socket.off('error', onError); resolveBind(); };
      socket.once('error', onError); socket.once('listening', onListening); socket.bind(0, '127.0.0.1');
    });
    // STOP can race the asynchronous UDP bind. Do not spawn FFmpeg after the
    // owning HKSV3 session has already been closed.
    if (this.closing) {
      socket.close();
      if (this.socket === socket) this.socket = undefined;
      throw new Error('Opus transcoder was closed during startup');
    }
    socket.on('error', error => this.fail(error));
    const address = socket.address();
    if (typeof address === 'string') throw new Error('Could not allocate local Opus RTP receiver');
    socket.on('message', (packet: Buffer, _remote: RemoteInfo) => {
      try {
        const copy = Buffer.from(packet);
        if (copy.length > 1200) throw new Error('Opus RTP packet exceeds the 1200-byte bound');
        if (copy.length < 12) return;
        if (copy[1]! >= 200 && copy[1]! <= 211) return;
        if (this.expectedSsrc !== undefined) copy.writeUInt32BE(this.expectedSsrc >>> 0, 8);
        this.onPacket(copy);
      } catch (error) { this.fail(error); }
    });
    const args = ['-hide_banner', '-loglevel', 'error',
      ...(this.rtspInput ? ['-fflags', '+nobuffer+discardcorrupt', '-flags', 'low_delay', '-probesize', '262144',
        '-analyzeduration', '500000', '-rtsp_transport', 'tcp', '-i', this.rtspInput, '-map', '0:a:0']
        : ['-f', 's16le', '-ar', String(G711_PCM_SAMPLE_RATE), '-ac', '1', '-i', 'pipe:0', '-vn']),
      '-af', this.audioFilter ?? (this.rtspInput ? 'highpass=f=150:poles=2,lowpass=f=3500:poles=2,afftdn=nf=-40,volume=2.0,aresample=48000:first_pts=0:async=1' : 'aresample=async=1:first_pts=0'),
      '-ac', '1', '-ar', String(OPUS_RTP_SAMPLE_RATE), '-c:a', 'libopus', '-application', 'voip', '-frame_duration', String(OPUS_PACKET_DURATION_MS),
      '-b:a', '48k', '-vbr', 'off', '-flush_packets', '1', '-rtpflags', 'skip_rtcp', '-f', 'rtp', '-payload_type', '111',
      ...(outputSsrc === undefined ? [] : ['-ssrc', String(outputSsrc >>> 0)]), `rtp://127.0.0.1:${address.port}?rtcpport=${address.port}&pkt_size=1200`];
    const child = spawn(this.binaryPath, args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    this.child = child;
    this.lastInputAt = Date.now();
    child.stderr?.on('data', (chunk: Buffer) => { this.stderrBytes = Math.min(4096, this.stderrBytes + chunk.length); });
    this.exited = new Promise<void>((resolveExit, rejectExit) => {
      child.once('error', error => rejectExit(error));
      child.once('exit', (code, signal) => {
        if (this.closing) resolveExit();
        else rejectExit(new Error(`Camera.UI FFmpeg Opus encoder exited (code=${String(code)}, signal=${String(signal)}, stderrBytes=${this.stderrBytes})`));
      });
    });
    void this.exited.catch(error => { if (!this.closing) this.fail(error); });
    await new Promise<void>((resolveSpawn, rejectSpawn) => {
      child.once('spawn', resolveSpawn);
      child.once('error', rejectSpawn);
    });
    if (!this.rtspInput) {
      const silenceFrame = Buffer.alloc(G711_SILENCE_FRAME_BYTES); // 20 ms: 160 samples × 16-bit mono at 8 kHz
      this.keepaliveTimer = setInterval(() => {
        if (this.closing || !this.child?.stdin || this.child.stdin.destroyed || !this.child.stdin.writable) return;
        if (Date.now() - this.lastInputAt >= 100 && this.child.stdin.writableLength + silenceFrame.length <= 64 * 1024) {
          this.child.stdin.write(silenceFrame);
        }
      }, 20);
      this.keepaliveTimer.unref();
    }
  }

  pushRtp(payload: Buffer, codec: 'PCMA' | 'PCMU'): void {
    if (this.rtspInput) return;
    if (!this.child?.stdin || this.child.stdin.destroyed || !this.child.stdin.writable) throw new Error('Opus RTP encoder is not writable');
    this.lastInputAt = Date.now();
    const pcm = decodeG711RtpPayload(payload, codec);
    if (this.child.stdin.writableLength + pcm.length > 64 * 1024) {
      this.onError(new Error('Opus encoder input queue exceeded its 64 KiB bound; dropped audio packet'));
      return;
    }
    this.child.stdin.write(pcm);
  }

  async close(): Promise<void> {
    if (this.closing) return this.closing;
    if (this.keepaliveTimer) { clearInterval(this.keepaliveTimer); this.keepaliveTimer = undefined; }
    this.closing = (async () => {
      const child = this.child;
      if (child && !child.killed && child.exitCode === null) {
        child.stdin?.end();
        const hardStop = setTimeout(() => child.kill('SIGKILL'), 1500);
        hardStop.unref();
        try { await this.exited; } catch { child.kill('SIGTERM'); }
        clearTimeout(hardStop);
      }
      this.socket?.close(); this.socket = undefined; this.child = undefined;
    })();
    return this.closing;
  }

  private fail(reason: unknown): void {
    try { this.onError(reason instanceof Error ? reason : new Error(String(reason))); } catch { /* Error reporting must not break media cleanup. */ }
    void this.close().catch(() => undefined);
  }
}

export interface OpusRtpTranscoderPort {
  start(outputSsrc?: number): Promise<void>;
  pushRtp(payload: Buffer, codec: 'PCMA' | 'PCMU'): void;
  close(): Promise<void>;
}
export type OpusRtpTranscoderFactory = (onPacket: (packet: Buffer) => void, onError: (error: Error) => void) => OpusRtpTranscoderPort;
