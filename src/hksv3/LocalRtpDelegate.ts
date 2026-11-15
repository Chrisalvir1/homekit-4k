import { createSocket } from 'node:dgram';
import { randomBytes } from 'node:crypto';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import type {
  CameraStreamingDelegate,
  MultiTierPrepareStreamRequest,
  MultiTierPrepareStreamResponse,
  MultiTierRTPStreamingDelegate,
  MultiTierStreamStartRequest,
  PrepareStreamRequest,
  PrepareStreamResponse,
  SnapshotRequest,
  SnapshotRequestCallback,
  StreamingRequest,
} from '@homebridge/hap-nodejs';
import type { HapRuntimeModule } from '../hap/HapAdapter.ts';
import { SrtpContext } from '../hap/SrtpContext.ts';
import type { CameraUiAdapter } from '../camera-ui/CameraUiAdapter.ts';
import type { VideoSourceInspection } from '../types/media.ts';
import { OpusRtpTranscoder, resolveCameraUiFfmpegPath, type OpusRtpTranscoderFactory, type OpusRtpTranscoderPort } from './OpusRtpTranscoder.ts';
import { AacEldToOpusTalkbackTranscoder, CameraUiTalkbackSession } from '../h264/LiveRtpSession.ts';
import { resolveLanIpv4Address } from './WebRtcSecureVideoSession.ts';
import type { LocalRtpTier } from './LocalRtpProtocol.ts';
import { addLocalSecureVideoRtpService, decodeLocalRtpControl, decodeLocalRtpSetup,
  encodeLocalRtpControlResponse, encodeLocalRtpSetupResponse } from './LocalRtpProtocol.ts';

const VIDEO_PAYLOAD_TYPE = 99;
const AUDIO_PAYLOAD_TYPE = 111;

export interface MeasuredSecureVideoTier extends LocalRtpTier { sourceId: string; source: CameraDeviceSource; inspection: VideoSourceInspection }
export type SenderStats = { timestamp: number; wallclock: number; packets: number; octets: number };
type Track = { socket: ReturnType<typeof createSocket>; port: number; ssrc: number; payloadType: number; srtp: SrtpContext; stats?: SenderStats };
type Prepared = { sessionId: string; address: string; videoTargetPort: number; audioTargetPort: number; video: Track; audio: Track; multiTier?: boolean; audioCodec?: 'OPUS' | 'AAC_ELD'; audioSampleRate?: number; audioSrtp?: { key: Buffer; salt: Buffer } };
type HevcBootstrap = { timestamp?: number; sawAp: boolean; sawVps: boolean; sawSps: boolean; sawPps: boolean; sawIdr: boolean; reported: boolean };
type Running = Prepared & { inputs: RtpSession[]; subscriptions: Array<{ dispose(): void }>;
  audioTranscoder?: OpusRtpTranscoderPort; talkback?: CameraUiTalkbackSession; talkbackInput?: RtpSession; talkbackSrtp?: SrtpContext; talkbackAacTranscoder?: AacEldToOpusTalkbackTranscoder; talkbackPackets: number; rtcpTimer?: ReturnType<typeof setInterval>; cancelled: boolean; startedAt: number; videoPackets: number; audioPackets: number; audioFirstPacketReported: boolean; videoFirstPacketReported?: boolean; hevcBootstrap: HevcBootstrap };

const NTP_EPOCH_OFFSET_SECONDS = 2_208_988_800;
const VIDEO_RTP_CLOCK_RATE = 90_000;
const SENDER_REPORT_INTERVAL_MS = 1_000;

/** Build an RTCP compound report (SR + SDES CNAME) whose RTP timestamp is extrapolated to the same wall clock as its NTP timestamp. */
export function buildRtcpSenderReport(ssrc: number, stats: SenderStats, clockRate: number, cname?: string, now = Date.now()): Buffer {
  if (!Number.isFinite(clockRate) || clockRate <= 0) throw new RangeError('RTCP clock rate must be positive');
  const report = Buffer.alloc(28);
  report[0] = 0x80; // V=2, P=0, RC=0
  report[1] = 200; // Sender Report
  report.writeUInt16BE(6, 2); // 28 bytes / 4 - 1
  report.writeUInt32BE(ssrc >>> 0, 4);
  const ntpSeconds = now / 1_000 + NTP_EPOCH_OFFSET_SECONDS;
  const whole = Math.floor(ntpSeconds);
  const fraction = Math.floor((ntpSeconds - whole) * 0x1_0000_0000);
  report.writeUInt32BE(whole >>> 0, 8);
  report.writeUInt32BE(fraction >>> 0, 12);
  const elapsedMs = Math.max(0, now - stats.wallclock);
  const rtpTimestamp = (stats.timestamp + Math.round(elapsedMs * clockRate / 1_000)) >>> 0;
  report.writeUInt32BE(rtpTimestamp, 16);
  report.writeUInt32BE(stats.packets >>> 0, 20);
  report.writeUInt32BE(stats.octets >>> 0, 24);
  if (!cname) return report;
  const name = Buffer.from(cname).subarray(0, 255);
  const size = Math.ceil((4 + 4 + 2 + name.length + 1) / 4) * 4;
  const sdes = Buffer.alloc(size);
  sdes[0] = 0x81; // V=2, P=0, SC=1
  sdes[1] = 202; // SDES
  sdes.writeUInt16BE(size / 4 - 1, 2);
  sdes.writeUInt32BE(ssrc >>> 0, 4);
  sdes[8] = 1; // CNAME item type
  sdes[9] = name.length;
  name.copy(sdes, 10);
  return Buffer.concat([report, sdes]);
}

