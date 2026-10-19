import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import { MediaStreamTrack, RtpPacket as WeriftRtpPacket, RTCPeerConnection, RTCRtpCodecParameters } from 'werift';
import { OpusRtpTranscoder, resolveCameraUiFfmpegPath, type OpusRtpTranscoderPort } from './OpusRtpTranscoder.ts';
import { HomeKitSFrameSession } from './SFrame.ts';
import { SFrameRtpPacketizer, VideoAccessUnitAssembler } from './SFrameRtp.ts';

const VIDEO_PT = 99;
const AUDIO_PT = 111;
const ICE_GATHER_TIMEOUT_MS = 5_000;

export interface WebRtcIceCandidate { candidate: string; sdpMid?: string; sdpMLineIndex?: number }
export interface WebRtcOfferResult { sdpOffer: string; candidates: WebRtcIceCandidate[]; sframe?: { kid: bigint; key: Buffer } }
export interface WebRtcSessionOptions {
  iceAdditionalHostAddresses?: string[];
  /** SFrame is negotiated per offer. DTLS-SRTP remains mandatory when this is false. */
  sframeEnabled?: boolean;
  audioTranscoderFactory?: (onPacket: (packet: Buffer) => void, onError: (error: Error) => void) => OpusRtpTranscoderPort;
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

