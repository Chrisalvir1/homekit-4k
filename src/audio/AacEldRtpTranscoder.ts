import { spawn, type ChildProcess } from 'node:child_process';
import { createSocket, type RemoteInfo, type Socket } from 'node:dgram';
import { decodeG711RtpPayload } from '../hksv3/OpusRtpTranscoder.ts';
import { parseAacRtp } from './AacRtpPacket.ts';

/** Audio-only PCMA/PCMU → AAC-ELD RTP at 24 kHz mono and exactly 20 ms per AU. */
export class AacEldRtpTranscoder {
  private socket?: Socket;
  private child?: ChildProcess;
  private closing?: Promise<void>;
  private exited?: Promise<void>;
  private expectedSsrc?: number;
  private stderrBytes = 0;

  constructor(private readonly binaryPath: string, private readonly onPacket: (packet: Buffer) => void,
    private readonly onError: (error: Error) => void = () => undefined) {}

  async start(outputSsrc?: number): Promise<void> {
    if (this.child || this.socket) throw new Error('AAC-ELD RTP transcoder has already been started');
    this.expectedSsrc = outputSsrc;
    const socket = createSocket('udp4'); this.socket = socket;
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => { socket.off('listening', onListening); reject(error); };
      const onListening = () => { socket.off('error', onError); resolve(); };
      socket.once('error', onError); socket.once('listening', onListening); socket.bind(0, '127.0.0.1');
    });
    socket.on('error', error => this.fail(error));
    const local = socket.address(); if (typeof local === 'string') throw new Error('Could not allocate local AAC-ELD RTP receiver');
    socket.on('message', (packet: Buffer, _remote: RemoteInfo) => {
      try {
        if (packet.length < 16 || packet.length > 1200 || packet[0]! >> 6 !== 2) throw new Error('AAC-ELD encoder emitted an invalid RTP packet');
        const csrcCount = packet[0]! & 0x0f, headerLength = 12 + csrcCount * 4;
        if (packet.length < headerLength) throw new Error('AAC-ELD encoder emitted a truncated RTP header');
        const output = Buffer.from(packet);
        const units = parseAacRtp(output.subarray(headerLength));
        if (units.length !== 1) throw new Error('AAC-ELD RTP packet must carry one 20 ms access unit');
        if (this.expectedSsrc !== undefined) output.writeUInt32BE(this.expectedSsrc >>> 0, 8);
        this.onPacket(output);
      } catch (error) { this.fail(error instanceof Error ? error : new Error(String(error))); }
    });

    const args = ['-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', '8000', '-ac', '1', '-i', 'pipe:0',
      '-vn', '-ar', '24000', '-ac', '1', '-c:a', 'libfdk_aac', '-profile:a', 'aac_eld', '-frame_length', '480',
      '-b:a', '32k', '-flags:a', '+global_header', '-flush_packets', '1', '-max_delay', '0', '-rtpflags', 'skip_rtcp',
      '-f', 'rtp', '-payload_type', '96', ...(outputSsrc === undefined ? [] : ['-ssrc', String(outputSsrc >>> 0)]),
      `rtp://127.0.0.1:${local.port}?rtcpport=${local.port}&pkt_size=1200`];
    const child = spawn(this.binaryPath, args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true }); this.child = child;
    child.stderr?.on('data', (chunk: Buffer) => { this.stderrBytes = Math.min(4096, this.stderrBytes + chunk.length); });
    this.exited = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => {
        if (this.closing) resolve();
        else reject(new Error(`Camera.UI FFmpeg AAC-ELD encoder exited (code=${String(code)}, signal=${String(signal)}, stderrBytes=${this.stderrBytes})`));
      });
    });
    void this.exited.catch(error => { if (!this.closing) this.fail(error instanceof Error ? error : new Error(String(error))); });
    await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  }

  pushRtp(payload: Buffer, codec: 'PCMA' | 'PCMU'): void {
    if (!this.child?.stdin || this.child.stdin.destroyed || !this.child.stdin.writable) throw new Error('AAC-ELD RTP encoder is not writable');
    const pcm = decodeG711RtpPayload(payload, codec);
    if (this.child.stdin.writableLength + pcm.length > 64 * 1024) {
      this.onError(new Error('AAC-ELD encoder input queue exceeded its 64 KiB bound; dropped audio packet')); return;
    }
    this.child.stdin.write(pcm);
  }

  async close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closing = (async () => {
      const child = this.child;
      if (child && !child.killed && child.exitCode === null) {
        child.stdin?.end(); const hardStop = setTimeout(() => child.kill('SIGKILL'), 1_500); hardStop.unref();
        try { await this.exited; } catch { child.kill('SIGTERM'); }
        clearTimeout(hardStop);
      }
      this.socket?.close(); this.socket = undefined; this.child = undefined;
    })();
    return this.closing;
  }

  private fail(error: Error): void {
    try { this.onError(error); } catch { /* Reporting must not interrupt resource cleanup. */ }
    void this.close().catch(() => undefined);
  }
}

export interface AacEldRtpTranscoderPort {
  start(outputSsrc?: number): Promise<void>;
  pushRtp(payload: Buffer, codec: 'PCMA' | 'PCMU'): void;
  close(): Promise<void>;
}
