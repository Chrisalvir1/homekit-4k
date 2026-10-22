import { spawn, type ChildProcess } from 'node:child_process';
import { createSocket, type Socket } from 'node:dgram';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import { inputArgs, safeError, stopChild, type H264AudioRuntime } from './AudioRuntime.ts';
import { h264VideoEncoderArgs, h264VideoFilter, type H264VideoPlan } from './VideoProcessing.ts';

export interface H264LiveProfile { codec: 'OPUS' | 'AAC_ELD'; sampleRate: 16 | 24; packetTime: number;
  bitrateKbps: number; variableBitrate: boolean; videoSsrc: number; audioSsrc: number; videoPt: number; audioPt: number; mtu: number;
  videoPlan?: H264VideoPlan; videoBitrateKbps?: number; videoFps?: number }
export interface H264LiveSession { start(): Promise<void>; close(): Promise<void>; sendAudioPacket?(packet: Buffer): void }

/** In-memory native Camera.UI RTP streaming session: zero extra processes, zero RTSP socket contention. */
export class CameraUiNativeH264LiveSession implements H264LiveSession {
  private rtpSession?: RtpSession;
  private disposed = false;
  private backchannelReady = false;
  private sendFailureLogged = false;
  private closing?: Promise<void>;
  private subscriptions: Array<() => void> = [];

  constructor(
    private readonly source: CameraDeviceSource,
    private readonly profile: H264LiveProfile,
    private readonly video: (packet: Buffer) => void,
    private readonly audio: (packet: Buffer) => void,
    private readonly failure: (error: Error) => void,
    private readonly directRtspUrl?: string,
    private readonly enableTalkback = false,
    private readonly report: (message: string) => void = () => undefined,
  ) {}

  async start(): Promise<void> {
    if (this.disposed) throw new Error('Camera.UI RTP session already closed');
    try {
      const hasBackchannel = this.enableTalkback;
      const urlOrOptions = this.directRtspUrl ?? (typeof this.source.generateRTSPUrl === 'function'
        ? this.source.generateRTSPUrl({ video: true, audio: true, backchannel: hasBackchannel, gop: true })
        : { video: true, audio: true, backchannel: hasBackchannel, gop: true });
      const session = this.source.createRtpSession(urlOrOptions as unknown as string);
      if (!session || typeof session.startStream !== 'function' || !session.onVideoRtp?.subscribe) {
        throw new Error('Camera.UI source returned an invalid RTP session');
      }
      this.rtpSession = session;

      const videoSub = session.onVideoRtp.subscribe((packet: RtpPacket) => {
        if (this.disposed) return;
        try {
          const buf = typeof packet.serialize === 'function' ? packet.serialize() : Buffer.isBuffer(packet) ? packet : Buffer.from(packet as unknown as Uint8Array);
          this.video(buf);
        } catch (error) {
          this.fail(error instanceof Error ? error : new Error(String(error)));
        }
      });

      const audioSub = session.onAudioRtp.subscribe((packet: RtpPacket) => {
        if (this.disposed) return;
        try {
          const buf = typeof packet.serialize === 'function' ? packet.serialize() : Buffer.isBuffer(packet) ? packet : Buffer.from(packet as unknown as Uint8Array);
          this.audio(buf);
        } catch (error) {
          this.fail(error instanceof Error ? error : new Error(String(error)));
        }
      });

      const errorSub = session.onError.subscribe((error: Error) => {
        this.fail(error instanceof Error ? error : new Error(String(error)));
      });

      const endSub = session.onEnded?.subscribe(() => {
        if (!this.disposed) {
          this.fail(new Error('Camera.UI RTP stream ended'));
        }
      });

      this.subscriptions.push(
        () => videoSub?.unsubscribe?.(),
        () => audioSub?.unsubscribe?.(),
        () => errorSub?.unsubscribe?.(),
        () => endSub?.unsubscribe?.(),
      );

      await session.startStream({
        hardware: 'auto',
        video: {
          codec: 'h264',
          mtu: Math.max(256, this.profile.mtu - 16),
          ssrc: this.profile.videoSsrc,
          payloadType: this.profile.videoPt,
          fps: this.profile.videoFps ?? 30,
          width: this.profile.videoPlan?.outputWidth,
          height: this.profile.videoPlan?.outputHeight,
          bitrate: (this.profile.videoBitrateKbps ?? 2500) * 1000,
        },
        audio: {
          codec: 'opus',
          mtu: 1200,
          sampleRate: this.profile.sampleRate * 1000,
          channels: 1,
          ssrc: this.profile.audioSsrc,
          payloadType: this.profile.audioPt,
          frameDuration: this.profile.packetTime ?? 20,
        },
      });

      if (this.enableTalkback && typeof session.startBackchannel === 'function') {
        try {
          await session.startBackchannel({
            decoderCodec: this.profile.codec === 'OPUS' ? 'libopus' : 'libfdk_aac',
            payloadType: this.profile.audioPt,
            clockRate: this.profile.sampleRate * 1000,
            channels: 1,
            fmtp: this.profile.codec === 'OPUS' ? 'minptime=10;useinbandfec=1' : undefined,
          });
          const backchannelAvailable = session.hasBackchannel;
          this.backchannelReady = backchannelAvailable === true;
          this.report(backchannelAvailable === false
            ? 'h264-talkback-backchannel-unavailable: RTSP source has no sendonly audio track'
            : `h264-talkback-backchannel-ready: pt=${this.profile.audioPt} clock=${this.profile.sampleRate * 1000}`);
        } catch (error) {
          // A camera can still provide its live stream when its RTSP source
          // does not expose a usable talkback track. Preserve the live path,
          // but record the reason instead of silently hiding the failure.
          this.report(`h264-talkback-backchannel-failed: ${safeError(error).message}`);
        }
      }
    } catch (error) {
      await this.close();
      throw safeError(error);
    }
  }

