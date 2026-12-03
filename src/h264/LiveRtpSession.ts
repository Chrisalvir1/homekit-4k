import type { VimtagTalkUrlProvider } from '../vimtag/VimtagSpeaker.ts';
import { NooieTalkbackClient } from '../nooie/NooieSpeaker.ts';
import { supportsDedicatedTalkback } from '../audio/DedicatedTalkback.ts';
import { spawn, type ChildProcess } from 'node:child_process';
import { createSocket, type Socket } from 'node:dgram';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import { Go2RtcBackchannelClient, type BackchannelWireCodec } from '../audio/Go2RtcBackchannelClient.ts';
import { splitAdtsFrames, VimtagRtdpTalkbackClient } from '../vimtag/VimtagRtdpClient.ts';
import { VimtagRtspTalkbackClient } from '../vimtag/VimtagTalkback.ts';
import { decodeG711 } from '../audio/G711.ts';
import { SrtpContext } from '../hap/SrtpContext.ts';
import { resolveCameraUiFfmpegPath } from '../hksv3/OpusRtpTranscoder.ts';
import { inputArgs, safeError, stopChild, type H264AudioRuntime } from './AudioRuntime.ts';
import { h264VideoEncoderArgs, h264VideoFilter, type H264VideoPlan } from './VideoProcessing.ts';

const OPUS_BACKCHANNEL_FMTP = 'minptime=10;useinbandfec=1';
const TALKBACK_OPUS_PT = 111;
const TALKBACK_OPUS_CLOCK_RATE = 48_000;

function backchannelFmtp(codec: 'OPUS' | 'AAC_ELD', sampleRate: number): string {
  if (codec === 'OPUS') return OPUS_BACKCHANNEL_FMTP;
  // HomeKit uses 480-sample AAC-ELD frames (frameLengthFlag=1) without SBR.
  const config = sampleRate === 8 ? 'F8F63000' : sampleRate === 16 ? 'F8F03000' : 'F8EC3000';
  return `profile-level-id=1;mode=AAC-hbr;sizelength=13;indexlength=3;indexdeltalength=3;config=${config}`;
}

export interface TalkbackTranscoderOptions {
  inputCodec?: 'AAC_ELD' | 'OPUS';
  targetCodec?: BackchannelWireCodec;
  targetPayloadType?: number;
  targetClockRate?: number;
  outputFormat?: 'rtp' | 'adts';
}