function hevcNalTypes(payload: Buffer): number[] {
  if (payload.length < 2) return [];
  const type = (payload[0]! >> 1) & 0x3f;
  if (type === 49 && payload.length >= 3) return [payload[2]! & 0x3f];
  if (type !== 48) return [type]; // single NAL or FU; the latter is only diagnostic here
  const result: number[] = [];
  for (let offset = 2; offset + 2 <= payload.length;) {
    const size = payload.readUInt16BE(offset); offset += 2;
    if (size < 2 || offset + size > payload.length) return result;
    result.push((payload[offset]! >> 1) & 0x3f); offset += size;
  }
  return result;
}


function normalizeSourceAddress(family: 'udp4' | 'udp6', sourceAddress?: string): string | undefined {
  if (!sourceAddress) return undefined;
  if (family === 'udp4' && sourceAddress.startsWith('::ffff:')) return sourceAddress.slice(7);
  if (family === 'udp6') return sourceAddress.split('%')[0];
  return sourceAddress;
}

async function bindUdp(family: 'udp4' | 'udp6', sourceAddress?: string): Promise<ReturnType<typeof createSocket>> {
  const bindHost = normalizeSourceAddress(family, sourceAddress);
  const tryBind = async (host?: string): Promise<ReturnType<typeof createSocket>> => {
    const socket = createSocket(family);
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => { socket.off('listening', onListening); try { socket.close(); } catch { /* ignore */ } reject(error); };
      const onListening = () => { socket.off('error', onError); resolve(); };
      socket.once('error', onError); socket.once('listening', onListening);
      if (host) socket.bind(0, host); else socket.bind(0);
    });
    return socket;
  };
  if (bindHost) {
    try { return await tryBind(bindHost); } catch { /* fall back to wildcard bind */ }
  }
  return tryBind();
}

/** Local HKSV3 Multi-Tier RTP delegate. It deliberately has no WebRTC, SFrame or recording path. */
export class LocalSecureVideoRtpDelegate implements MultiTierRTPStreamingDelegate, CameraStreamingDelegate {
  private readonly prepared = new Map<string, Prepared>();
  private readonly running = new Map<string, Running>();
  private readonly reservations = new Set<string>();
  private closed = false;
  private enabled = true;
  constructor(private readonly host: CameraUiAdapter, readonly cameraId: string, readonly tiers: readonly MeasuredSecureVideoTier[],
    readonly audioSourceId: string,
    private readonly report: (stage: string, error?: Error, sessionId?: string, details?: Record<string, number>) => void = () => undefined,
    private readonly transcoderFactory?: OpusRtpTranscoderFactory,
    private readonly resolveFfmpegPath: () => Promise<string> = () => resolveCameraUiFfmpegPath(),
    private readonly directAudioRtspUrl?: string,
    private readonly talkbackAvailable = false) {}

  private attachTalkbackSocketListener(audioSocket: ReturnType<typeof createSocket>, sessionId: string, targetAddress: string): void {
    const cleanTarget = targetAddress.startsWith('::ffff:') ? targetAddress.slice(7) : targetAddress;
    audioSocket.on('message', (data, remote) => {
      const remoteClean = remote.address.startsWith('::ffff:') ? remote.address.slice(7) : remote.address;
      if (remoteClean !== cleanTarget || data.length < 12) return;
      const ptByte = data.readUInt8(1);
      if ((data[0]! >> 6) !== 2 || (ptByte >= 192 && ptByte <= 223)) return;
      const current = this.running.get(sessionId);
      if (!current || current.cancelled) return;
      if (current.talkbackInput?.sendAudioPacket) {
        current.talkbackPackets += 1;
        if (current.talkbackPackets === 1) {
          this.report(`h264-talkback-first-packet: bytes=${data.length}`, undefined, sessionId);
        }
        if (current.talkbackAacTranscoder && current.talkbackSrtp) {
          try {
            const clear = current.talkbackSrtp.unprotect(data);
            current.talkbackAacTranscoder.pushClearRtp(clear);
          } catch {
            // Ignore invalid SRTP packets
          }
          return;
        }
        try {
          void current.talkbackInput.sendAudioPacket(data);
        } catch {
          // Ignore send errors
        }
        return;
      }
      if (!current.talkback) return;
      current.talkbackPackets += 1;
      current.talkback.sendAudio(data);
    });
  }

  prepareStream(request: PrepareStreamRequest, callback: (error?: Error, response?: PrepareStreamResponse) => void): void;
  prepareStream(request: MultiTierPrepareStreamRequest): Promise<MultiTierPrepareStreamResponse>;
  prepareStream(
    request: PrepareStreamRequest | MultiTierPrepareStreamRequest,
    callback?: (error?: Error, response?: PrepareStreamResponse) => void
  ): Promise<MultiTierPrepareStreamResponse> | void {
    if (callback) {
      const std = request as PrepareStreamRequest;
      const multi: MultiTierPrepareStreamRequest = {
        sessionIdentifier: std.sessionID,
        targetAddress: std.targetAddress,
        sourceAddress: (std as { sourceAddress?: string }).sourceAddress ?? (std.addressVersion === 'ipv6' ? '::' : '0.0.0.0'),
        addressVersion: std.addressVersion,
        controllerVideoPort: std.video.port,
        controllerAudioPort: std.audio.port,
        video: {
          cryptoSuite: std.video.srtpCryptoSuite,
          masterKey: std.video.srtp_key,
          masterSalt: std.video.srtp_salt,
        },
        audio: {
          cryptoSuite: std.audio.srtpCryptoSuite,
          masterKey: std.audio.srtp_key,
          masterSalt: std.audio.srtp_salt,
        },
      };
      this.internalPrepare(multi).then(
        res => callback(undefined, {
          addressOverride: res.addressOverride,
          video: {
            port: res.videoPort,
            ssrc: res.videoSSRC,
            srtp_key: res.video.masterKey,
            srtp_salt: res.video.masterSalt,
          },
          audio: {
            port: res.audioPort,
            ssrc: res.audioSSRC,
            srtp_key: res.audio.masterKey,
            srtp_salt: res.audio.masterSalt,
          },
        }),
        err => callback(err instanceof Error ? err : new Error(String(err)))
      );
      return;
    }
    return this.internalPrepare(request as MultiTierPrepareStreamRequest);
  }