  constructor(private readonly source: CameraDeviceSource, private readonly report: (stage: string, error: Error) => void = () => undefined,
    private readonly options: WebRtcSessionOptions = {}) {
    this.sframeEnabled = options.sframeEnabled ?? true;
    this.sframe = this.sframeEnabled ? new HomeKitSFrameSession() : undefined;
    this.pc = new RTCPeerConnection({
      codecs: {
        video: [new RTCRtpCodecParameters({ mimeType: 'video/H265', clockRate: 90_000, payloadType: VIDEO_PT,
          parameters: 'profile-id=1;tier-flag=0;level-id=153;tx-mode=SRST', rtcpFeedback: [{ type: 'nack' }, { type: 'nack', parameter: 'pli' }] })],
        audio: [new RTCRtpCodecParameters({ mimeType: 'audio/opus', clockRate: 48_000, channels: 2, payloadType: AUDIO_PT,
          parameters: 'minptime=20;useinbandfec=1;stereo=0;sprop-stereo=0' })],
      }, iceUseIpv6: false,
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

    const iceSub = this.pc.onIceCandidate.subscribe(candidate => {
      if (candidate?.candidate) this.candidates.push({ candidate: candidate.candidate, sdpMid: candidate.sdpMid ?? undefined,
        sdpMLineIndex: candidate.sdpMLineIndex ?? undefined });
    });
    this.disposers.push(() => iceSub.unSubscribe());
    const stateSub = this.pc.connectionStateChange.subscribe(state => {
      if (state === 'connected') void this.startMedia();
      else if (state === 'failed' || state === 'closed' || state === 'disconnected') void this.close();
    });
    this.disposers.push(() => stateSub.unSubscribe());
  }

  async createOffer(): Promise<WebRtcOfferResult> {
    this.assertOpen();
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    if (this.pc.iceGatheringState !== 'complete') {
      await new Promise<void>(resolve => {
        let settled = false;
        const finish = () => { if (settled) return; settled = true; clearTimeout(timer); subscription.unSubscribe(); resolve(); };
        const subscription = this.pc.iceGatheringStateChange.subscribe(state => {
          if (state === 'complete') finish();
        });
        const timer = setTimeout(finish, ICE_GATHER_TIMEOUT_MS);
        this.disposers.push(() => subscription.unSubscribe());
      });
    }
    this.assertOpen();
    const sdpOffer = this.pc.localDescription?.sdp;
    if (!sdpOffer) throw new Error('WebRTC did not produce a local offer');
    return { sdpOffer, candidates: [...this.candidates], ...(this.sframe ? { sframe: this.sframe.exportKeyData() } : {}) };
  }

  async applyAnswer(sdpAnswer: string, candidates: readonly WebRtcIceCandidate[] = []): Promise<void> {
    this.assertOpen();
    if (!sdpAnswer.trim()) throw new Error('WebRTC answer SDP is empty');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: sdpAnswer });
    for (const candidate of candidates) await this.pc.addIceCandidate(candidate);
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
    const stream = this.source.createRtpSession({ video: true, audio: 'pcma', gop: true, backchannel: false });
    this.stream = stream;
    const videoSub = stream.onVideoRtp.subscribe((packet: RtpPacket) => {
      if (this.closed) return;
      try {
        if (!this.sframeEnabled) {
          // Forward every native HEVC RTP packet; assembling an access unit here
          // would delay/drop fragments and change the compressed video payload.
          const output = WeriftRtpPacket.deSerialize(packet.serialize());
          output.header.payloadType = VIDEO_PT;
          output.header.ssrc = this.videoSsrc;
          this.videoTrack.writeRtp(output);
          return;
        }
        const accessUnit = assembler.push(packet);
        if (!accessUnit) return;
        const protectedFrame = this.videoCipher!.encrypt(accessUnit.data);
        for (const output of this.videoPacketizer!.packetize(protectedFrame, accessUnit.timestamp)) this.videoTrack.writeRtp(output);
      } catch (error) { this.report('video-sframe', toError(error)); void this.close(); }
    });
    const audioSub = stream.onAudioRtp.subscribe((packet: RtpPacket) => {
      if (this.closed || packet.payload.length === 0) return;
      try { this.audioTranscoder?.pushRtp(packet.payload, 'PCMA'); }
      catch (error) { this.report('audio-transcoder-input', toError(error)); }
    });
    const errorSub = stream.onError.subscribe(error => { this.report('camera-ui-rtp', error); void this.close(); });
    this.disposers.push(() => videoSub.unsubscribe(), () => audioSub.unsubscribe(), () => errorSub.unsubscribe());
    try {
      const audioSsrc = this.audioSsrc;
      const outputPacket = (packet: Buffer) => {
        if (this.closed) return;
        try {
          const rtp = WeriftRtpPacket.deSerialize(packet);
          if (this.sframeEnabled) {
            const encrypted = this.audioCipher!.encrypt(rtp.payload);
            for (const output of this.audioPacketizer!.packetize(encrypted, rtp.header.timestamp)) this.audioTrack.writeRtp(output);
          } else {
            rtp.header.payloadType = AUDIO_PT;
            rtp.header.ssrc = this.audioSsrc;
            this.audioTrack.writeRtp(rtp);
          }
        } catch (error) { this.report('audio-sframe', toError(error)); void this.close(); }
      };
      const onTranscodeError = (error: Error) => { this.report('audio-transcoder', error); void this.close(); };
      let transcoder: OpusRtpTranscoderPort;
      if (this.options.audioTranscoderFactory) transcoder = this.options.audioTranscoderFactory(outputPacket, onTranscodeError);
      else {
        const ffmpegPath = await resolveCameraUiFfmpegPath();
        if (this.closed) return;
        transcoder = new OpusRtpTranscoder(ffmpegPath, outputPacket, onTranscodeError);
      }
      if (this.closed) { await transcoder.close(); return; }
      this.audioTranscoder = transcoder;
      await transcoder.start(audioSsrc);
      if (this.closed) return;
      await stream.startStream({ video: { mtu: 1200, payloadType: VIDEO_PT, ssrc: this.videoSsrc },
        audio: { codec: 'pcma', mtu: 1200, payloadType: 8, sampleRate: 8_000, channels: 1, frameDuration: 20 } });
      if (this.closed) return;
    } catch (error) { this.report('camera-ui-start', toError(error)); await this.close(); }
    finally { this.starting = false; }
  }

  private assertOpen(): void { if (this.closed) throw new Error('WebRTC secure video session is closed'); }
}

function toError(error: unknown): Error { return error instanceof Error ? error : new Error(String(error)); }