function rtpPayload(packet: Buffer): Buffer | undefined {
  if (packet.length < 12 || (packet[0]! >> 6) !== 2) return undefined;
  let start = 12 + (packet[0]! & 0x0f) * 4;
  if (start > packet.length) return undefined;
  if (packet[0]! & 0x10) {
    if (start + 4 > packet.length) return undefined;
    start += 4 + packet.readUInt16BE(start + 2) * 4;
  }
  let end = packet.length;
  if (packet[0]! & 0x20) {
    const padding = packet[end - 1]!;
    if (padding === 0 || padding > end - start) return undefined;
    end -= padding;
  }
  return start < end ? packet.subarray(start, end) : undefined;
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
    private readonly options: TalkbackTranscoderOptions = {},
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

    const inputCodec = this.options.inputCodec ?? 'AAC_ELD';
    const targetCodec = this.options.targetCodec ?? 'opus';
    const outputFormat = this.options.outputFormat ?? 'rtp';
    const targetPt = this.options.targetPayloadType ?? (targetCodec === 'pcma' ? 8 : targetCodec === 'pcmu' ? 0 : targetCodec === 'aac' ? 97 : TALKBACK_OPUS_PT);
    const inputClockRate = inputCodec === 'OPUS' ? TALKBACK_OPUS_CLOCK_RATE : this.sampleRate * 1000;
    const inputDecoder = inputCodec === 'OPUS' ? 'libopus' : 'libfdk_aac';
    const sdp = inputCodec === 'OPUS'
      ? [
          'v=0',
          'o=- 0 0 IN IP4 127.0.0.1',
          's=HomeKit Talkback Opus',
          'c=IN IP4 127.0.0.1',
          't=0 0',
          `m=audio ${this.inPort} RTP/AVP ${this.payloadType}`,
          `a=rtpmap:${this.payloadType} opus/48000/1`,
          '',
        ].join('\r\n')
      : [
          'v=0',
          'o=- 0 0 IN IP4 127.0.0.1',
          's=HomeKit Talkback AAC-ELD',
          'c=IN IP4 127.0.0.1',
          't=0 0',
          `m=audio ${this.inPort} RTP/AVP ${this.payloadType}`,
          `a=rtpmap:${this.payloadType} MPEG4-GENERIC/${inputClockRate}/1`,
          `a=fmtp:${this.payloadType} ${backchannelFmtp('AAC_ELD', this.sampleRate)}`,
          '',
        ].join('\r\n');

    const g711Clock = String(this.options.targetClockRate ?? 8_000);
    const aacClock = String(this.options.targetClockRate ?? 16_000);
    const encoderArgs = targetCodec === 'pcma'
      ? ['-vn', '-ac', '1', '-ar', g711Clock, '-c:a', 'pcm_alaw']
      : targetCodec === 'pcmu'
        ? ['-vn', '-ac', '1', '-ar', g711Clock, '-c:a', 'pcm_mulaw']
        : targetCodec === 'aac'
          ? ['-vn', '-ac', '1', '-ar', aacClock, '-c:a', 'aac', ...(outputFormat === 'adts' ? ['-profile:a', 'aac_low'] : []), '-b:a', outputFormat === 'adts' ? '32k' : '64k']
          : ['-vn', '-ac', '1', '-ar', String(TALKBACK_OPUS_CLOCK_RATE), '-c:a', 'libopus', '-application', 'lowdelay', '-frame_duration', '20', '-b:a', '24k'];

    const outputArgs = outputFormat === 'adts'
      ? ['-flush_packets', '1', '-max_delay', '0', '-f', 'adts', 'pipe:1']
      : ['-flush_packets', '1', '-max_delay', '0', '-rtpflags', 'skip_rtcp', '-payload_type', String(targetPt),
        '-f', 'rtp', `rtp://127.0.0.1:${recvAddr.port}?rtcpport=${recvAddr.port}&pkt_size=1200`];

    const args = [
      '-hide_banner', '-loglevel', 'error',
      '-probesize', '32', '-analyzeduration', '0', '-max_delay', '0',
      '-protocol_whitelist', 'pipe,udp,rtp',
      '-fflags', '+nobuffer+discardcorrupt', '-flags', 'low_delay',
      '-c:a', inputDecoder,
      '-f', 'sdp', '-i', 'pipe:0',
      ...encoderArgs,
      ...outputArgs,
    ];

    const child = spawn(this.binaryPath, args, { stdio: ['pipe', outputFormat === 'adts' ? 'pipe' : 'ignore', 'pipe'], windowsHide: true });
    this.child = child;
    if (outputFormat === 'adts' && child.stdout) {
      let adtsBuf: Buffer = Buffer.alloc(0);
      child.stdout.on('data', (chunk: Buffer) => {
        if (this.closed) return;
        adtsBuf = Buffer.concat([adtsBuf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
        const { frames, remainder } = splitAdtsFrames(adtsBuf);
        adtsBuf = remainder;
        for (const frame of frames) {
          this.onOpusRtp(frame);
        }
      });
    }
    let lastStderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      lastStderr = (lastStderr + chunk.toString('utf8')).slice(-512);
    });
    this.exited = new Promise<void>(resolve => {
      child.once('error', err => { if (!this.closed) this.onError(err); resolve(); });
      child.once('close', code => {
        if (!this.closed && code !== 0 && code !== null) {
          const errMsg = lastStderr.trim() || `FFmpeg talkback transcoder exited with code ${code}`;
          this.onError(new Error(errMsg.slice(0, 240)));
        }
        resolve();
      });
    });
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.stdin?.write(sdp);
    child.stdin?.end();
    // Give FFmpeg ~150 ms after receiving the SDP to bind its local UDP RTP input socket before releasing callers.
    if (!this.closed) {
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 150);
        timer.unref?.();
      });
    }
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