  private async internalPrepare(request: MultiTierPrepareStreamRequest): Promise<MultiTierPrepareStreamResponse> {
    this.report('prepare-request', undefined, request.sessionIdentifier);
    if (this.closed) throw new Error('Secure Video delegate is closed');
    if (this.prepared.size + this.running.size + this.reservations.size >= 5) throw new Error('Secure RTP session capacity reached');
    if (this.prepared.has(request.sessionIdentifier) || this.running.has(request.sessionIdentifier) || this.reservations.has(request.sessionIdentifier)) {
      throw new Error('Duplicate secure RTP session ID');
    }
    for (const track of [request.video, request.audio]) {
      if (track.cryptoSuite !== 0 || track.masterKey.length !== 16 || track.masterSalt.length !== 14) throw new Error('Unsupported HAP SRTP parameters');
    }
    const family = request.addressVersion === 'ipv6' ? 'udp6' : 'udp4';
    this.reservations.add(request.sessionIdentifier);
    let videoSocket: ReturnType<typeof createSocket> | undefined; let audioSocket: ReturnType<typeof createSocket> | undefined;
    let video: Track | undefined; let audio: Track | undefined;
    const videoKey = randomBytes(16); const videoSalt = randomBytes(14); const audioKey = randomBytes(16); const audioSalt = randomBytes(14);
    try {
      videoSocket = await bindUdp(family, request.sourceAddress);
      audioSocket = await bindUdp(family, request.sourceAddress);
      const va = videoSocket.address(); const aa = audioSocket.address();
      if (typeof va === 'string' || typeof aa === 'string') throw new Error('HAP RTP socket allocation failed');
      video = { socket: videoSocket, port: va.port, ssrc: randomBytes(4).readUInt32BE(0) || 1,
        payloadType: VIDEO_PAYLOAD_TYPE, srtp: new SrtpContext(videoKey, videoSalt) };
      audio = { socket: audioSocket, port: aa.port, ssrc: randomBytes(4).readUInt32BE(0) || 1,
        payloadType: AUDIO_PAYLOAD_TYPE, srtp: new SrtpContext(audioKey, audioSalt) };
      const audioSrtp = { key: Buffer.from(request.audio.masterKey), salt: Buffer.from(request.audio.masterSalt) };
      this.attachTalkbackSocketListener(audioSocket, request.sessionIdentifier, request.targetAddress);
      this.prepared.set(request.sessionIdentifier, { sessionId: request.sessionIdentifier, address: request.targetAddress,
        videoTargetPort: request.controllerVideoPort, audioTargetPort: request.controllerAudioPort, video, audio, multiTier: true, audioSrtp });
      this.report('prepare-ready', undefined, request.sessionIdentifier, { videoPort: video.port, audioPort: audio.port,
        videoSSRC: video.ssrc, audioSSRC: audio.ssrc });
      const resolvedAddress = normalizeSourceAddress(family, request.sourceAddress);
      const hostLanIp = resolveLanIpv4Address();
      const addressOverride = (resolvedAddress && resolvedAddress !== '0.0.0.0' && resolvedAddress !== '::')
        ? resolvedAddress
        : (hostLanIp ?? request.sourceAddress);
      return { addressOverride,
        videoPort: video.port, audioPort: audio.port, videoSSRC: video.ssrc,
        audioSSRC: audio.ssrc, video: { cryptoSuite: 0, masterKey: Buffer.from(videoKey), masterSalt: Buffer.from(videoSalt) },
        audio: { cryptoSuite: 0, masterKey: Buffer.from(audioKey), masterSalt: Buffer.from(audioSalt) } };
    } catch (error) {
      this.prepared.delete(request.sessionIdentifier);
      if (video) this.destroy(video, request.sessionIdentifier); else videoSocket?.close();
      if (audio) this.destroy(audio, request.sessionIdentifier); else audioSocket?.close();
      throw error;
    } finally {
      videoKey.fill(0); videoSalt.fill(0); audioKey.fill(0); audioSalt.fill(0);
      request.video.masterKey.fill(0); request.video.masterSalt.fill(0); request.audio.masterKey.fill(0); request.audio.masterSalt.fill(0);
      this.reservations.delete(request.sessionIdentifier);
    }
  }

