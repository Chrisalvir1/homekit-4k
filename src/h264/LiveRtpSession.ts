import { spawn, type ChildProcess } from 'node:child_process';
import { createSocket, type Socket } from 'node:dgram';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import { SrtpContext } from '../hap/SrtpContext.ts';
import { resolveCameraUiFfmpegPath } from '../hksv3/OpusRtpTranscoder.ts';
import { inputArgs, safeError, stopChild, type H264AudioRuntime } from './AudioRuntime.ts';
import { h264VideoEncoderArgs, h264VideoFilter, type H264VideoPlan } from './VideoProcessing.ts';

const OPUS_BACKCHANNEL_FMTP = 'minptime=10;useinbandfec=1';
const TALKBACK_OPUS_PT = 111;
const TALKBACK_OPUS_CLOCK_RATE = 48_000;

function backchannelFmtp(codec: 'OPUS' | 'AAC_ELD', sampleRate: number): string {
  if (codec === 'OPUS') return OPUS_BACKCHANNEL_FMTP;
  const config = sampleRate === 16 ? 'F8F0212C00BC00' : 'F8EC212C00BC00';
  return `profile-level-id=1;mode=AAC-hbr;sizelength=13;indexlength=3;indexdeltalength=3;config=${config}`;
}

/**
 * Transcodes decrypted HomeKit AAC-ELD RTP packets into cleartext Opus RTP packets (48 kHz mono, PT 111).
 * Needed because Camera.UI's node-av `StreamingUtils.createInputSDP` fails to generate SDP for `libfdk_aac`
 * ("AAC with no global headers is currently not supported"), whereas `libopus` succeeds.
 */
export class AacEldToOpusTalkbackTranscoder {
  private child?: ChildProcess;
  private exited?: Promise<void>;
  private sendSocket?: Socket;
  private recvSocket?: Socket;
  private inPort = 0;
  private closed = false;

  constructor(
    private readonly binaryPath: string,
    private readonly payloadType: number,
    private readonly sampleRate: number,
    private readonly onOpusRtp: (packet: Buffer) => void,
    private readonly onError: (error: Error) => void,
  ) {}