  sendAudioPacket(packet: Buffer): void {
    if (this.disposed || !this.backchannelReady) return;
    // The H.264 delegate authenticates/decrypts the HomeKit SRTP packet once.
    // Camera.UI consumes clear RTP here, so it must not decrypt it again.
    const onError = (error: unknown) => {
      if (this.sendFailureLogged) return;
      this.sendFailureLogged = true;
      this.report(`h264-talkback-forward-failed: ${safeError(error).message}`);
    };
    try {
      void Promise.resolve(this.rtpSession?.sendAudioPacket?.(packet)).catch(onError);
    } catch (error) { onError(error); }
  }

  private fail(error: Error): void {
    if (this.disposed) return;
    this.failure(safeError(error));
    void this.close();
  }

  async close(): Promise<void> {
    if (this.closing) return await this.closing;
    this.disposed = true;
    this.closing = (async () => {
      for (const unsub of this.subscriptions.splice(0)) {
        try { unsub(); } catch { /* Ignore unsubscribe errors */ }
      }
      try {
        await this.rtpSession?.stop();
      } catch {
        // Ignore stop error
      }
      this.rtpSession = undefined;
    })();
    await this.closing;
  }
}

export function liveArgs(input: string, profile: H264LiveProfile, videoPort: number, audioPort: number): string[] {
  const pktSize = Math.min(profile.mtu - 10, 1188);
  const video = `rtp://127.0.0.1:${videoPort}?rtcpport=${videoPort}&pkt_size=${pktSize}`;
  const audio = `rtp://127.0.0.1:${audioPort}?rtcpport=${audioPort}&pkt_size=${pktSize}`;
  const videoPlan = profile.videoPlan;
  const videoArgs = videoPlan?.mode === 'transcode-1080p'
    ? ['-vf', h264VideoFilter(videoPlan.outputWidth, videoPlan.outputHeight), ...h264VideoEncoderArgs(videoPlan.encoder!, profile.videoBitrateKbps ?? 2500, profile.videoFps ?? 30)]
    : ['-c:v', 'copy'];
  const audioFilter = videoPlan?.mode === 'transcode-1080p' ? 'aresample=async=1:first_pts=0' : 'aresample=async=1';
  return ['-hide_banner', '-loglevel', 'error', ...(!/^rtsps?:/iu.test(input) ? ['-re'] : []), ...inputArgs(input),
    '-map', '0:v:0', '-an', ...videoArgs, '-rtpflags', 'skip_rtcp', '-payload_type', String(profile.videoPt),
    '-ssrc', String(profile.videoSsrc >>> 0), '-f', 'rtp', video,
    '-map', '0:a:0?', '-vn', '-ac', '1', '-ar', String(profile.sampleRate * 1000),
    ...(profile.codec === 'OPUS'
      ? ['-c:a', 'libopus', '-application', 'lowdelay', '-frame_duration', '20', '-vbr', profile.variableBitrate ? 'on' : 'off']
      : ['-c:a', 'libfdk_aac', '-profile:a', 'aac_eld', '-frame_length', '480', '-flags:a', '+global_header']),
    '-b:a', `${profile.bitrateKbps}k`, '-af', audioFilter, '-flush_packets', '1', '-max_delay', '0',
    '-rtpflags', 'skip_rtcp', '-payload_type', String(profile.audioPt), '-ssrc', String(profile.audioSsrc >>> 0), '-f', 'rtp', audio];
}