  handleStreamRequest(request: StreamingRequest, callback: (error?: Error) => void): void {
    if (request.type === 'start') {
      const highTier = this.tiers.find(tier => tier.quality === 2) ?? this.tiers[0];
      const tierId = highTier ? highTier.identifier : 0;
      const prepared = this.prepared.get(request.sessionID);
      if (prepared) {
        if (request.video?.pt) prepared.video.payloadType = request.video.pt;
        if (request.audio?.pt) prepared.audio.payloadType = request.audio.pt;
        if (request.audio?.codec) {
          prepared.audioCodec = request.audio.codec === 'OPUS' ? 'OPUS' : 'AAC_ELD';
        }
        if (request.audio?.sample_rate) {
          prepared.audioSampleRate = request.audio.sample_rate;
        }
      }
      this.start(request.sessionID, tierId, request.video?.ssrc, request.audio?.ssrc).then(
        () => callback(),
        err => {
          this.report('stream-start-error', err instanceof Error ? err : new Error(String(err)), request.sessionID);
          callback(err instanceof Error ? err : new Error(String(err)));
        }
      );
      return;
    }
    if (request.type === 'stop') {
      this.stop(request.sessionID).then(
        () => callback(),
        err => callback(err instanceof Error ? err : new Error(String(err)))
      );
      return;
    }
    callback();
  }

  handleSnapshotRequest(request: SnapshotRequest, callback: SnapshotRequestCallback): void {
    this.host.snapshotJpeg(this.cameraId, request.width, request.height).then(
      buffer => {
        if (buffer && buffer.length > 0) callback(undefined, buffer);
        else callback(new Error('No snapshot JPEG delivered'));
      },
      err => callback(err instanceof Error ? err : new Error(String(err)))
    );
  }

  async stopSession(sessionId: string): Promise<void> {
    await this.stop(sessionId);
  }

  async startStream(request: MultiTierStreamStartRequest): Promise<void> {
    this.report('start-request', undefined, request.sessionIdentifier, { videoTier: request.videoTier,
      videoSSRC: request.videoSSRC, audioTier: request.audioTier ?? -1, audioSSRC: request.audioSSRC ?? -1 });
    try {
      if (request.audioTier !== undefined && request.audioTier !== 1 && request.audioTier !== 0) throw new Error(`Requested Opus audio tier ${request.audioTier} is not supported`);
      await this.start(request.sessionIdentifier, request.videoTier, request.videoSSRC, request.audioSSRC);
    } catch (error) {
      // Report validation/source setup errors that happen before `running` is
      // registered; previously these escaped to HAP with no plugin diagnostic.
      if (this.prepared.has(request.sessionIdentifier)) this.report('start-rejected', error instanceof Error ? error : new Error(String(error)),
        request.sessionIdentifier, { videoTier: request.videoTier, audioTier: request.audioTier ?? -1 });
      throw error;
    }
  }

  async stopStream(sessionIdentifier: string): Promise<void> { await this.stop(sessionIdentifier); }

  async setup(encoded: string, connection: unknown): Promise<string> {
    if (this.closed) throw new Error('Secure Video delegate is closed');
    const request = decodeLocalRtpSetup(encoded);
    if (this.prepared.size + this.running.size + this.reservations.size >= 5) throw new Error('Local secure RTP session capacity reached');
    if (this.prepared.has(request.sessionId) || this.running.has(request.sessionId) || this.reservations.has(request.sessionId)) {
      throw new Error('Duplicate secure RTP session ID');
    }
    const hapConnection = connection as { getLocalAddress(version: 'ipv4' | 'ipv6'): string } | undefined;
    if (!hapConnection || typeof hapConnection.getLocalAddress !== 'function') throw new Error('HAP connection address is unavailable');
    const address = hapConnection.getLocalAddress(request.addressVersion);
    const family = request.addressVersion === 'ipv6' ? 'udp6' : 'udp4';
    this.reservations.add(request.sessionId);
    let videoSocket: ReturnType<typeof createSocket> | undefined;
    let audioSocket: ReturnType<typeof createSocket> | undefined;
    let video: Track | undefined;
    let audio: Track | undefined;
    const videoKey = randomBytes(16); const videoSalt = randomBytes(14);
    const audioKey = randomBytes(16); const audioSalt = randomBytes(14);
    try {
      videoSocket = await bindUdp(family);
      audioSocket = await bindUdp(family);
      const videoAddress = videoSocket.address(); const audioAddress = audioSocket.address();
      if (typeof videoAddress === 'string' || typeof audioAddress === 'string') {
        throw new Error('Secure RTP endpoint allocation did not return socket addresses');
      }
      video = { socket: videoSocket, port: videoAddress.port, ssrc: randomBytes(4).readUInt32BE(0) || 1,
        payloadType: VIDEO_PAYLOAD_TYPE, srtp: new SrtpContext(videoKey, videoSalt) };
      audio = { socket: audioSocket, port: audioAddress.port, ssrc: randomBytes(4).readUInt32BE(0) || 1,
        payloadType: AUDIO_PAYLOAD_TYPE, srtp: new SrtpContext(audioKey, audioSalt) };
      const audioSrtp = { key: Buffer.from(request.audioSrtp.key), salt: Buffer.from(request.audioSrtp.salt) };
      this.attachTalkbackSocketListener(audioSocket, request.sessionId, request.targetAddress);
      this.prepared.set(request.sessionId, { sessionId: request.sessionId, address: request.targetAddress,
        videoTargetPort: request.videoPort, audioTargetPort: request.audioPort, video, audio, audioSrtp });
      return encodeLocalRtpSetupResponse({ sessionId: request.sessionId, addressVersion: request.addressVersion, address,
        videoPort: video.port, audioPort: audio.port, videoKey, videoSalt, audioKey, audioSalt,
        videoSsrc: video.ssrc, audioSsrc: audio.ssrc });
    } catch (error) {
      this.prepared.delete(request.sessionId);
      if (video) this.destroy(video, request.sessionId); else videoSocket?.close();
      if (audio) this.destroy(audio, request.sessionId); else audioSocket?.close();
      throw error;
    } finally {
      videoKey.fill(0); videoSalt.fill(0); audioKey.fill(0); audioSalt.fill(0);
      request.videoSrtp.key.fill(0); request.videoSrtp.salt.fill(0);
      request.audioSrtp.key.fill(0); request.audioSrtp.salt.fill(0);
      this.reservations.delete(request.sessionId);
    }
  }

