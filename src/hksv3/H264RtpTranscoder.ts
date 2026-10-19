import { spawn, type ChildProcess } from 'node:child_process';
import { createSocket, type RemoteInfo, type Socket } from 'node:dgram';

export interface H264RtpTranscoderPort {
  start(outputSsrc?: number): Promise<void>;
  close(): Promise<void>;
}

export type H264RtpTranscoderFactory = (
  onPacket: (packet: Buffer) => void,
  onError: (error: Error) => void,
) => H264RtpTranscoderPort;

/** Hardware-accelerated (VideoToolbox on macOS / libx264 fallback) HEVC -> H.264 RFC 6184 RTP transcoder for HomeKit live streaming. */
export class H264RtpTranscoder implements H264RtpTranscoderPort {
  private socket?: Socket;
  private child?: ChildProcess;
  private closing?: Promise<void>;
  private exited?: Promise<void>;
  private expectedSsrc?: number;

  constructor(
    private readonly binaryPath: string,
    private readonly onPacket: (packet: Buffer) => void,
    private readonly onError: (error: Error) => void = () => undefined,
    private readonly rtspInput: string,
  ) {}

  async start(outputSsrc?: number): Promise<void> {
    if (this.child || this.socket) throw new Error('H264 RTP transcoder has already been started');
    this.expectedSsrc = outputSsrc;
    const socket = createSocket('udp4');
    this.socket = socket;

    await new Promise<void>((resolveBind, reject) => {
      const onListening = () => {
        socket.off('error', reject);
        resolveBind();
      };
      socket.once('error', reject);
      socket.once('listening', onListening);
      socket.bind(0, '127.0.0.1');
    });

    if (this.closing) {
      socket.close();
      this.socket = undefined;
      throw new Error('H264 transcoder was closed during startup');
    }

    socket.on('error', error => this.fail(error));
    const address = socket.address() as { port: number };

    socket.on('message', (packet: Buffer, _remote: RemoteInfo) => {
      try {
        const copy = Buffer.from(packet);
        if (copy.length > 1200) throw new Error('H264 RTP packet exceeds 1200-byte bound');
        if (copy.length < 12) return;
        // Drop RTCP packets (packet types 200..211) from internal socket
        if (copy[1]! >= 200 && copy[1]! <= 211) return;
        if (this.expectedSsrc !== undefined) {
          copy.writeUInt32BE(this.expectedSsrc >>> 0, 8);
        }
        this.onPacket(copy);
      } catch (error) {
        this.fail(error);
      }
    });

    const isDarwin = process.platform === 'darwin';
    const vargs = isDarwin
      ? [
          '-hwaccel', 'videotoolbox',
          '-c:v', 'h264_videotoolbox',
          '-pix_fmt', 'yuv420p',
          '-profile:v', 'main',
          '-level:v', '4.0',
          '-b:v', '2000k',
          '-maxrate', '2500k',
          '-bufsize', '5000k',
          '-g', '25',
          '-r', '25',
          '-vf', 'scale=1920:1080',
          '-bsf:v', 'dump_extra',
        ]
      : [
          '-c:v', 'libx264',
          '-preset', 'ultrafast',
          '-tune', 'zerolatency',
          '-pix_fmt', 'yuv420p',
          '-profile:v', 'main',
          '-level:v', '4.0',
          '-b:v', '2000k',
          '-maxrate', '2500k',
          '-bufsize', '5000k',
          '-g', '25',
          '-r', '25',
          '-vf', 'scale=1920:1080',
          '-bsf:v', 'dump_extra',
        ];

    const args = [
      '-hide_banner', '-loglevel', 'error',
      '-fflags', '+nobuffer+discardcorrupt', '-flags', 'low_delay',
      '-probesize', '262144', '-analyzeduration', '500000',
      '-rtsp_transport', 'tcp', '-i', this.rtspInput,
      '-an',
      ...vargs,
      '-flush_packets', '1',
      '-rtpflags', 'skip_rtcp',
      '-f', 'rtp',
      '-payload_type', '99',
      ...(outputSsrc === undefined ? [] : ['-ssrc', String(outputSsrc >>> 0)]),
      `rtp://127.0.0.1:${address.port}?rtcpport=${address.port}&pkt_size=1188`,
    ];

    const child = spawn(this.binaryPath, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    this.child = child;

    this.exited = new Promise<void>((resolveExit, rejectExit) => {
      child.once('error', rejectExit);
      child.once('exit', (code, signal) => {
        if (this.closing || code === 0 || signal === 'SIGTERM' || signal === 'SIGKILL') {
          resolveExit();
        } else {
          rejectExit(new Error(`H264 video transcoder exited (code=${code}, signal=${signal})`));
        }
      });
    });
    void this.exited.catch(error => { if (!this.closing) this.fail(error); });

    await new Promise<void>((resolveSpawn, rejectSpawn) => {
      child.once('spawn', resolveSpawn);
      child.once('error', rejectSpawn);
    });
  }

  async close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closing = (async () => {
      const child = this.child;
      if (child && !child.killed && child.exitCode === null) {
        const hardStop = setTimeout(() => child.kill('SIGKILL'), 1000);
        hardStop.unref();
        child.kill('SIGTERM');
        try { await this.exited; } catch { /* ignore exit error on close */ }
        clearTimeout(hardStop);
      }
      this.socket?.close();
      this.socket = undefined;
      this.child = undefined;
    })();
    return this.closing;
  }

  private fail(reason: unknown): void {
    try {
      this.onError(reason instanceof Error ? reason : new Error(String(reason)));
    } catch { /* ignore */ }
    void this.close().catch(() => undefined);
  }
}
