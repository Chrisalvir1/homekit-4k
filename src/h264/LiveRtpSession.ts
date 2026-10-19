import { spawn, type ChildProcess } from 'node:child_process';
import { createSocket, type Socket } from 'node:dgram';
import { inputArgs, safeError, stopChild, type H264AudioRuntime } from './AudioRuntime.ts';

export interface H264LiveProfile { codec: 'OPUS' | 'AAC_ELD'; sampleRate: 16 | 24; packetTime: number;
  bitrateKbps: number; variableBitrate: boolean; videoSsrc: number; audioSsrc: number; videoPt: number; audioPt: number; mtu: number;
  transcodeVideo?: boolean; h264VideoToolbox?: boolean; fps?: number; maxBitrateKbps?: number;
  width?: number; height?: number }
export interface H264LiveSession { start(): Promise<void>; close(): Promise<void> }
export function liveArgs(input: string, profile: H264LiveProfile, videoPort: number, audioPort: number): string[] {
  const pktSize = Math.min(profile.mtu - 10, 1188);
  const video = `rtp://127.0.0.1:${videoPort}?rtcpport=${videoPort}&pkt_size=${pktSize}`;
  const audio = `rtp://127.0.0.1:${audioPort}?rtcpport=${audioPort}&pkt_size=${pktSize}`;
  const fps = Math.min(30, Math.max(15, profile.fps ?? 15));
  const gop = fps * 2;
  const bitrate = profile.maxBitrateKbps ? `${Math.min(profile.maxBitrateKbps, 2996)}k` : '2000k';
  const width = profile.width ?? 1920;
  const height = profile.height ?? 1080;
  const videoArgs = profile.transcodeVideo
    ? [
        '-map', '0:v:0', '-an',
        '-vf', `scale=${width}:${height}`,
        ...(profile.h264VideoToolbox
          ? ['-c:v', 'h264_videotoolbox', '-b:v', bitrate, '-profile:v', 'main', '-level', '40', '-realtime', '1', '-g', String(gop), '-r', String(fps)]
          : ['-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-b:v', bitrate, '-profile:v', 'main', '-level', '4.0', '-g', String(gop), '-r', String(fps)]),
        '-rtpflags', 'skip_rtcp', '-payload_type', String(profile.videoPt),
        '-ssrc', String(profile.videoSsrc >>> 0), '-f', 'rtp', video,
      ]
    : [
        '-map', '0:v:0', '-an', '-c:v', 'copy', '-rtpflags', 'skip_rtcp', '-payload_type', String(profile.videoPt),
        '-ssrc', String(profile.videoSsrc >>> 0), '-f', 'rtp', video,
      ];
  return ['-hide_banner', '-loglevel', 'error', ...(!/^rtsps?:/iu.test(input) ? ['-re'] : []), ...inputArgs(input),
    ...videoArgs,
    '-map', '0:a:0?', '-vn', '-ac', '1', '-ar', String(profile.sampleRate * 1000),
    ...(profile.codec === 'OPUS'
      ? ['-c:a', 'libopus', '-application', 'lowdelay', '-frame_duration', '20', '-vbr', profile.variableBitrate ? 'on' : 'off']
      : ['-c:a', 'libfdk_aac', '-profile:a', 'aac_eld', '-frame_length', '480', '-flags:a', '+global_header']),
    '-b:a', `${profile.bitrateKbps}k`, '-af', 'aresample=async=1:first_pts=0', '-flush_packets', '1', '-max_delay', '0',
    '-rtpflags', 'skip_rtcp', '-payload_type', String(profile.audioPt), '-ssrc', String(profile.audioSsrc >>> 0), '-f', 'rtp', audio];
}
/** One demuxer: native H264 packets and normalized audio share the input timeline. */
export class H264LiveRtpSession implements H264LiveSession {
  private child?: ChildProcess; private exited?: Promise<void>; private sockets: Socket[] = [];
  private closing?: Promise<void>; private cancelled = false; private stderr = '';
  constructor(private readonly runtime: H264AudioRuntime, private readonly input: string, private readonly profile: H264LiveProfile,
    private readonly video: (packet: Buffer) => void, private readonly audio: (packet: Buffer) => void,
    private readonly failure: (error: Error) => void) {}
  async start(): Promise<void> {
    try {
      if (this.cancelled) throw new Error('H264 startup cancelled');
      for (const receive of [this.video, this.audio]) {
        const socket = createSocket('udp4'); this.sockets.push(socket);
        socket.on('error', error => this.fail(error));
        socket.on('message', packet => {
          if (this.cancelled || packet.length < 12 || packet[0]! >> 6 !== 2) return;
          if (packet[1]! >= 192 && packet[1]! <= 223) return;
          try { receive(packet); } catch (error) { this.fail(safeError(error)); }
        });
        await new Promise<void>((resolve, reject) => { socket.once('error', reject); socket.bind(0, '127.0.0.1', () => { socket.off('error', reject); resolve(); }); });
        if (this.cancelled) throw new Error('H264 startup cancelled');
      }
      const ports = this.sockets.map(socket => { const address = socket.address(); if (typeof address === 'string') throw new Error('Invalid RTP endpoint'); return address.port; });
      const child = spawn(this.runtime.binary, liveArgs(this.input, this.profile, ports[0]!, ports[1]!), { stdio: ['ignore', 'ignore', 'pipe'] });
      this.child = child;
      child.stderr.on('data', (chunk: Buffer) => { this.stderr = (this.stderr + chunk.toString()).slice(-4096); });
      this.exited = new Promise<void>(resolve => {
        child.once('error', error => { this.fail(error); resolve(); });
        child.once('close', code => { if (!this.cancelled) this.fail(new Error(`H264 live FFmpeg exited ${String(code)}: ${this.stderr}`)); resolve(); });
      });
      await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    } catch (error) { await this.close(); throw safeError(error); }
  }
  private fail(error: Error): void { if (this.cancelled) return; this.failure(safeError(error)); void this.close(); }
  async close(): Promise<void> {
    if (this.closing) return await this.closing;
    this.cancelled = true;
    this.closing = (async () => { await stopChild(this.child, this.exited); for (const socket of this.sockets.splice(0)) { try { socket.close(); } catch { /* Already closed. */ } } })();
    await this.closing;
  }
}