  async control(encoded: string): Promise<string> {
    const command = decodeLocalRtpControl(encoded);
    try {
      if (command.command === 'END') {
        if (!this.prepared.has(command.sessionId) && !this.running.has(command.sessionId)) {
          return encodeLocalRtpControlResponse(command.sessionId, 2);
        }
        await this.stop(command.sessionId);
      }
      else {
        if (!this.prepared.has(command.sessionId)) return encodeLocalRtpControlResponse(command.sessionId, 1);
        if (command.audioTier !== undefined && command.audioTier !== 1 && command.audioTier !== 0) throw new Error(`Requested Opus audio tier ${command.audioTier} is not supported`);
        if (command.videoTier === undefined) throw new Error('START command is missing its video tier');
        await this.start(command.sessionId, command.videoTier, command.videoSsrc, command.audioSsrc);
      }
      return encodeLocalRtpControlResponse(command.sessionId, 0);
    } catch (error) {
      if (command.command === 'START') {
        await this.stop(command.sessionId).catch(cleanupError => this.report('cleanup', cleanupError instanceof Error ? cleanupError : new Error(String(cleanupError)), command.sessionId));
      }
      this.report(command.command === 'START' ? 'start' : 'stop', error instanceof Error ? error : new Error(String(error)), command.sessionId);
      return encodeLocalRtpControlResponse(command.sessionId, 4);
    }
  }

