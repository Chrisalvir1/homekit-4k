import { networkInterfaces } from 'node:os';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import { MediaStreamTrack, RtpPacket as WeriftRtpPacket, RTCPeerConnection, RTCRtpCodecParameters } from 'werift';
import type { OpusRtpTranscoderPort } from './OpusRtpTranscoder.ts';
import { HomeKitSFrameSession } from './SFrame.ts';
import { SFrameRtpPacketizer, VideoAccessUnitAssembler } from './SFrameRtp.ts';

const VIDEO_PT = 99;
const AUDIO_PT = 111;
const RTP_STREAM_ID_EXT = 'urn:ietf:params:rtp-hdrext:sdes:rtp-stream-id';
const RID = '1';

export interface WebRtcIceCandidate { candidate: string; sdpMid?: string; sdpMLineIndex?: number }
export interface WebRtcOfferResult { sdpOffer: string; candidates: WebRtcIceCandidate[]; sframe?: { kid: bigint; key: Buffer } }
export interface WebRtcSessionOptions {
  iceAdditionalHostAddresses?: string[];
  iceInterfaceAddress?: string;
  tier?: { width: number; height: number; frameRate: number; peakBitrate: number };
  /** SFrame is negotiated per offer. DTLS-SRTP remains mandatory when this is false. */
  sframeEnabled?: boolean;
  audioTranscoderFactory?: (onPacket: (packet: Buffer) => void, onError: (error: Error) => void) => OpusRtpTranscoderPort;
}

export function resolveLanIpv4Address(): string | undefined {
  const interfaces = networkInterfaces();
  const candidates: string[] = [];
  for (const list of Object.values(interfaces)) {
    for (const iface of list ?? []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        if (!iface.address.startsWith('169.254.') && !iface.address.startsWith('127.')) {
          candidates.push(iface.address);
        }
      }
    }
  }
  const prio = candidates.find(ip => ip.startsWith('192.168.') || ip.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./.test(ip));
  return prio ?? candidates[0];
}

export function enrichSdpOffer(sdp: string, tier: { width: number; height: number; frameRate: number; peakBitrate: number }): string {
  const lines = sdp.split(/\r?\n/);
  const videoIndex = lines.findIndex(line => line.startsWith('m=video'));
  if (videoIndex < 0) return sdp;
  let nextSectionIndex = lines.findIndex((line, idx) => idx > videoIndex && line.startsWith('m='));
  if (nextSectionIndex < 0) nextSectionIndex = lines.length;

  const peakBitrateKbps = tier.peakBitrate;
  const peakBitrateBps = peakBitrateKbps * 1000;

  const connIndex = lines.findIndex((line, idx) => idx > videoIndex && idx < nextSectionIndex && line.startsWith('c='));
  lines.splice(connIndex < 0 ? videoIndex + 1 : connIndex + 1, 0, `b=AS:${peakBitrateKbps}`, `b=TIAS:${peakBitrateBps}`);
  nextSectionIndex += 2;

  const usedExtIds = new Set<number>();
  for (const line of lines) {
    const match = /^a=extmap:(\d+)/.exec(line);
    if (match) usedExtIds.add(Number(match[1]));
  }
  let freeExtId = 1;
  while (usedExtIds.has(freeExtId) && freeExtId < 15) freeExtId++;

  const additions = [
    `a=extmap:${freeExtId} ${RTP_STREAM_ID_EXT}`,
    `a=rid:${RID} send max-width=${tier.width};max-height=${tier.height};max-fps=${tier.frameRate};max-br=${peakBitrateBps}`,
    `a=simulcast:send ${RID}`,
  ];
  lines.splice(nextSectionIndex, 0, ...additions);
  return lines.join('\r\n');
}