/** Standalone talkback session managing the camera speaker backchannel via Camera.UI / go2rtc. */
export class CameraUiTalkbackSession {
  private rtpSession?: RtpSession;
  private closed = false;

  constructor(
    private readonly source: CameraDeviceSource,
    private readonly report: (msg: string, err?: Error) => void,
  ) {}

  async start(codec: 'OPUS' | 'AAC_ELD', payloadType: number, _sampleRate: number): Promise<void> {
    if (this.closed || typeof this.source.createRtpSession !== 'function') return;
    try {
      const urlOrOptions = typeof this.source.generateRTSPUrl === 'function'
        ? this.source.generateRTSPUrl({ video: false, audio: 'opus', backchannel: true, gop: false })
        : { video: false, audio: 'opus', backchannel: true, gop: false };
      const session = this.source.createRtpSession(urlOrOptions as unknown as string);
      if (!session) return;
      this.rtpSession = session;
      await session.startStream({ video: undefined, audio: undefined });
      if (typeof session.startBackchannel === 'function') {
        await session.startBackchannel({
          decoderCodec: codec === 'OPUS' ? 'libopus' : 'libfdk_aac',
          payloadType,
          clockRate: _sampleRate * 1000,
          channels: 1,
          fmtp: codec === 'OPUS' ? 'minptime=10;useinbandfec=1' : undefined,
        });
        const backchannelAvailable = (session as RtpSession & { hasBackchannel?: boolean }).hasBackchannel;
        this.report(backchannelAvailable === false
          ? 'h264-talkback-backchannel-unavailable: RTSP source has no sendonly audio track'
          : `h264-talkback-backchannel-ready: pt=${payloadType} clock=${_sampleRate * 1000}`);
      }
    } catch (error) {
      this.report('h264-talkback-start-failed', safeError(error));
      await this.close();
    }
  }

  sendAudio(packet: Buffer): void {
    if (this.closed || !this.rtpSession) return;
    try {
      void Promise.resolve(this.rtpSession.sendAudioPacket?.(packet)).catch(error => this.report('h264-talkback-forward-failed', safeError(error)));
    } catch {
      // Ignore send errors
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      await this.rtpSession?.stop();
    } catch {
      // Ignore stop errors
    }
    this.rtpSession = undefined;
  }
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
  sendAudioPacket(_packet: Buffer): void {
    // Talkback is forwarded via CameraUiTalkbackSession
  }
  private fail(error: Error): void { if (this.cancelled) return; this.failure(safeError(error)); void this.close(); }
  async close(): Promise<void> {
    if (this.closing) return await this.closing;
    this.cancelled = true;
    this.closing = (async () => { await stopChild(this.child, this.exited); for (const socket of this.sockets.splice(0)) { try { socket.close(); } catch { /* Already closed. */ } } })();
    await this.closing;
  }
}