  private async start(sessionId: string, tierId: number, videoSsrc?: number, audioSsrc?: number): Promise<void> {
    this.report('start-negotiating', undefined, sessionId);
    if (!this.enabled || this.closed) throw new Error('Secure Video streaming is currently disabled');
    const prepared = this.prepared.get(sessionId);
    if (!prepared) throw new Error('Secure RTP stream was not prepared');
    const tier = this.tiers.find(candidate => candidate.identifier === tierId);
    if (!tier || tier.inspection.codec?.value !== 'HEVC' || tier.inspection.probeStatus !== 'AVAILABLE') {
      throw new Error('Requested HEVC tier has no current measured Camera.UI source');
    }
    // Multi-Tier receivers filter media by the SSRC advertised in PREPARE.
    // Keep legacy START handling separate from the Multi-Tier endpoint.
    if (!prepared.multiTier && videoSsrc !== undefined && videoSsrc !== 0) prepared.video.ssrc = videoSsrc >>> 0;
    if (!prepared.multiTier && audioSsrc !== undefined && audioSsrc !== 0) prepared.audio.ssrc = audioSsrc >>> 0;
    const source = this.host.cameraSource(this.cameraId, tier.sourceId);
    if (!source || (source._id && tier.source._id && source._id !== tier.source._id) || (source._id && source._id !== tier.sourceId)) {
      throw new Error('Measured Camera.UI source changed after tier resolution');
    }
    const sameSource = this.audioSourceId === tier.sourceId;
    const audioSource = sameSource ? source : this.host.cameraSource(this.cameraId, this.audioSourceId);
    if (!audioSource && !this.directAudioRtspUrl) throw new Error('Measured Camera.UI camera audio source is no longer available');
    const needHostAudio = !this.directAudioRtspUrl;
    const hasBackchannel = this.talkbackAvailable || (!!source.backchannelAudioCodec && !source.backchannelDisabled);
    const wantBackchannel = hasBackchannel && !!prepared.audioSrtp && !source.backchannelDisabled;
    const videoUrl = (sameSource && needHostAudio)
      ? (source.generateRTSPUrl ? source.generateRTSPUrl({ video: true, audio: 'pcma', backchannel: wantBackchannel, gop: true }) : undefined)
      : (source.generateRTSPUrl ? source.generateRTSPUrl({ video: true, audio: false, backchannel: wantBackchannel && !needHostAudio, gop: true }) : undefined);
    const audioUrl = needHostAudio
      ? (sameSource ? videoUrl : (audioSource?.generateRTSPUrl ? audioSource.generateRTSPUrl({ video: false, audio: 'pcma', backchannel: wantBackchannel }) : undefined))
      : undefined;
    const videoInput = source.createRtpSession(videoUrl);
    const audioInput = needHostAudio && !sameSource && audioSource ? audioSource.createRtpSession(audioUrl) : (needHostAudio ? videoInput : undefined);
    const running: Running = { ...prepared, inputs: [videoInput, ...(audioInput && audioInput !== videoInput ? [audioInput] : [])],
      subscriptions: [], talkbackPackets: 0, cancelled: false, startedAt: Date.now(), videoPackets: 0, audioPackets: 0, audioFirstPacketReported: false,
      hevcBootstrap: { sawAp: false, sawVps: false, sawSps: false, sawPps: false, sawIdr: false, reported: false } };
    this.running.set(sessionId, running);
    this.prepared.delete(sessionId);
    const isCurrent = () => !running.cancelled && this.running.get(sessionId) === running;
    const cname = `hk4k-${randomBytes(6).toString('hex')}`;
    const sendSenderReport = (track: Track, targetPort: number, clockRate: number, stage: string, now: number) => {
      if (!isCurrent() || !track.stats) return;
      try {
        const report = buildRtcpSenderReport(track.ssrc, track.stats, clockRate, cname, now);
        track.socket.send(track.srtp.protectRtcp(report), targetPort, running.address, error => {
          if (error) this.report(stage, error, sessionId);
        });
      } catch (error) { this.report(stage, error instanceof Error ? error : new Error(String(error)), sessionId); }
    };
    running.rtcpTimer = setInterval(() => {
      const now = Date.now();
      sendSenderReport(running.video, running.videoTargetPort, VIDEO_RTP_CLOCK_RATE, 'srtcp-video-sr', now);
      // NOTE: HomeKit's AVConference client manages audio jitter buffering independently.
      // If periodic RTCP Sender Reports are sent for audio from a separate FFmpeg clock,
      // AVConference attempts inter-media lip sync against the go2rtc video clock.
      // Because the synthetic NTP-RTP mapping drifts/steps relative to the camera clock,
      // AVConference flushes its audio jitter buffer every 1 second, causing audio to pause/drop.
      // Omit audio RTCP SR: audio RTP packets already refresh NAT pinholes every 20ms.
    }, SENDER_REPORT_INTERVAL_MS);
    running.rtcpTimer.unref?.();

    const onTranscodedPacket = (packet: Buffer) => {
      if (!isCurrent()) return;
      running.audioPackets++;
      if (!running.audioFirstPacketReported) {
        running.audioFirstPacketReported = true;
        this.report('audio-first-packet', undefined, sessionId, {
          payloadType: packet[1]! & 0x7f,
          sequence: packet.readUInt16BE(2),
          timestamp: packet.readUInt32BE(4),
          bytes: packet.length,
        });
      }
      this.forwardRaw(packet, running.audio, running, true);
    };
    const onTranscodeError = (error: Error) => this.report('audio-transcode', error, sessionId);

    running.subscriptions.push(videoInput.onVideoRtp.subscribe(packet => {
      if (!isCurrent()) return;
      running.videoPackets++;
      if (!running.videoFirstPacketReported) {
        running.videoFirstPacketReported = true;
        this.report('video-first-packet', undefined, sessionId, {
          payloadType: packet.header.payloadType,
          sequence: packet.header.sequenceNumber,
          timestamp: packet.header.timestamp,
          ssrc: running.video.ssrc,
          bytes: packet.payload.length,
          nalType: packet.payload.length > 0 ? (packet.payload[0]! >> 1) & 0x3f : -1,
        });
      }
      this.observeHevcBootstrap(packet, running, sessionId);
      this.forward(packet, running.video, running, false);
    }));

    for (const input of new Set(running.inputs)) {
      running.subscriptions.push(input.onError.subscribe((error: Error) => {
        this.report('source', error, sessionId);
        void this.stop(sessionId).catch(stopError => this.report('cleanup', stopError instanceof Error ? stopError : new Error(String(stopError)), sessionId));
      }));
      running.subscriptions.push(input.onEnded.subscribe(() => {
        if (!isCurrent()) return;
        this.report('source-ended', new Error('Camera.UI RTP source ended unexpectedly'), sessionId);
        void this.stop(sessionId).catch(stopError => this.report('cleanup', stopError instanceof Error ? stopError : new Error(String(stopError)), sessionId));
      }));
    }

    try {
      const binaryPath = this.transcoderFactory ? undefined : await this.resolveFfmpegPath();
      if (!isCurrent()) throw new Error('HKSV3 RTP session was stopped while resolving its audio encoder');
      running.audioTranscoder = this.transcoderFactory
        ? this.transcoderFactory(onTranscodedPacket, onTranscodeError)
        : new OpusRtpTranscoder(binaryPath!, onTranscodedPacket, onTranscodeError, this.directAudioRtspUrl);
      const videoOptions = { video: { mtu: 1200, payloadType: VIDEO_PAYLOAD_TYPE, ssrc: running.video.ssrc } };
      const audioOptions = { audio: { codec: 'pcma' as const, mtu: 1200, payloadType: 8, ssrc: running.audio.ssrc,
        sampleRate: 8_000, channels: 1, frameDuration: 20 } };
      if (audioInput) {
        running.subscriptions.push(audioInput.onAudioRtp.subscribe(packet => {
          if (!isCurrent()) return;
          try { running.audioTranscoder?.pushRtp(packet.payload, 'PCMA'); }
          catch (error) { onTranscodeError(error instanceof Error ? error : new Error(String(error))); }
        }));
      }
      const audioStart = running.audioTranscoder.start(prepared.audio.ssrc);
      const videoStart = videoInput.startStream({ ...videoOptions, ...(sameSource && needHostAudio ? audioOptions : {}) });
      const separateAudioStart = needHostAudio && !sameSource && audioInput ? audioInput.startStream(audioOptions) : Promise.resolve();
      await Promise.all([audioStart, videoStart, separateAudioStart]);
      if (running.cancelled || this.running.get(sessionId) !== running) {
        throw new Error('HKSV3 RTP session was stopped while its media inputs were starting');
      }
      if (wantBackchannel && prepared.audioSrtp) {
        const talkbackTarget = audioInput ?? videoInput;
        if (typeof talkbackTarget.startBackchannel === 'function') {
          const codec = prepared.audioCodec ?? 'OPUS';
          const sampleRate = prepared.audioSampleRate ?? 24;
          const clockRate = codec === 'OPUS' && prepared.audioSampleRate === undefined ? 48_000 : sampleRate * 1_000;
          void (async () => {
            try {
              if (codec === 'AAC_ELD') {
                const binary = binaryPath ?? await this.resolveFfmpegPath();
                if (!isCurrent()) return;
                running.talkbackSrtp = new SrtpContext(prepared.audioSrtp!.key, prepared.audioSrtp!.salt);
                const transcoder = new AacEldToOpusTalkbackTranscoder(
                  binary,
                  prepared.audio.payloadType,
                  sampleRate,
                  opusRtp => {
                    if (!isCurrent()) return;
                    try { void talkbackTarget.sendAudioPacket?.(opusRtp); } catch { /* ignore */ }
                  },
                  err => this.report('h264-talkback-transcode-failed', err, sessionId),
                );
                await transcoder.start();
                if (!isCurrent()) {
                  await transcoder.close();
                  return;
                }
                running.talkbackAacTranscoder = transcoder;
                await talkbackTarget.startBackchannel!({
                  decoderCodec: 'libopus',
                  payloadType: AUDIO_PAYLOAD_TYPE,
                  clockRate: 48_000,
                  channels: 1,
                  fmtp: 'minptime=10;useinbandfec=1',
                });
              } else {
                await talkbackTarget.startBackchannel!({
                  decoderCodec: 'libopus',
                  payloadType: prepared.audio.payloadType,
                  clockRate,
                  channels: 1,
                  fmtp: 'minptime=10;useinbandfec=1',
                  srtp: {
                    key: prepared.audioSrtp!.key,
                    salt: prepared.audioSrtp!.salt,
                    suite: 'AES_CM_128_HMAC_SHA1_80',
                  },
                });
              }
              if (!isCurrent()) return;
              if (talkbackTarget.hasBackchannel === false) {
                this.report(`h264-talkback-no-sendonly-track: codec=${codec}`, undefined, sessionId);
                return;
              }
              running.talkbackInput = talkbackTarget;
              this.report(`h264-talkback-backchannel-ready: codec=${codec} decoder=libopus pt=${codec === 'AAC_ELD' ? AUDIO_PAYLOAD_TYPE : prepared.audio.payloadType} clock=${codec === 'AAC_ELD' ? 48_000 : clockRate}`, undefined, sessionId);
            } catch (err) {
              this.report('h264-talkback-start-failed', err instanceof Error ? err : new Error(String(err)), sessionId);
            }
          })();
        }
      }
      this.report('start-ready', undefined, sessionId, { videoSSRC: running.video.ssrc, audioSSRC: running.audio.ssrc });
    } catch (error) {
      const cancelled = running.cancelled || this.running.get(sessionId) !== running;
      if (cancelled) this.report('start-cancelled', undefined, sessionId);
      else this.report('start-failed', error instanceof Error ? error : new Error(String(error)), sessionId);
      await this.stop(sessionId).catch(cleanupError => this.report('cleanup', cleanupError instanceof Error ? cleanupError : new Error(String(cleanupError)), sessionId));
      if (!cancelled) throw error;
    }
  }