function replayEarlyDtls(pc: RTCPeerConnection, onReplay?: (count: number) => void): Array<() => void> {
  const disposers: Array<() => void> = [];
  for (const transport of pc.dtlsTransports) {
    const earlyPackets: Buffer[] = [];
    const dataSub = transport.iceTransport.connection.onData.subscribe((packet: Buffer) => {
      if (transport.state === 'new' && packet.length > 0 && packet[0]! > 19 && packet[0]! < 64) {
        earlyPackets.push(packet);
      }
    });
    disposers.push(() => dataSub.unSubscribe());

    const stateSub = transport.onStateChange.subscribe((state: string) => {
      if (state !== 'new') {
        dataSub.unSubscribe();
        stateSub.unSubscribe();
        if (state === 'connecting' && earlyPackets.length > 0) {
          setImmediate(() => {
            const socket = transport.dtls?.transport.socket;
            if (!socket) return;
            const handler = socket.onData as (data: Buffer) => void;
            for (const pkt of earlyPackets) handler(pkt);
            onReplay?.(earlyPackets.length);
          });
        }
      }
    });
    disposers.push(() => stateSub.unSubscribe());
  }
  return disposers;
}

/** HKSV3 remote-stream transport. It owns WebRTC, SFrame and the Camera.UI RTP
 * subscription for one accessory session. This is a transport implementation;
 * the HAP SecureVideoController integration and Apple interoperability still
 * need independent validation. */
export class WebRtcSecureVideoSession {
  private readonly pc: RTCPeerConnection;
  private readonly videoTrack: MediaStreamTrack;
  private readonly audioTrack: MediaStreamTrack;
  private readonly videoSsrc: number;
  private readonly audioSsrc: number;
  private readonly sframeEnabled: boolean;
  private readonly sframe?: HomeKitSFrameSession;
  private readonly candidates: WebRtcIceCandidate[] = [];
  private stream: RtpSession | undefined;
  private audioTranscoder: OpusRtpTranscoderPort | undefined;
  private readonly disposers: Array<() => void> = [];
  private videoPacketizer: SFrameRtpPacketizer | undefined;
  private audioPacketizer: SFrameRtpPacketizer | undefined;
  private videoCipher: ReturnType<HomeKitSFrameSession['createVideoCipher']> | undefined;
  private audioCipher: ReturnType<HomeKitSFrameSession['createAudioCipher']> | undefined;
  private starting = false;
  private closed = false;
  private videoInputPackets = 0;
  private videoOutputPackets = 0;
  private audioInputPackets = 0;
  private audioOutputPackets = 0;
  private mediaStartedAt: number | undefined;
  private firstVideoInputReported = false;
  private firstAudioInputReported = false;
  private readonly remoteCandidateTypes: string[] = [];

  constructor(private readonly source: CameraDeviceSource, private readonly report: (stage: string, error?: Error, details?: Record<string, unknown>) => void = () => undefined,
    private readonly options: WebRtcSessionOptions = {}) {
    this.sframeEnabled = options.sframeEnabled ?? true;
    this.sframe = this.sframeEnabled ? new HomeKitSFrameSession() : undefined;
    const bindIpv4 = options.iceInterfaceAddress ?? resolveLanIpv4Address();
    this.pc = new RTCPeerConnection({
      codecs: {
        video: [new RTCRtpCodecParameters({ mimeType: 'video/H265', clockRate: 90_000, payloadType: VIDEO_PT,
          parameters: 'profile-id=1;tier-flag=0;level-id=153;tx-mode=SRST',
          rtcpFeedback: [{ type: 'nack' }, { type: 'nack', parameter: 'pli' }, { type: 'ccm', parameter: 'fir' }] })],
        audio: [new RTCRtpCodecParameters({ mimeType: 'audio/opus', clockRate: 48_000, channels: 2, payloadType: AUDIO_PT,
          parameters: 'minptime=20;useinbandfec=1;stereo=0;sprop-stereo=0' })],
      }, iceUseIpv6: false,
      ...(bindIpv4 ? { iceInterfaceAddresses: { udp4: bindIpv4 } } : {}),
      ...(options.iceAdditionalHostAddresses?.length ? { iceAdditionalHostAddresses: options.iceAdditionalHostAddresses } : {}),
    });
    this.videoTrack = new MediaStreamTrack({ kind: 'video' });
    this.audioTrack = new MediaStreamTrack({ kind: 'audio' });
    const videoSender = this.pc.addTransceiver(this.videoTrack, { direction: 'sendonly' }).sender;
    const audioSender = this.pc.addTransceiver(this.audioTrack, { direction: 'sendonly' }).sender;
    this.videoSsrc = videoSender.ssrc!;
    this.audioSsrc = audioSender.ssrc!;
    if (this.sframe) {
      this.videoCipher = this.sframe.createVideoCipher(this.videoSsrc);
      this.audioCipher = this.sframe.createAudioCipher(this.audioSsrc);
      this.videoPacketizer = new SFrameRtpPacketizer({ ssrc: this.videoSsrc, payloadType: VIDEO_PT, maxPayload: 1200 });
      this.audioPacketizer = new SFrameRtpPacketizer({ ssrc: this.audioSsrc, payloadType: AUDIO_PT, maxPayload: 1200 });
    }

    const dtlsDisposers = replayEarlyDtls(this.pc);
    this.disposers.push(...dtlsDisposers);

    const iceStateSub = this.pc.iceConnectionStateChange.subscribe(state => this.reportInfo('ice-state', { state }));
    this.disposers.push(() => iceStateSub.unSubscribe());
    for (const transport of this.pc.dtlsTransports) {
      const dtlsStateSub = transport.onStateChange.subscribe(state => this.reportInfo('dtls-state', { state }));
      this.disposers.push(() => dtlsStateSub.unSubscribe());
    }
    const iceSub = this.pc.onIceCandidate.subscribe(candidate => {
      if (candidate?.candidate) this.candidates.push({ candidate: candidate.candidate, sdpMid: candidate.sdpMid ?? undefined,
        sdpMLineIndex: candidate.sdpMLineIndex ?? undefined });
    });
    this.disposers.push(() => iceSub.unSubscribe());
    const stateSub = this.pc.connectionStateChange.subscribe(state => {
      this.reportInfo('connection-state', { state });
      if (state === 'connected') void this.startMedia();
      else if (state === 'failed' || state === 'closed' || state === 'disconnected') void this.close();
    });
    this.disposers.push(() => stateSub.unSubscribe());
  }