export interface H264LiveProfile { videoOnly?: boolean; codec: 'OPUS' | 'AAC_ELD'; sampleRate: 8 | 16 | 24; packetTime: number;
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

export function liveArgs(input: string, profile: H264LiveProfile, videoPort: number, audioPort?: number): string[] {
  const pktSize = Math.min(profile.mtu - 10, 1188);
  const video = `rtp://127.0.0.1:${videoPort}?rtcpport=${videoPort}&pkt_size=${pktSize}`;
  const audio = `rtp://127.0.0.1:${audioPort}?rtcpport=${audioPort}&pkt_size=${pktSize}`;
  const videoPlan = profile.videoPlan;
  const videoArgs = videoPlan?.mode === 'transcode-1080p'
    ? ['-vf', h264VideoFilter(videoPlan.outputWidth, videoPlan.outputHeight), ...h264VideoEncoderArgs(videoPlan.encoder!, profile.videoBitrateKbps ?? 2500, profile.videoFps ?? 30)]
    : ['-c:v', 'copy'];
  const videoOutput = ['-hide_banner', '-loglevel', 'error', ...(!/^rtsps?:/iu.test(input) ? ['-re'] : []), ...inputArgs(input),
    '-map', '0:v:0', '-an', ...videoArgs, '-rtpflags', 'skip_rtcp', '-payload_type', String(profile.videoPt),
    '-ssrc', String(profile.videoSsrc >>> 0), '-f', 'rtp', video];
  if (profile.videoOnly) return videoOutput;
  if (audioPort === undefined) throw new Error('Missing H264 audio RTP endpoint');
  return [...videoOutput, '-map', '0:a:0?', '-vn', '-ac', '1', '-ar', String(profile.sampleRate * 1000),
    ...(profile.codec === 'OPUS'
      ? ['-c:a', 'libopus', '-application', 'lowdelay', '-frame_duration', '20', '-vbr', profile.variableBitrate ? 'on' : 'off']
      : ['-c:a', 'libfdk_aac', '-profile:a', 'aac_eld', '-frame_length', '480', '-flags:a', '+global_header']),
    '-b:a', `${profile.bitrateKbps}k`, '-af', 'aresample=first_pts=0', '-flush_packets', '1', '-max_delay', '0',
    '-rtpflags', 'skip_rtcp', '-payload_type', String(profile.audioPt), '-ssrc', String(profile.audioSsrc >>> 0), '-f', 'rtp', audio];
}

/** Standalone talkback session managing the camera speaker backchannel via Camera.UI / go2rtc. */
export class CameraUiTalkbackSession {
  private rtspClient?: { sendRtpPacket(packet: Buffer): boolean; sendAdtsFrame?(frame: Buffer): boolean; stop(): Promise<void> };
  private rtpSession?: RtpSession;
  private ownsRtpSession = false;
  private releaseSpeaker?: () => void;
  private srtp?: SrtpContext;
  private aacTranscoder?: { start(): Promise<void>; pushClearRtp(packet: Buffer): void; close(): Promise<void> };
  private closed = false;
  private ready = false;
  private packetsSent = 0;
  private clearInputPackets = 0;
  private transcodedPackets = 0;
  private rtspOutputPackets = 0;
  private rtspOutputBytes = 0;
  private backchannelCodec?: BackchannelWireCodec;
  private pcmaSampleCount = 0;
  private pcmaSumSquares = 0;
  private pcmaPeak = 0;
  private pcmaActivePackets = 0;
  private sendErrorReported = false;
  private pendingLazyVimtag?: { payloadType: number; sampleRate: number; codec: 'OPUS' | 'AAC_ELD' };
  private lazyStarting?: Promise<boolean>;
  private lazyQueue: Buffer[] = [];
  private lazyIdleTimer?: ReturnType<typeof setTimeout>;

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
      options?: TalkbackTranscoderOptions,
    ) => { start(): Promise<void>; pushClearRtp(packet: Buffer): void; close(): Promise<void> },
    private readonly sessionOptions?: {
      fallbackSession?: RtpSession;
      dedicatedRtspUrl?: string;
      vimtagTalkUrlProvider?: VimtagTalkUrlProvider;
      acquireSpeakerForTalk?: NonNullable<VimtagTalkUrlProvider['acquire']>;
      lazyVimtagTalkback?: boolean;
      allowClearRtp?: boolean;
    },
  ) {
    if (this.audioSrtp && this.audioSrtp.key.length === 16 && this.audioSrtp.salt.length === 14) {
      this.srtp = new SrtpContext(this.audioSrtp.key, this.audioSrtp.salt);
    }
  }

  private async startTranscoder(
    payloadType: number,
    sampleRate: number,
    inputCodec: 'OPUS' | 'AAC_ELD',
    targetCodec: BackchannelWireCodec,
    targetPayloadType: number,
    onOutputRtp: (packet: Buffer) => void,
    targetClockRate?: number,
    outputFormat?: 'rtp' | 'adts',
  ): Promise<void> {
    const onError = (err: Error) => this.report('h264-talkback-transcode-failed', err);
    const transcoderOptions: TalkbackTranscoderOptions = { inputCodec, targetCodec, targetPayloadType, targetClockRate, outputFormat };
    let transcoder: { start(): Promise<void>; pushClearRtp(packet: Buffer): void; close(): Promise<void> };
    if (this.aacTranscoderFactory) {
      transcoder = this.aacTranscoderFactory(payloadType, sampleRate, onOutputRtp, onError, transcoderOptions);
    } else {
      const binary = this.ffmpegBinary ?? await resolveCameraUiFfmpegPath();
      if (this.closed) return;
      transcoder = new AacEldToOpusTalkbackTranscoder(binary, payloadType, sampleRate, onOutputRtp, onError, transcoderOptions);
    }
    try {
      await transcoder.start();
    } catch (error) {
      await transcoder.close().catch(() => undefined);
      throw error;
    }
    if (this.closed) {
      await transcoder.close().catch(() => undefined);
      return;
    }
    this.aacTranscoder = transcoder;
  }

  async start(payloadType: number, sampleRate: number, codec: 'OPUS' | 'AAC_ELD' = 'AAC_ELD'): Promise<void> {
    if (this.closed) return;
    try {
      const speakerLease = this.sessionOptions?.acquireSpeakerForTalk?.();
      if (speakerLease) {
        this.releaseSpeaker = speakerLease.release;
        await speakerLease.ready;
        if (this.closed) return;
      }
      const vimtagTalkUrlProvider = this.sessionOptions?.vimtagTalkUrlProvider;
      if (vimtagTalkUrlProvider) {
        if (this.sessionOptions?.lazyVimtagTalkback) {
          this.pendingLazyVimtag = { payloadType, sampleRate, codec };
          this.ready = true;
          return;
        }
        const ok = await this.openVimtagTalkback(vimtagTalkUrlProvider, payloadType, sampleRate, codec);
        if (ok || this.closed) return;
      }

      // Prefer direct RTSP-over-TCP interleaved backchannel to go2rtc so packets bypass
      // @camera.ui/server RtpSession Muxer PT mismatches and deliver verbatim payload types.
      const dedicatedRtspUrl = this.sessionOptions?.dedicatedRtspUrl;
      const rtspUrl = dedicatedRtspUrl ?? (typeof this.source.generateRTSPUrl === 'function'
        ? this.source.generateRTSPUrl({ video: false, audio: false, backchannel: true, gop: false })
        : undefined);
      if (typeof rtspUrl === 'string' && rtspUrl.startsWith('rtsp://')) {
        const client = new Go2RtcBackchannelClient(rtspUrl, {
          onDiagnostic: (_stage, msg) => this.report(msg),
          ...(dedicatedRtspUrl ? { acceptTrack: supportsDedicatedTalkback } : {}),
        });
        if (dedicatedRtspUrl) this.rtspClient = client;
        try {
          const track = await client.start();
          if (this.closed) {
            await client.stop().catch(() => undefined);
            return;
          }
          if (!track) {
            if (dedicatedRtspUrl) {
              this.report(`h264-talkback-no-sendonly-track: codec=${codec}`);
              return;
            }
            // Direct RTSP backchannel track is not available in go2rtc SDP.
            // Fall through to host Camera.UI SDK backchannel session.
          } else {
            this.rtspClient = client;
            this.backchannelCodec = track.codec;
            const needsTranscode = codec !== 'OPUS' || track.codec !== 'opus';
            if (needsTranscode) {
              if (!this.srtp) {
                await client.stop().catch(() => undefined);
                this.rtspClient = undefined;
                return;
              }
              await this.startTranscoder(
                payloadType,
                sampleRate,
                codec,
                track.codec,
                track.payloadType,
                packet => { this.transcodedPackets += 1; this.sendToRtsp(client, packet); },
                dedicatedRtspUrl ? track.clockRate : undefined,
              );
              if (this.closed) {
                await this.close();
                return;
              }
            }
            this.ready = true;
            this.report(`h264-talkback-backchannel-ready: codec=${codec} decoder=${track.codec} pt=${track.payloadType} clock=${track.clockRate} transport=rtsp-tcp`);
            return;
          }
        } catch (rtspError) {
          if (dedicatedRtspUrl) {
            await client.stop().catch(() => undefined);
            if (!this.closed) throw new Error('Failed initializing dedicated RTSP talkback');
            return;
          }
          await client.stop().catch(() => undefined);
          this.report('h264-talkback-rtsp-fallback', rtspError instanceof Error ? rtspError : new Error(String(rtspError)));
        }
      }

      let session = this.sessionOptions?.fallbackSession;
      if (!session && typeof this.source.createRtpSession === 'function') {
        const urlOrOptions = typeof this.source.generateRTSPUrl === 'function'
          ? this.source.generateRTSPUrl({ video: false, audio: 'pcma', backchannel: true, gop: false })
          : { video: false, audio: true, backchannel: true, gop: false };
        session = this.source.createRtpSession(urlOrOptions as unknown as string);
        this.ownsRtpSession = true;
      }
      if (!session) return;
      this.rtpSession = session;
      if (this.ownsRtpSession) {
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
      }
      if (this.closed) {
        if (this.ownsRtpSession) await session.stop?.().catch(() => undefined);
        this.rtpSession = undefined;
        return;
      }
      if (typeof session.startBackchannel === 'function') {
        const useAacTranscoder = codec === 'AAC_ELD' && !!this.srtp;
        if (useAacTranscoder) {
          await this.startTranscoder(
            payloadType,
            sampleRate,
            'AAC_ELD',
            'opus',
            TALKBACK_OPUS_PT,
            opusRtp => this.forwardToBackchannel(opusRtp),
          );
          if (this.closed) {
            await this.close();
            return;
          }
          await session.startBackchannel({
            decoderCodec: 'libopus',
            payloadType: TALKBACK_OPUS_PT,
            clockRate: TALKBACK_OPUS_CLOCK_RATE,
            channels: 1,
            fmtp: OPUS_BACKCHANNEL_FMTP,
          });
        } else {
          const decoderCodec = codec === 'OPUS' ? 'libopus' : 'libfdk_aac';
          const effectiveClockRate = codec === 'OPUS' ? TALKBACK_OPUS_CLOCK_RATE : sampleRate * 1000;
          await session.startBackchannel({
            decoderCodec,
            payloadType,
            clockRate: effectiveClockRate,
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
          await this.close();
          return;
        }
        if (session.hasBackchannel === false) {
          this.report(`h264-talkback-no-sendonly-track: codec=${codec}`);
          return;
        }
        this.ready = true;
        this.report(`h264-talkback-backchannel-ready: codec=${codec} decoder=libopus pt=${useAacTranscoder ? TALKBACK_OPUS_PT : payloadType} clock=${useAacTranscoder || codec === 'OPUS' ? TALKBACK_OPUS_CLOCK_RATE : sampleRate * 1000} transport=camera-ui-sdk`);
      }
    } catch (error) {
      this.report('h264-talkback-start-failed', error instanceof Error ? error : new Error(String(error)));
    }
  }

  private sendToRtsp(client: { sendRtpPacket(packet: Buffer): boolean }, clearRtp: Buffer): void {
    if (this.closed) return;
    if (client.sendRtpPacket(clearRtp)) {
      this.rtspOutputPackets += 1;
      this.rtspOutputBytes += clearRtp.length;
      if (this.backchannelCodec === 'pcma') {
        const payload = rtpPayload(clearRtp);
        if (payload && (clearRtp[1]! & 0x7f) === 8) {
          const samples = decodeG711(payload, 'PCMA');
          let sumSquares = 0;
          let peak = 0;
          for (const sample of samples) {
            const value = Math.abs(sample);
            sumSquares += sample * sample;
            if (value > peak) peak = value;
          }
          this.pcmaSampleCount += samples.length;
          this.pcmaSumSquares += sumSquares;
          if (peak > this.pcmaPeak) this.pcmaPeak = peak;
          if (samples.length && Math.sqrt(sumSquares / samples.length) >= 256) this.pcmaActivePackets += 1;
        }
      }
      return;
    }
    if (!this.sendErrorReported) {
      this.sendErrorReported = true;
      this.report('h264-talkback-send-failed', new Error('RTSP backchannel socket failed writing packet'));
    }
  }

  diagnosticSummary(): string {
    const parts = [`input=${this.packetsSent}`, `clear=${this.clearInputPackets}`, `converted=${this.transcodedPackets}`,
      `rtsp=${this.rtspOutputPackets}`, `bytes=${this.rtspOutputBytes}`];
    if (this.backchannelCodec) parts.push(`codec=${this.backchannelCodec}`);
    if (this.pcmaSampleCount) {
      const rms = Math.sqrt(this.pcmaSumSquares / this.pcmaSampleCount);
      const dbfs = (value: number) => (20 * Math.log10(Math.max(value, 1) / 32_768)).toFixed(1);
      parts.push(`pcmaRmsDbfs=${dbfs(rms)}`, `pcmaPeakDbfs=${dbfs(this.pcmaPeak)}`,
        `pcmaActivePackets=${this.pcmaActivePackets}`, `pcmaSamples=${this.pcmaSampleCount}`);
    }
    return parts.join(' ');
  }

  private sendToAdts(client: { sendAdtsFrame(frame: Buffer): boolean }, adtsFrame: Buffer, label: string): void {
    if (this.closed) return;
    if (client.sendAdtsFrame(adtsFrame)) {
      this.transcodedPackets += 1;
      this.rtspOutputPackets += 1;
      this.rtspOutputBytes += adtsFrame.length;
      return;
    }
    if (!this.sendErrorReported) {
      this.sendErrorReported = true;
      this.report('h264-talkback-send-failed', new Error(`${label} talkback failed sending AAC-ADTS frame`));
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

  private async openVimtagTalkback(
    vimtagTalkUrlProvider: VimtagTalkUrlProvider,
    payloadType: number,
    sampleRate: number,
    codec: 'OPUS' | 'AAC_ELD',
  ): Promise<boolean> {
    try {
      const lease = vimtagTalkUrlProvider.acquire?.();
      this.releaseSpeaker = lease?.release;
      await lease?.ready;
      if (this.closed) return false;
      const { publisherUrl } = await vimtagTalkUrlProvider();
      if (this.closed) return false;
      const isNooie = /^nooie:/i.test(publisherUrl);
      const isRtdp = /^rtdp:/i.test(publisherUrl);
      const isAdts = isNooie || isRtdp;
      const client = isNooie
        ? new NooieTalkbackClient(publisherUrl, {
            onDiagnostic: (_stage, msg) => this.report(msg),
          })
        : isRtdp
          ? new VimtagRtdpTalkbackClient(publisherUrl, {
              sampleRate: 16_000,
              onDiagnostic: (_stage, msg) => this.report(msg),
            })
          : new VimtagRtspTalkbackClient(publisherUrl, {
              onDiagnostic: (_stage, msg) => this.report(msg),
            });
      this.rtspClient = client;
      await client.start();
      if (this.closed) {
        await client.stop().catch(() => undefined);
        return false;
      }
      if (!this.srtp && !this.sessionOptions?.allowClearRtp) {
        await client.stop().catch(() => undefined);
        this.rtspClient = undefined;
        this.releaseSpeaker?.();
        this.releaseSpeaker = undefined;
        return false;
      }
      await this.startTranscoder(
        payloadType,
        sampleRate,
        codec,
        'aac',
        97,
        frameOrRtp => {
          if (isAdts && (client instanceof NooieTalkbackClient || client instanceof VimtagRtdpTalkbackClient)) {
            if (frameOrRtp.length >= 7 && frameOrRtp[0] === 0xff && (frameOrRtp[1]! & 0xf0) === 0xf0) {
              this.sendToAdts(client, frameOrRtp, isNooie ? 'Nooie' : 'Vimtag RTDP');
            } else {
              this.sendToRtsp(client, frameOrRtp);
            }
          } else {
            this.sendToRtsp(client, frameOrRtp);
          }
        },
        16_000,
        isAdts ? 'adts' : 'rtp',
      );
      if (this.closed) {
        await this.close();
        return false;
      }
      this.ready = true;
      this.report(
        isNooie
          ? `h264-talkback-nooie-ready: codec=${codec} decoder=aac/adts clock=16000 transport=nooie-webrtc`
          : isRtdp
            ? `h264-talkback-vimtag-ready: codec=${codec} decoder=aac/adts clock=16000 transport=vimtag-rtdp`
            : `h264-talkback-vimtag-ready: codec=${codec} decoder=aac pt=97 clock=16000 transport=vimtag-rtsp`,
      );
      return true;
    } catch (error) {
      await this.rtspClient?.stop().catch(() => undefined);
      this.rtspClient = undefined;
      this.releaseSpeaker?.();
      this.releaseSpeaker = undefined;
      if (this.closed) return false;
      this.report('h264-talkback-vimtag-failed', error instanceof Error ? error : new Error(String(error)));
      return false;
    }
  }

  private resetLazyIdleTimer(): void {
    if (this.lazyIdleTimer) clearTimeout(this.lazyIdleTimer);
    if (!this.sessionOptions?.lazyVimtagTalkback || !this.sessionOptions?.vimtagTalkUrlProvider || this.closed) return;
    this.lazyIdleTimer = setTimeout(() => {
      this.lazyIdleTimer = undefined;
      if (this.closed || this.lazyStarting || !this.rtspClient) return;
      const transcoder = this.aacTranscoder;
      this.aacTranscoder = undefined;
      const rtsp = this.rtspClient;
      this.rtspClient = undefined;
      this.pendingLazyVimtag ??= { payloadType: 111, sampleRate: 24, codec: 'OPUS' };
      void Promise.allSettled([transcoder?.close(), rtsp.stop()]).finally(() => {
        this.releaseSpeaker?.();
        this.releaseSpeaker = undefined;
      });
    }, 15_000);
    this.lazyIdleTimer.unref?.();
  }

  sendAudio(packet: Buffer): void {
    if (this.closed || !this.ready) return;
    if (this.pendingLazyVimtag && this.sessionOptions?.vimtagTalkUrlProvider && (!this.rtspClient || this.lazyStarting)) {
      if (this.lazyQueue.length < 50) this.lazyQueue.push(Buffer.from(packet));
      if (!this.lazyStarting) {
        const params = this.pendingLazyVimtag;
        const provider = this.sessionOptions.vimtagTalkUrlProvider;
        this.lazyStarting = this.openVimtagTalkback(provider, params.payloadType, params.sampleRate, params.codec)
          .then(ok => {
            this.lazyStarting = undefined;
            if (!ok || this.closed) {
              this.lazyQueue.length = 0;
              return false;
            }
            this.pendingLazyVimtag = undefined;
            const queued = this.lazyQueue.splice(0);
            for (const item of queued) this.sendAudio(item);
            return true;
          });
      }
      return;
    }
    if (!this.rtspClient && !this.rtpSession?.sendAudioPacket) return;
    if (this.sessionOptions?.lazyVimtagTalkback && this.rtspClient) this.resetLazyIdleTimer();
    this.packetsSent += 1;
    if (this.packetsSent === 1) {
      this.report(`h264-talkback-first-packet: bytes=${packet.length}`);
    }
    if (this.rtspClient) {
      let clear: Buffer;
      if (this.srtp) {
        try {
          clear = this.srtp.unprotect(packet);
        } catch (error) {
          if (!this.sendErrorReported) {
            this.sendErrorReported = true;
            this.report('h264-talkback-srtp-failed', error instanceof Error ? error : new Error(String(error)));
          }
          return;
        }
      } else {
        clear = packet;
      }
      this.clearInputPackets += 1;
      if (this.aacTranscoder) {
        this.aacTranscoder.pushClearRtp(clear);
      } else {
        this.sendToRtsp(this.rtspClient, clear);
      }
      return;
    }
    if (this.aacTranscoder && this.srtp) {
      try {
        const clear = this.srtp.unprotect(packet);
        this.clearInputPackets += 1;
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
    if (this.lazyIdleTimer) { clearTimeout(this.lazyIdleTimer); this.lazyIdleTimer = undefined; }
    this.pendingLazyVimtag = undefined;
    this.lazyQueue.length = 0;
    this.srtp?.close();
    this.srtp = undefined;
    const transcoder = this.aacTranscoder;
    this.aacTranscoder = undefined;
    const rtsp = this.rtspClient;
    this.rtspClient = undefined;
    const session = this.rtpSession;
    const owns = this.ownsRtpSession;
    this.rtpSession = undefined;
    this.ownsRtpSession = false;
    await Promise.allSettled([
      transcoder?.close(),
      rtsp?.stop(),
      owns ? session?.stop?.() : Promise.resolve(),
    ]);
    this.releaseSpeaker?.();
    this.releaseSpeaker = undefined;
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
      for (const receive of this.profile.videoOnly ? [this.video] : [this.video, this.audio]) {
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
      const child = spawn(this.runtime.binary, liveArgs(this.input, this.profile, ports[0]!, ports[1]), { stdio: ['ignore', 'ignore', 'pipe'] });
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