  private observeHevcBootstrap(packet: RtpPacket, running: Running, sessionId: string): void {
    const state = running.hevcBootstrap;
    if (state.reported) return;
    if (state.timestamp !== undefined && state.timestamp !== packet.header.timestamp) {
      // The first access unit ended without the required bootstrap; report exactly once.
      state.reported = true;
      this.report('hevc-bootstrap-missing', undefined, sessionId, { ap: Number(state.sawAp), vps: Number(state.sawVps),
        sps: Number(state.sawSps), pps: Number(state.sawPps), idr: Number(state.sawIdr), marker: 0 });
      return;
    }
    state.timestamp = packet.header.timestamp;
    const outerType = packet.payload.length > 0 ? (packet.payload[0]! >> 1) & 0x3f : -1;
    if (outerType === 48) state.sawAp = true;
    for (const nalType of hevcNalTypes(packet.payload)) {
      if (nalType === 32) state.sawVps = true;
      else if (nalType === 33) state.sawSps = true;
      else if (nalType === 34) state.sawPps = true;
      else if (nalType === 19 || nalType === 20) state.sawIdr = true;
    }
    if (packet.header.marker) {
      state.reported = true;
      this.report(state.sawAp && state.sawVps && state.sawSps && state.sawPps && state.sawIdr
        ? 'hevc-bootstrap-verified' : 'hevc-bootstrap-missing', undefined, sessionId,
      { ap: Number(state.sawAp), vps: Number(state.sawVps), sps: Number(state.sawSps), pps: Number(state.sawPps),
        idr: Number(state.sawIdr), marker: 1 });
    }
  }

  private forward(packet: RtpPacket, track: Track, session: Prepared, audio: boolean): void {
    try {
      const output = packet.clone();
      output.header.payloadType = track.payloadType;
      output.header.ssrc = track.ssrc;
      const serialized = output.serialize();
      track.stats = {
        timestamp: output.header.timestamp,
        wallclock: Date.now(),
        packets: ((track.stats?.packets ?? 0) + 1) >>> 0,
        octets: ((track.stats?.octets ?? 0) + Math.max(0, serialized.length - 12)) >>> 0,
      };
      const targetPort = audio ? session.audioTargetPort : session.videoTargetPort;
      track.socket.send(track.srtp.protect(serialized), targetPort, session.address, error => {
        if (error) this.report(audio ? 'send-audio' : 'send-video', error, session.sessionId);
      });
    } catch (error) { this.report(audio ? 'protect-audio' : 'protect-video', error instanceof Error ? error : new Error(String(error)), session.sessionId); }
  }