  async createOffer(): Promise<WebRtcOfferResult> {
    this.assertOpen();
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    // Fast candidate gathering: local host candidates are ready almost immediately.
    // Bound the wait to 150ms maximum instead of 5,000ms so remote HomeKit calls don't timeout.
    if (this.candidates.length === 0 && this.pc.iceGatheringState !== 'complete') {
      await new Promise<void>(resolve => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          candSub.unSubscribe();
          stateSub.unSubscribe();
          resolve();
        };
        const candSub = this.pc.onIceCandidate.subscribe(c => { if (c?.candidate) finish(); });
        const stateSub = this.pc.iceGatheringStateChange.subscribe(state => { if (state === 'complete') finish(); });
        const timer = setTimeout(finish, 150);
        this.disposers.push(() => { candSub.unSubscribe(); stateSub.unSubscribe(); });
      });
    }
    this.assertOpen();
    let sdpOffer = this.pc.localDescription?.sdp ?? offer.sdp;
    if (!sdpOffer) throw new Error('WebRTC did not produce a local offer');
    if (this.options.tier) {
      sdpOffer = enrichSdpOffer(sdpOffer, this.options.tier);
    }
    this.reportInfo('offer-ready', { localCandidateTypes: candidateTypes(this.candidates), candidateCount: this.candidates.length, sframe: this.sframeEnabled });
    return { sdpOffer, candidates: [...this.candidates], ...(this.sframe ? { sframe: this.sframe.exportKeyData() } : {}) };
  }

  async applyAnswer(sdpAnswer: string, candidates: readonly WebRtcIceCandidate[] = []): Promise<void> {
    this.assertOpen();
    if (!sdpAnswer.trim()) throw new Error('WebRTC answer SDP is empty');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: sdpAnswer });
    this.remoteCandidateTypes.push(...candidateTypes(candidates));
    this.reportInfo('answer-applied', { remoteCandidateTypes: this.remoteCandidateTypes, candidateCount: candidates.length });
    for (const candidate of candidates) {
      try {
        await this.pc.addIceCandidate(candidate);
      } catch (error) {
        this.report('remote-candidate-rejected', toError(error));
      }
    }
  }

  async applyReoffer(sdpOffer: string): Promise<{ sdpAnswer: string; sframe?: { kid: bigint; key: Buffer } }> {
    this.assertOpen();
    if (!sdpOffer.trim()) throw new Error('WebRTC reoffer SDP is empty');
    await this.pc.setRemoteDescription({ type: 'offer', sdp: sdpOffer });
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    this.assertOpen();
    const sdpAnswer = this.pc.localDescription?.sdp;
    if (!sdpAnswer) throw new Error('WebRTC did not produce a reoffer answer');
    return { sdpAnswer, ...(this.sframe ? { sframe: this.sframe.exportKeyData() } : {}) };
  }

  /** This send-only implementation has no Home-to-camera audio receiver/key store. */
  updateReceiveKeys(keysToAdd: readonly unknown[], kidsToRemove: readonly bigint[]): void {
    this.assertOpen();
    if (keysToAdd.length || kidsToRemove.length) throw new Error('SFrame receive-key updates require the unimplemented talkback path');
  }

  async addIceCandidate(candidate: WebRtcIceCandidate): Promise<void> { this.assertOpen(); await this.pc.addIceCandidate(candidate); }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.reportInfo('session-summary', {
      connectionState: this.pc.connectionState, iceState: this.pc.iceConnectionState,
      durationMs: this.mediaStartedAt ? Date.now() - this.mediaStartedAt : 0,
      videoInputPackets: this.videoInputPackets, videoOutputPackets: this.videoOutputPackets,
      audioInputPackets: this.audioInputPackets, audioOutputPackets: this.audioOutputPackets,
    });
    for (const dispose of this.disposers.splice(0)) { try { dispose(); } catch (error) { this.report('unsubscribe', toError(error)); } }
    if (this.stream) { const stream = this.stream; this.stream = undefined; await stream.stop().catch(error => this.report('source-cleanup', toError(error))); }
    if (this.audioTranscoder) { const transcoder = this.audioTranscoder; this.audioTranscoder = undefined;
      await transcoder.close().catch(error => this.report('audio-transcoder-cleanup', toError(error))); }
    this.videoTrack.stop(); this.audioTrack.stop();
    this.videoCipher = undefined; this.audioCipher = undefined; this.videoPacketizer = undefined; this.audioPacketizer = undefined;
    this.sframe?.close();
    await this.pc.close().catch(error => this.report('webrtc-cleanup', toError(error)));
    const iceResults = await Promise.allSettled(this.pc.iceTransports.map(transport => transport.stop()));
    for (const result of iceResults) if (result.status === 'rejected') this.report('ice-cleanup', toError(result.reason));
  }

  private async startMedia(): Promise<void> {
    if (this.closed || this.starting || this.stream) return;
    this.starting = true;
    const assembler = new VideoAccessUnitAssembler('HEVC');
    // Request GOP keyframe from Camera.UI; audio=true requests native RTSP audio from Camera.UI
    const stream = this.source.createRtpSession({ video: true, audio: true, gop: true, backchannel: false });
    this.stream = stream;
    this.mediaStartedAt = Date.now();
    this.reportInfo('source-opened', { video: true, audio: true, gop: true });
    const videoSub = stream.onVideoRtp.subscribe((packet: RtpPacket) => {
      if (this.closed) return;
      try {
        this.videoInputPackets++;
        if (!this.firstVideoInputReported) {
          this.firstVideoInputReported = true;
          this.reportInfo('first-video-input', { payloadType: packet.header.payloadType, marker: packet.header.marker, payloadBytes: packet.payload.length });
        }
        if (!this.sframeEnabled) {
          // Forward every native HEVC RTP packet; assembling an access unit here
          // would delay/drop fragments and change the compressed video payload.
          const output = WeriftRtpPacket.deSerialize(packet.serialize());
          output.header.payloadType = VIDEO_PT;
          output.header.ssrc = this.videoSsrc;
          this.videoTrack.writeRtp(output);
          this.videoOutputPackets++;
          return;
        }
        const accessUnit = assembler.push(packet);
        if (!accessUnit) return;
        const protectedFrame = this.videoCipher!.encrypt(accessUnit.data);
        for (const output of this.videoPacketizer!.packetize(protectedFrame, accessUnit.timestamp)) { this.videoTrack.writeRtp(output); this.videoOutputPackets++; }
      } catch (error) { this.report('video-sframe', toError(error)); void this.close(); }
    });
    const audioSub = stream.onAudioRtp.subscribe((packet: RtpPacket) => {
      if (this.closed || packet.payload.length === 0) return;
      try {
        this.audioInputPackets++;
        if (!this.firstAudioInputReported) {
          this.firstAudioInputReported = true;
          this.reportInfo('first-audio-input', { payloadType: packet.header.payloadType, payloadBytes: packet.payload.length });
        }
        if (this.audioTranscoder) {
          this.audioTranscoder.pushRtp(packet.payload, 'PCMA');
          return;
        }
        // Direct Opus RTP from Camera.UI / node-av: clean, native timestamps, zero transcoding lag
        if (this.sframeEnabled && this.audioCipher && this.audioPacketizer) {
          const encrypted = this.audioCipher.encrypt(packet.payload);
          for (const output of this.audioPacketizer.packetize(encrypted, packet.header.timestamp)) {
            this.audioTrack.writeRtp(output);
            this.audioOutputPackets++;
          }
        } else {
          const output = WeriftRtpPacket.deSerialize(packet.serialize());
          output.header.payloadType = AUDIO_PT;
          output.header.ssrc = this.audioSsrc;
          this.audioTrack.writeRtp(output);
        }
      } catch (error) { this.report('audio-sframe', toError(error)); void this.close(); }
    });
    const errorSub = stream.onError.subscribe(error => { this.report('camera-ui-rtp', error); void this.close(); });
    this.disposers.push(() => videoSub.unsubscribe(), () => audioSub.unsubscribe(), () => errorSub.unsubscribe());
    try {
      if (this.options.audioTranscoderFactory) {
        const audioSsrc = this.audioSsrc;
        const outputPacket = (packet: Buffer) => {
          if (this.closed) return;
          try {
            const rtp = WeriftRtpPacket.deSerialize(packet);
            if (this.sframeEnabled && this.audioCipher && this.audioPacketizer) {
              const encrypted = this.audioCipher!.encrypt(rtp.payload);
              for (const output of this.audioPacketizer!.packetize(encrypted, rtp.header.timestamp)) {
                this.audioTrack.writeRtp(output);
                this.audioOutputPackets++;
              }
            } else {
              rtp.header.payloadType = AUDIO_PT;
              rtp.header.ssrc = this.audioSsrc;
              this.audioTrack.writeRtp(rtp);
              this.audioOutputPackets++;
            }
          } catch (error) { this.report('audio-sframe', toError(error)); void this.close(); }
        };
        const onTranscodeError = (error: Error) => { this.report('audio-transcoder', error); void this.close(); };
        const transcoder = this.options.audioTranscoderFactory(outputPacket, onTranscodeError);
        this.audioTranscoder = transcoder;
        await transcoder.start(audioSsrc);
      }
      if (this.closed) return;
      this.reportInfo('source-starting', { videoPayloadType: VIDEO_PT, audioPayloadType: AUDIO_PT, audioCodec: 'opus' });
      // Start media stream: video stays in native passthrough; audio transcoded directly to Opus in node-av C++
      await stream.startStream({
        video: { mtu: 1200, payloadType: VIDEO_PT, ssrc: this.videoSsrc },
        audio: {
          codec: 'opus',
          mtu: 1200,
          payloadType: AUDIO_PT,
          sampleRate: 48_000,
          channels: 1,
          frameDuration: 20,
          ssrc: this.audioSsrc,
        },
      });
      if (this.closed) return;
      this.reportInfo('source-started', {});
    } catch (error) { this.report('camera-ui-start', toError(error)); await this.close(); }
    finally { this.starting = false; }
  }

  private reportInfo(stage: string, details: Record<string, unknown>): void {
    this.report(stage, undefined, details);
  }

  private assertOpen(): void { if (this.closed) throw new Error('WebRTC secure video session is closed'); }
}

function candidateTypes(candidates: readonly WebRtcIceCandidate[]): string[] {
  return candidates.map(candidate => / typ ([a-z]+)/u.exec(candidate.candidate)?.[1] ?? 'unknown');
}

function toError(error: unknown): Error { return error instanceof Error ? error : new Error(String(error)); }