  async start(): Promise<void> {
    if (this.closed) return;
    const probeSock = createSocket('udp4');
    await new Promise<void>((resolve, reject) => {
      probeSock.once('error', reject);
      probeSock.bind(0, '127.0.0.1', () => { probeSock.off('error', reject); resolve(); });
    });
    const probeAddr = probeSock.address();
    if (typeof probeAddr === 'string') {
      probeSock.close();
      throw new Error('Could not allocate AAC-ELD talkback input port');
    }
    this.inPort = probeAddr.port;
    await new Promise<void>(resolve => probeSock.close(() => resolve()));

    const sendSocket = createSocket('udp4');
    const recvSocket = createSocket('udp4');
    this.sendSocket = sendSocket;
    this.recvSocket = recvSocket;
    await new Promise<void>((resolve, reject) => {
      recvSocket.once('error', reject);
      recvSocket.bind(0, '127.0.0.1', () => { recvSocket.off('error', reject); resolve(); });
    });
    const recvAddr = recvSocket.address();
    if (typeof recvAddr === 'string') throw new Error('Could not allocate Opus talkback output port');

    recvSocket.on('message', (packet: Buffer) => {
      if (this.closed || packet.length < 12 || (packet[0]! >> 6) !== 2) return;
      if (packet[1]! >= 192 && packet[1]! <= 223) return;
      this.onOpusRtp(Buffer.from(packet));
    });

    const clockRate = this.sampleRate * 1000;
    const sdp = [
      'v=0',
      'o=- 0 0 IN IP4 127.0.0.1',
      's=HomeKit Talkback AAC-ELD',
      'c=IN IP4 127.0.0.1',
      't=0 0',
      `m=audio ${this.inPort} RTP/AVP ${this.payloadType}`,
      `a=rtpmap:${this.payloadType} MPEG4-GENERIC/${clockRate}/1`,
      `a=fmtp:${this.payloadType} ${backchannelFmtp('AAC_ELD', this.sampleRate)}`,
      '',
    ].join('\r\n');

    const args = [
      '-hide_banner', '-loglevel', 'error',
      '-protocol_whitelist', 'pipe,udp,rtp',
      '-fflags', '+nobuffer+discardcorrupt', '-flags', 'low_delay',
      '-c:a', 'libfdk_aac',
      '-f', 'sdp', '-i', 'pipe:0',
      '-vn', '-ac', '1', '-ar', String(TALKBACK_OPUS_CLOCK_RATE),
      '-c:a', 'libopus', '-application', 'lowdelay', '-frame_duration', '20', '-b:a', '24k',
      '-flush_packets', '1', '-max_delay', '0', '-rtpflags', 'skip_rtcp',
      '-payload_type', String(TALKBACK_OPUS_PT),
      '-f', 'rtp', `rtp://127.0.0.1:${recvAddr.port}?rtcpport=${recvAddr.port}&pkt_size=1200`,
    ];

    const child = spawn(this.binaryPath, args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    this.child = child;
    this.exited = new Promise<void>(resolve => {
      child.once('error', err => { if (!this.closed) this.onError(err); resolve(); });
      child.once('close', () => resolve());
    });
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.stdin?.write(sdp);
    child.stdin?.end();
  }

  pushClearRtp(clearRtpPacket: Buffer): void {
    if (this.closed || !this.sendSocket || !this.inPort) return;
    try {
      this.sendSocket.send(clearRtpPacket, this.inPort, '127.0.0.1');
    } catch {
      // Ignore transient local UDP send errors
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await stopChild(this.child, this.exited);
    this.child = undefined;
    for (const sock of [this.sendSocket, this.recvSocket]) {
      try { sock?.close(); } catch { /* ignore */ }
    }
    this.sendSocket = undefined;
    this.recvSocket = undefined;
  }
}

export interface H264LiveProfile { codec: 'OPUS' | 'AAC_ELD'; sampleRate: 8 | 16 | 24; packetTime: number;
  bitrateKbps: number; variableBitrate: boolean; videoSsrc: number; audioSsrc: number; videoPt: number; audioPt: number; mtu: number;
  videoPlan?: H264VideoPlan; videoBitrateKbps?: number; videoFps?: number }
export interface H264LiveSession { start(): Promise<void>; close(): Promise<void>; sendAudioPacket?(packet: Buffer): void }

/** In-memory native Camera.UI RTP streaming session: zero extra processes, zero RTSP socket contention. */
export class CameraUiNativeH264LiveSession implements H264LiveSession {
  private rtpSession?: RtpSession;
  private disposed = false;
  private closing?: Promise<void>;
  private subscriptions: Array<() => void> = [];

  constructor(
    private readonly source: CameraDeviceSource,
    private readonly profile: H264LiveProfile,
    private readonly video: (packet: Buffer) => void,
    private readonly audio: (packet: Buffer) => void,
    private readonly failure: (error: Error) => void,
    private readonly directRtspUrl?: string,
    private readonly audioSrtp?: { key: Buffer; salt: Buffer },
  ) {}

  async start(): Promise<void> {
    if (this.disposed) throw new Error('Camera.UI RTP session already closed');
    try {
      const hasBackchannel = !!this.audioSrtp;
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

      if (this.audioSrtp && typeof session.startBackchannel === 'function') {
        await session.startBackchannel({
          decoderCodec: this.profile.codec === 'OPUS' ? 'libopus' : 'libfdk_aac',
          payloadType: this.profile.audioPt,
          clockRate: this.profile.sampleRate * 1000,
          channels: 1,
          fmtp: backchannelFmtp(this.profile.codec, this.profile.sampleRate),
          srtp: {
            key: this.audioSrtp.key,
            salt: this.audioSrtp.salt,
            suite: 'AES_CM_128_HMAC_SHA1_80',
          },
        }).catch(() => undefined);
      }
    } catch (error) {
      await this.close();
      throw safeError(error);
    }
  }

  sendAudioPacket(packet: Buffer): void {
    try {
      void this.rtpSession?.sendAudioPacket?.(packet);
    } catch {
      // Ignore backchannel errors
    }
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
  return ['-hide_banner', '-loglevel', 'error', ...(!/^rtsps?:/iu.test(input) ? ['-re'] : []), ...inputArgs(input),
    '-map', '0:v:0', '-an', ...videoArgs, '-rtpflags', 'skip_rtcp', '-payload_type', String(profile.videoPt),
    '-ssrc', String(profile.videoSsrc >>> 0), '-f', 'rtp', video,
    '-map', '0:a:0?', '-vn', '-ac', '1', '-ar', String(profile.sampleRate * 1000),
    ...(profile.codec === 'OPUS'
      ? ['-c:a', 'libopus', '-application', 'lowdelay', '-frame_duration', '20', '-vbr', profile.variableBitrate ? 'on' : 'off']
      : ['-c:a', 'libfdk_aac', '-profile:a', 'aac_eld', '-frame_length', '480', '-flags:a', '+global_header']),
    '-b:a', `${profile.bitrateKbps}k`, '-af', 'aresample=first_pts=0', '-flush_packets', '1', '-max_delay', '0',
    '-rtpflags', 'skip_rtcp', '-payload_type', String(profile.audioPt), '-ssrc', String(profile.audioSsrc >>> 0), '-f', 'rtp', audio];
}

/** Standalone talkback session managing the camera speaker backchannel via Camera.UI / go2rtc. */
export class CameraUiTalkbackSession {
  private rtpSession?: RtpSession;
  private srtp?: SrtpContext;
  private aacTranscoder?: { start(): Promise<void>; pushClearRtp(packet: Buffer): void; close(): Promise<void> };
  private closed = false;
  private ready = false;
  private packetsSent = 0;
  private sendErrorReported = false;

  constructor(
    private readonly source: CameraDeviceSource,
    private readonly report: (msg: string, err?: Error) => void,
    private readonly audioSrtp?: { key: Buffer; salt: Buffer },
    private readonly ffmpegBinary?: string,
    private readonly aacTranscoderFactory?: (
      payloadType: number,
      sampleRate: number,
      onOpusRtp: (packet: Buffer) => void,
      onError: (error: Error) => void,
    ) => { start(): Promise<void>; pushClearRtp(packet: Buffer): void; close(): Promise<void> },
  ) {
    if (this.audioSrtp && this.audioSrtp.key.length === 16 && this.audioSrtp.salt.length === 14) {
      this.srtp = new SrtpContext(this.audioSrtp.key, this.audioSrtp.salt);
    }
  }

  async start(payloadType: number, sampleRate: number, codec: 'OPUS' | 'AAC_ELD' = 'AAC_ELD'): Promise<void> {
    if (this.closed || typeof this.source.createRtpSession !== 'function') return;
    try {
      // Camera.UI's RTPStream requires at least one media track (`audio: true`) to keep the RTSP
      // demuxer pipeline alive; opening with `{ video: false, audio: false }` throws
      // `No audio or video streams found in input` and immediately aborts the RTSP connection.
      const urlOrOptions = typeof this.source.generateRTSPUrl === 'function'
        ? this.source.generateRTSPUrl({ video: false, audio: 'pcma', backchannel: true, gop: false })
        : { video: false, audio: true, backchannel: true, gop: false };
      const session = this.source.createRtpSession(urlOrOptions as unknown as string);
      if (!session) return;
      this.rtpSession = session;
      await session.startStream?.({
        audio: {
          codec: 'pcma',
          mtu: 1200,
          payloadType: 8,
          ssrc: 1,
          sampleRate: 8_000,
          channels: 1,
          frameDuration: 20,
        },
      }).catch(() => undefined);
      if (this.closed) {
        await session.stop?.().catch(() => undefined);
        this.rtpSession = undefined;
        return;
      }
      if (typeof session.startBackchannel === 'function') {
        const useAacTranscoder = codec === 'AAC_ELD' && !!this.srtp;
        if (useAacTranscoder) {
          const onOpusRtp = (opusRtp: Buffer) => this.forwardToBackchannel(opusRtp);
          const onError = (err: Error) => this.report('h264-talkback-transcode-failed', err);
          let transcoder: { start(): Promise<void>; pushClearRtp(packet: Buffer): void; close(): Promise<void> };
          if (this.aacTranscoderFactory) {
            transcoder = this.aacTranscoderFactory(payloadType, sampleRate, onOpusRtp, onError);
          } else {
            const binary = this.ffmpegBinary ?? await resolveCameraUiFfmpegPath();
            if (this.closed) {
              await session.stop?.().catch(() => undefined);
              this.rtpSession = undefined;
              return;
            }
            transcoder = new AacEldToOpusTalkbackTranscoder(binary, payloadType, sampleRate, onOpusRtp, onError);
          }
          await transcoder.start();
          this.aacTranscoder = transcoder;
          await session.startBackchannel({
            decoderCodec: 'libopus',
            payloadType: TALKBACK_OPUS_PT,
            clockRate: TALKBACK_OPUS_CLOCK_RATE,
            channels: 1,
            fmtp: OPUS_BACKCHANNEL_FMTP,
          });
        } else {
          const decoderCodec = codec === 'OPUS' ? 'libopus' : 'libfdk_aac';
          await session.startBackchannel({
            decoderCodec,
            payloadType,
            clockRate: sampleRate * 1000,
            channels: 1,
            fmtp: backchannelFmtp(codec, sampleRate),
            srtp: this.audioSrtp ? {
              key: this.audioSrtp.key,
              salt: this.audioSrtp.salt,
              suite: 'AES_CM_128_HMAC_SHA1_80',
            } : undefined,
          });
        }
        if (this.closed) {
          await this.aacTranscoder?.close().catch(() => undefined);
          this.aacTranscoder = undefined;
          await session.stop?.().catch(() => undefined);
          this.rtpSession = undefined;
          return;
        }
        if (session.hasBackchannel === false) {
          this.report(`h264-talkback-no-sendonly-track: codec=${codec}`);
          return;
        }
        this.ready = true;
        this.report(`h264-talkback-backchannel-ready: codec=${codec} decoder=libopus pt=${useAacTranscoder ? TALKBACK_OPUS_PT : payloadType} clock=${useAacTranscoder ? TALKBACK_OPUS_CLOCK_RATE : sampleRate * 1000}`);
      }
    } catch (error) {
      this.report('h264-talkback-start-failed', error instanceof Error ? error : new Error(String(error)));
    }
  }

  private forwardToBackchannel(packet: Buffer): void {
    if (this.closed || !this.rtpSession?.sendAudioPacket) return;
    try {
      const result = this.rtpSession.sendAudioPacket(packet);
      if (result && typeof result.catch === 'function') {
        void result.catch(error => {
          if (!this.sendErrorReported) {
            this.sendErrorReported = true;
            this.report('h264-talkback-send-failed', error instanceof Error ? error : new Error(String(error)));
          }
        });
      }
    } catch (error) {
      if (!this.sendErrorReported) {
        this.sendErrorReported = true;
        this.report('h264-talkback-send-failed', error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  sendAudio(packet: Buffer): void {
    if (this.closed || !this.rtpSession?.sendAudioPacket || !this.ready) return;
    this.packetsSent += 1;
    if (this.packetsSent === 1) {
      this.report(`h264-talkback-first-packet: bytes=${packet.length}`);
    }
    if (this.aacTranscoder && this.srtp) {
      try {
        const clear = this.srtp.unprotect(packet);
        this.aacTranscoder.pushClearRtp(clear);
      } catch (error) {
        if (!this.sendErrorReported) {
          this.sendErrorReported = true;
          this.report('h264-talkback-srtp-failed', error instanceof Error ? error : new Error(String(error)));
        }
      }
      return;
    }
    this.forwardToBackchannel(packet);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    this.srtp?.close();
    this.srtp = undefined;
    const transcoder = this.aacTranscoder;
    this.aacTranscoder = undefined;
    const session = this.rtpSession;
    this.rtpSession = undefined;
    await Promise.allSettled([
      transcoder?.close(),
      session?.stop?.(),
    ]);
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
