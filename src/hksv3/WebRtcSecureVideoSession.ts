import { networkInterfaces } from 'node:os';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import { MediaStreamTrack, RtpHeader, RtpPacket as WeriftRtpPacket, RTCPeerConnection, RTCRtpCodecParameters } from 'werift';
import type { OpusRtpTranscoderPort } from './OpusRtpTranscoder.ts';
import type { VimtagTalkUrlProvider } from '../vimtag/VimtagSpeaker.ts';
import { CameraUiTalkbackSession } from '../h264/LiveRtpSession.ts';
import { HomeKitSFrameCipher, HomeKitSFrameSession, HomeKitSFrameSuite, decodeSFrameHeader,
  deriveHomeKitSFrameStreamBaseKey } from './SFrame.ts';
import { SFrameRtpDepacketizer, SFrameRtpPacketizer, VideoAccessUnitAssembler } from './SFrameRtp.ts';
import { installUnknownMicrophoneRoute, MicrophoneStreamSelector, type RtpRouterPort } from './MicrophoneRouting.ts';

const VIDEO_PT = 99;
const AUDIO_PT = 111;
const BACKCHANNEL_CLOSE_GRACE_MS = 750;
const RTP_STREAM_ID_EXT = 'urn:ietf:params:rtp-hdrext:sdes:rtp-stream-id';
const RID = '1';