  private forwardRaw(packet: Buffer, track: Track, session: Prepared, audio: boolean): void {
    try {
      if (packet.length < 12 || packet[0]! >> 6 !== 2) throw new Error('Transcoder emitted an invalid RTP packet');
      const output = Buffer.from(packet);
      output[1] = (output[1]! & 0x80) | (track.payloadType & 0x7f);
      output.writeUInt32BE(track.ssrc >>> 0, 8);
      track.stats = {
        timestamp: output.readUInt32BE(4),
        wallclock: Date.now(),
        packets: ((track.stats?.packets ?? 0) + 1) >>> 0,
        octets: ((track.stats?.octets ?? 0) + Math.max(0, output.length - 12)) >>> 0,
      };
      const targetPort = audio ? session.audioTargetPort : session.videoTargetPort;
      track.socket.send(track.srtp.protect(output), targetPort, session.address, error => {
        if (error) this.report(audio ? 'send-audio' : 'send-video', error, session.sessionId);
      });
    } catch (error) { this.report(audio ? 'protect-audio' : 'protect-video', error instanceof Error ? error : new Error(String(error)), session.sessionId); }
  }

  async stop(sessionId: string): Promise<void> {
    this.report('stop-request', undefined, sessionId);
    const running = this.running.get(sessionId);
    const prepared = this.prepared.get(sessionId);
    this.running.delete(sessionId); this.prepared.delete(sessionId);
    if (running) {
      running.cancelled = true;
      if (running.rtcpTimer) { clearInterval(running.rtcpTimer); running.rtcpTimer = undefined; }
      this.report('stop-summary', undefined, sessionId, { durationMs: Date.now() - running.startedAt,
        videoRtpPackets: running.videoPackets, opusRtpPackets: running.audioPackets,
        ...(running.talkbackPackets > 0 ? { talkbackPackets: running.talkbackPackets } : {}) });
      for (const subscription of running.subscriptions) {
        try { subscription.dispose(); } catch (error) { this.report('unsubscribe', error instanceof Error ? error : new Error(String(error)), sessionId); }
      }
      await Promise.allSettled([
        running.audioTranscoder?.close().catch(error => this.report('audio-transcode-cleanup', error instanceof Error ? error : new Error(String(error)), sessionId)),
        running.talkback?.close().catch(error => this.report('talkback-cleanup', error instanceof Error ? error : new Error(String(error)), sessionId)),
        running.talkbackAacTranscoder?.close().catch(error => this.report('talkback-cleanup', error instanceof Error ? error : new Error(String(error)), sessionId)),
      ]);
      running.talkbackSrtp?.close();
      running.audioSrtp?.key.fill(0);
      running.audioSrtp?.salt.fill(0);
      const stopResults = await Promise.allSettled([...new Set(running.inputs)].map(input => input.stop()));
      for (const result of stopResults) if (result.status === 'rejected') {
        this.report('source-stop', result.reason instanceof Error ? result.reason : new Error(String(result.reason)), sessionId);
      }
      this.destroy(running.video, sessionId); this.destroy(running.audio, sessionId);
    } else if (prepared) {
      prepared.audioSrtp?.key.fill(0);
      prepared.audioSrtp?.salt.fill(0);
      this.destroy(prepared.video, sessionId);
      this.destroy(prepared.audio, sessionId);
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.closeSessions();
  }

  async setEnabled(enabled: boolean): Promise<void> {
    this.enabled = enabled;
    if (!enabled) await this.closeSessions();
  }

  private async closeSessions(): Promise<void> {
    const ids = new Set([...this.prepared.keys(), ...this.running.keys()]);
    const results = await Promise.allSettled([...ids].map(id => this.stop(id)));
    for (const [index, result] of results.entries()) if (result.status === 'rejected') {
      this.report('cleanup', result.reason instanceof Error ? result.reason : new Error(String(result.reason)), [...ids][index]);
    }
  }

  isActive(): boolean { return this.enabled && this.running.size > 0; }
  sessionCounts(): { prepared: number; running: number } { return { prepared: this.prepared.size, running: this.running.size }; }

  private destroy(track: Track, sessionId: string): void {
    track.srtp.close();
    try { track.socket.close(); } catch (error) { this.report('socket-close', error instanceof Error ? error : new Error(String(error)), sessionId); }
  }
}

export function createLocalSecureVideoRtpService(hap: HapRuntimeModule, accessory: InstanceType<HapRuntimeModule['Accessory']>, input: {
  sensorUuid: string; sensorWidth: number; sensorHeight: number; tiers: readonly MeasuredSecureVideoTier[]; delegate: LocalSecureVideoRtpDelegate;
}): void {
  // Kept as an adapter boundary so the service can be published without pulling phase-2 HAP features.
  addLocalSecureVideoRtpService(hap, accessory, {
    sensorUuid: input.sensorUuid, sensorWidth: input.sensorWidth, sensorHeight: input.sensorHeight, tiers: input.tiers,
    onSetup: (value, connection) => input.delegate.setup(value, connection),
    onControl: value => input.delegate.control(value), setEnabled: enabled => input.delegate.setEnabled(enabled),
  });
}