export interface WebRtcIceCandidate { candidate: string; sdpMid?: string; sdpMLineIndex?: number }
export interface WebRtcOfferResult { sdpOffer: string; candidates: WebRtcIceCandidate[]; sframe?: { kid: bigint; key: Buffer } }
export interface WebRtcSessionOptions {
  iceAdditionalHostAddresses?: string[];
  iceInterfaceAddress?: string;
  tier?: { width: number; height: number; frameRate: number; peakBitrate: number };
  /** Controller preference retained for diagnostics. HKSV3 send media always carries the sender SFrame key. */
  sframeEnabled?: boolean;
  backchannelAvailable?: boolean;
  onClosed?: () => void;
  vimtagTalkUrlProvider?: VimtagTalkUrlProvider;
  acquireSpeakerForTalk?: NonNullable<VimtagTalkUrlProvider['acquire']>;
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
  private readonly sframe: HomeKitSFrameSession;
  private readonly candidates: WebRtcIceCandidate[] = [];
  private stream: RtpSession | undefined;
  private audioTranscoder: OpusRtpTranscoderPort | undefined;
  private talkback: CameraUiTalkbackSession | undefined;
  private readonly disposers: Array<() => void> = [];
  private readonly videoPacketizer: SFrameRtpPacketizer;
  private readonly audioPacketizer: SFrameRtpPacketizer;
  private readonly videoCipher: ReturnType<HomeKitSFrameSession['createVideoCipher']>;
  private readonly audioCipher: ReturnType<HomeKitSFrameSession['createAudioCipher']>;
  private readonly backchannelAvailable: boolean;
  private readonly receiveSFrameKeys = new Map<bigint, Buffer>();
  private readonly receiveAudioCiphers = new Map<string, HomeKitSFrameCipher>();
  private readonly microphoneDepacketizers = new Map<number, SFrameRtpDepacketizer>();
  private readonly microphoneSelector = new MicrophoneStreamSelector();
  private microphoneBackchannelReady = false;
  private closing?: Promise<void>;
  private microphoneBackchannelStart?: Promise<void>;
  private sourceReady = false;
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
    // Camera.UI's reference HomeKit plugin always provisions sender SFrame material
    // for HKSV3 WebRTC, including offers whose controller preference says false.
    // Treating that preference as a bypass made this path forward raw HEVC/Opus RTP
    // and diverged from the reference transport. This does not transcode video.
    this.sframeEnabled = true;
    this.backchannelAvailable = (options.backchannelAvailable ?? (!!source.backchannelAudioCodec || !!options.vimtagTalkUrlProvider)) && !source.backchannelDisabled;
    this.sframe = new HomeKitSFrameSession();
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
    const audioTransceiver = this.pc.addTransceiver(this.audioTrack, { direction: this.backchannelAvailable ? 'sendrecv' : 'sendonly' });
    const audioSender = audioTransceiver.sender;
    this.videoSsrc = videoSender.ssrc!;
    this.audioSsrc = audioSender.ssrc!;
    this.videoCipher = this.sframe.createVideoCipher(this.videoSsrc);
    this.audioCipher = this.sframe.createAudioCipher(this.audioSsrc);
    this.videoPacketizer = new SFrameRtpPacketizer({ ssrc: this.videoSsrc, payloadType: VIDEO_PT, maxPayload: 1200 });
    this.audioPacketizer = new SFrameRtpPacketizer({ ssrc: this.audioSsrc, payloadType: AUDIO_PT, maxPayload: 1200 });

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
    if (this.backchannelAvailable) {
      // Apple's relay may send mic audio using SSRC and PT values absent from SDP.
      // Werift can discard that RTP before onTrack; match Camera.UI's official
      // HomeKit routing fallback while leaving known tracks/video untouched.
      const router = (this.pc as unknown as { router?: RtpRouterPort }).router;
      if (router) this.disposers.push(installUnknownMicrophoneRoute(router, VIDEO_PT,
        packet => this.receiveMicrophoneRtp(packet), () => !this.closed && this.backchannelAvailable));
      const remoteTrackSub = this.pc.onTrack.subscribe(track => {
        if (track.kind !== 'audio') return;
        const microphoneSub = track.onReceiveRtp.subscribe(packet => this.receiveMicrophoneRtp(packet));
        this.disposers.push(() => microphoneSub.unSubscribe());
        this.reportInfo('microphone-track-received', { codec: track.codec?.mimeType ?? 'unknown' });
      });
      this.disposers.push(() => remoteTrackSub.unSubscribe());
    }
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
    return { sdpOffer, candidates: [...this.candidates], sframe: this.sframe.exportKeyData() };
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
    return { sdpAnswer, sframe: this.sframe.exportKeyData() };
  }

  /** Install or retire the keys used for Home-to-camera SFrame audio. */
  updateReceiveKeys(keysToAdd: readonly { kid: bigint; key: Buffer }[], kidsToRemove: readonly bigint[]): void {
    this.assertOpen();
    if (!this.backchannelAvailable && (keysToAdd.length || kidsToRemove.length)) {
      throw new Error('HomeKit sent SFrame receive keys but Camera.UI declared no camera backchannel');
    }
    for (const item of keysToAdd) {
      if (!Buffer.isBuffer(item.key) || item.key.length !== 32 || item.kid < 0n) throw new Error('Invalid HomeKit SFrame receive key');
    }
    for (const kid of kidsToRemove) this.retireReceiveKey(kid);
    for (const { kid, key } of keysToAdd) {
      if (this.receiveSFrameKeys.get(kid)?.equals(key)) continue;
      this.retireReceiveKey(kid);
      this.receiveSFrameKeys.set(kid, Buffer.from(key));
    }
    if (keysToAdd.length || kidsToRemove.length) this.reportInfo('microphone-sframe-keys-updated', { added: keysToAdd.length, removed: kidsToRemove.length });
  }

  private retireReceiveKey(kid: bigint): void {
    this.receiveSFrameKeys.get(kid)?.fill(0);
    this.receiveSFrameKeys.delete(kid);
    for (const [key, cipher] of this.receiveAudioCiphers) {
      if (!key.startsWith(`${kid}:`)) continue;
      cipher.close();
      this.receiveAudioCiphers.delete(key);
    }
  }

  private receiveMicrophoneRtp(packet: WeriftRtpPacket): void {
    if (this.closed || !this.stream || !this.backchannelAvailable) return;
    try {
      if (!packet.payload.length) return;
      const selection = this.microphoneSelector.record(packet);
      if (selection.newlySelected) {
        this.reportInfo('microphone-primary-selected',
          { ssrc: selection.ssrc, clockRate: selection.clockRate });
      }
      // Camera.UI 2.5.1 starts a native backchannel with the mic RTP
      // clock, not always 48 kHz. Defer until Apple's primary mic is known.
      if (selection.primary && this.sourceReady && !this.microphoneBackchannelStart && !this.options.vimtagTalkUrlProvider) {
        const stream = this.stream;
        this.microphoneBackchannelStart = stream.startBackchannel({ decoderCodec: 'libopus', payloadType: AUDIO_PT,
          clockRate: selection.clockRate, channels: 1, fmtp: 'minptime=20;useinbandfec=0' })
          .then(() => {
            if (this.closed || this.stream !== stream) return;
            this.microphoneBackchannelReady = stream.hasBackchannel !== false;
            if (!this.microphoneBackchannelReady) this.report('microphone-backchannel-unavailable',
              new Error('Camera.UI RTSP source has no sendonly backchannel track'));
            else this.reportInfo('microphone-backchannel-ready',
              { cameraCodec: this.source.backchannelAudioCodec, clockRate: selection.clockRate });
          })
          .catch(error => {
            if (!this.closed) this.report('microphone-backchannel-unavailable', toError(error));
          });
      }
      if (!selection.primary || (!this.talkback && !this.microphoneBackchannelReady)) return;
      let depacketizer = this.microphoneDepacketizers.get(packet.header.ssrc);
      if (!depacketizer) {
        depacketizer = new SFrameRtpDepacketizer();
        this.microphoneDepacketizers.set(packet.header.ssrc, depacketizer);
      }
      const ciphertext = depacketizer.push(packet);
      if (!ciphertext) return;
      const { kid } = decodeSFrameHeader(ciphertext);
      let cipher = this.receiveAudioCiphers.get(`${kid}:${packet.header.ssrc}`);
      if (!cipher) {
        const groupKey = this.receiveSFrameKeys.get(kid);
        if (!groupKey) throw new Error(`No HomeKit SFrame receive key for KID ${kid}`);
        const baseKey = deriveHomeKitSFrameStreamBaseKey(groupKey, packet.header.ssrc);
        try { cipher = new HomeKitSFrameCipher(kid, baseKey, HomeKitSFrameSuite.AES_256_CTR_HMAC_SHA512_32); }
        finally { baseKey.fill(0); }
        this.receiveAudioCiphers.set(`${kid}:${packet.header.ssrc}`, cipher);
      }
      const payload = cipher.decrypt(ciphertext);
      const clear = new WeriftRtpPacket(new RtpHeader({ ...packet.header, payloadType: AUDIO_PT }), payload).serialize();
      if (this.talkback) {
        this.talkback.sendAudio(clear);
        return;
      }
      void this.stream.sendAudioPacket(clear).catch(error => this.report('microphone-backchannel-send', toError(error)));
    } catch (error) { this.report('microphone-sframe-decrypt', toError(error)); }
  }

  async addIceCandidate(candidate: WebRtcIceCandidate): Promise<void> { this.assertOpen(); await this.pc.addIceCandidate(candidate); }

  close(): Promise<void> {
    this.closed = true;
    this.closing ??= Promise.resolve().then(() => this.closeResources())
      .finally(() => this.options.onClosed?.());
    return this.closing;
  }

  private async closeResources(): Promise<void> {
    this.reportInfo('session-summary', {
      connectionState: this.pc.connectionState, iceState: this.pc.iceConnectionState,
      durationMs: this.mediaStartedAt ? Date.now() - this.mediaStartedAt : 0,
      videoInputPackets: this.videoInputPackets, videoOutputPackets: this.videoOutputPackets,
      audioInputPackets: this.audioInputPackets, audioOutputPackets: this.audioOutputPackets,
    });
    for (const dispose of this.disposers.splice(0)) { try { dispose(); } catch (error) { this.report('unsubscribe', toError(error)); } }
    if (this.talkback) { const talkback = this.talkback; this.talkback = undefined;
      await talkback.close().catch(error => this.report('talkback-cleanup', toError(error))); }
    // Let a normal open finish so stop can clean up native resources already
    // allocated by the host. A stalled SDK call must not block local teardown.
    const opening = this.microphoneBackchannelStart;
    if (opening) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timedOut = await Promise.race([
          opening.then(() => false),
          new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(true), BACKCHANNEL_CLOSE_GRACE_MS); }),
        ]);
        if (timedOut) this.report('microphone-backchannel-stop-timeout',
          new Error('Camera.UI backchannel is still opening; stopping the source'));
      } finally { clearTimeout(timer); }
    }
    if (this.stream) { const stream = this.stream; this.stream = undefined; await stream.stop().catch(error => this.report('source-cleanup', toError(error))); }
    if (this.audioTranscoder) { const transcoder = this.audioTranscoder; this.audioTranscoder = undefined;
      await transcoder.close().catch(error => this.report('audio-transcoder-cleanup', toError(error))); }
    for (const key of this.receiveSFrameKeys.values()) key.fill(0);
    this.receiveSFrameKeys.clear();
    for (const cipher of this.receiveAudioCiphers.values()) cipher.close();
    this.receiveAudioCiphers.clear();
    for (const depacketizer of this.microphoneDepacketizers.values()) depacketizer.reset();
    this.microphoneDepacketizers.clear();
    this.microphoneSelector.reset();
    this.microphoneBackchannelReady = false;
    this.videoTrack.stop(); this.audioTrack.stop();
    this.sframe.close();
    await this.pc.close().catch(error => this.report('webrtc-cleanup', toError(error)));
    const iceResults = await Promise.allSettled(this.pc.iceTransports.map(transport => transport.stop()));
    for (const result of iceResults) if (result.status === 'rejected') this.report('ice-cleanup', toError(result.reason));
  }

  private async startMedia(): Promise<void> {
    if (this.closed || this.starting || this.stream) return;
    this.starting = true;
    const assembler = new VideoAccessUnitAssembler('HEVC');
    // Request GOP keyframe from Camera.UI; audio=true requests native RTSP audio from Camera.UI
    const stream = this.source.createRtpSession({ video: true, audio: true, gop: true, backchannel: this.backchannelAvailable });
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
        // Keep HEVC compressed: collect its existing access unit, protect it for
        // the HKSV3 WebRTC session, then fragment it again for the negotiated RTP MTU.
        // There is deliberately no video decoder or encoder in this path.
        const accessUnit = assembler.push(packet);
        if (!accessUnit) return;
        const protectedFrame = this.videoCipher.encrypt(accessUnit.data);
        for (const output of this.videoPacketizer.packetize(protectedFrame, accessUnit.timestamp)) { this.videoTrack.writeRtp(output); this.videoOutputPackets++; }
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
        // Camera.UI supplies Opus; preserve its compressed audio payload and
        // protect/repacketize it for the HKSV3 WebRTC session.
        const encrypted = this.audioCipher.encrypt(packet.payload);
        for (const output of this.audioPacketizer.packetize(encrypted, packet.header.timestamp, packet.header.marker)) {
          this.audioTrack.writeRtp(output);
          this.audioOutputPackets++;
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
            const encrypted = this.audioCipher.encrypt(rtp.payload);
            for (const output of this.audioPacketizer.packetize(encrypted, rtp.header.timestamp, rtp.header.marker)) {
              this.audioTrack.writeRtp(output);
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
      const audioIsTranscoded = this.audioTranscoder !== undefined;
      this.reportInfo('source-starting', { videoPayloadType: VIDEO_PT, audioPayloadType: AUDIO_PT,
        audioCodec: audioIsTranscoded ? 'pcma-to-opus' : 'opus' });
      // Video stays as native HEVC. When a transcoder is installed, node-av gives
      // us PCMA and FFmpeg creates a fresh 48 kHz Opus RTP clock. Do not pass a
      // camera's declared/native audio payload through as Opus.
      await stream.startStream({
        video: { mtu: 1200, payloadType: VIDEO_PT, ssrc: this.videoSsrc },
        audio: {
          codec: audioIsTranscoded ? 'pcma' : 'opus',
          mtu: 1200,
          payloadType: audioIsTranscoded ? 8 : AUDIO_PT,
          sampleRate: audioIsTranscoded ? 8_000 : 48_000,
          channels: 1,
          frameDuration: 20,
          ssrc: audioIsTranscoded ? 0 : this.audioSsrc,
        },
      });
      if (this.closed) return;
      this.sourceReady = true;
      if (this.backchannelAvailable) {
        if (this.options.vimtagTalkUrlProvider) {
          try {
            const talkback = new CameraUiTalkbackSession(
              this.source,
              (msg, err) => this.report(msg, err),
              undefined,
              undefined,
              undefined,
              {
                vimtagTalkUrlProvider: this.options.vimtagTalkUrlProvider,
                ...(this.options.acquireSpeakerForTalk ? { acquireSpeakerForTalk: this.options.acquireSpeakerForTalk } : {}),
                allowClearRtp: true,
              },
            );
            this.talkback = talkback;
            await talkback.start(AUDIO_PT, 48, 'OPUS');
            this.reportInfo('microphone-backchannel-ready', { cameraCodec: 'external-talk-provider' });
          } catch (error) { this.report('microphone-backchannel-unavailable', toError(error)); }
        } else {
          try {
            // Camera.UI 2.5.1's official HomeKit adapter starts talkback
            // only after probing Apple's primary microphone SSRC/clock.
            // Doing it eagerly at 48 kHz can make 8/16/24 kHz audio silent.
            this.reportInfo('microphone-backchannel-awaiting-audio', {});
          } catch (error) { this.report('microphone-backchannel-unavailable', toError(error)); }
        }
      }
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

