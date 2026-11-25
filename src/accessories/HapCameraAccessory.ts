import type { VimtagTalkUrlProvider } from '../vimtag/VimtagSpeaker.ts';
import { createSocket, type RemoteInfo } from 'node:dgram';
import { randomBytes } from 'node:crypto';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import type { Accessory, CameraController, CameraRecordingDelegate, CameraStreamingDelegate, CameraStreamingOptions, PrepareStreamRequest,
  PrepareStreamResponse, SecureVideoController, SecureVideoControllerOptions, StreamingRequest, SRTPCryptoSuites } from '@homebridge/hap-nodejs';
import type { HapRuntimeModule } from '../hap/HapAdapter.ts';
import { SrtpContext } from '../hap/SrtpContext.ts';
import type { CameraUiAdapter } from '../camera-ui/CameraUiAdapter.ts';
import type { VideoSourceInspection } from '../types/media.ts';
import { AacEldRtpTranscoder, type AacEldRtpTranscoderPort } from '../audio/AacEldRtpTranscoder.ts';
import { OpusRtpTranscoder, resolveCameraUiFfmpegPath, type OpusRtpTranscoderPort } from '../hksv3/OpusRtpTranscoder.ts';
import type { H264VideoPlan } from '../h264/VideoProcessing.ts';

// hap-nodejs declares these as const enums, so use their wire values instead
// of attempting runtime access through the type-only declaration.
const SRTP_AES_CM_128_HMAC_SHA1_80 = 0 as SRTPCryptoSuites;

export interface SelectedCameraStream {
  source: CameraDeviceSource;
  inspection: VideoSourceInspection;
  talkbackAvailable?: boolean;
  talkbackRtspUrl?: string;
  acquireSpeakerForTalk?: NonNullable<VimtagTalkUrlProvider['acquire']>;
  vimtagTalkUrlProvider?: VimtagTalkUrlProvider;
  h264VideoPlan?: H264VideoPlan;
}

export interface CameraStreamState {
  sessionId: string;
  sourceId: string;
  targetAddress: string;
  videoPort: number;
  videoPayloadType?: number;
  videoSsrc: number;
}

type OutgoingVideo = { socket: ReturnType<typeof createSocket>; port: number; ssrc: number; srtp: SrtpContext };
type OutgoingAudio = { socket: ReturnType<typeof createSocket>; port: number; ssrc: number; srtp: SrtpContext };
type PreparedSession = { address: string; videoTargetPort: number; audioTargetPort: number; video: OutgoingVideo; audio: OutgoingAudio;
  microphoneSrtp?: SrtpContext };
type LiveAudioTranscoder = OpusRtpTranscoderPort | AacEldRtpTranscoderPort;
type LiveAudioTranscoderFactory = (codec: 'OPUS' | 'AAC_ELD', onPacket: (packet: Buffer) => void,
  onError: (error: Error) => void) => LiveAudioTranscoder;
type RunningSession = PreparedSession & { input: RtpSession; subscriptions: Array<{ dispose(): void }>; audioTranscoder: LiveAudioTranscoder };

function errorValue(error: unknown): Error { return error instanceof Error ? error : new Error(String(error)); }

function homeKitMicrophoneDecoder(codec: string): 'libopus' | 'libfdk_aac' | 'pcm_alaw' | 'pcm_mulaw' {
  switch (codec) {
    case 'OPUS': return 'libopus';
    case 'AAC-eld': return 'libfdk_aac';
    case 'PCMA': return 'pcm_alaw';
    case 'PCMU': return 'pcm_mulaw';
    default: throw new Error(`HomeKit microphone codec ${codec} has no Camera.UI decoder mapping`);
  }
}

async function bindUdp(family: 'udp4' | 'udp6'): Promise<ReturnType<typeof createSocket>> {
  const socket = createSocket(family);
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => { socket.off('listening', onListening); reject(error); };
    const onListening = () => { socket.off('error', onError); resolve(); };
    socket.once('error', onError); socket.once('listening', onListening); socket.bind(0);
  });
  return socket;
}

/** HAP classic-camera RTP delegate. Camera.UI opens exactly one source session per HomeKit live session. */
export class HapCameraStreamDelegate implements CameraStreamingDelegate {
  readonly prepared = new Map<string, PreparedSession>();
  readonly running = new Map<string, RunningSession>();
  private readonly talkbackAvailable: boolean;
  constructor(private readonly host: CameraUiAdapter,
    readonly cameraId: string, readonly selected: SelectedCameraStream,
    private readonly report: (message: string, error?: Error, sessionId?: string) => void = () => undefined,
    private readonly transcoderFactory?: LiveAudioTranscoderFactory) {
    this.talkbackAvailable = selected.talkbackAvailable ?? (!!selected.source.backchannelAudioCodec && !selected.source.backchannelDisabled);
  }

  options(): CameraStreamingOptions {
    const fps = this.selected.inspection.fps?.value ?? 30;
    return { supportedCryptoSuites: [SRTP_AES_CM_128_HMAC_SHA1_80],
      video: { codec: { profiles: [0, 1, 2], levels: [0, 1, 2] },
        resolutions: [[this.selected.inspection.width!.value, this.selected.inspection.height!.value,
          Math.min(60, Math.max(1, Math.round(fps)))]] },
      audio: { codecs: [
        { type: 'AAC-eld', audioChannels: 1, bitrate: 0, samplerate: [16, 24] },
        { type: 'OPUS', audioChannels: 1, bitrate: 0, samplerate: [16, 24] },
      ], twoWayAudio: this.talkbackAvailable, comfort_noise: false } };
  }

  handleSnapshotRequest(request: { height: number; width: number }, callback: (error?: Error, buffer?: Buffer) => void): void {
    this.host.snapshotJpeg(this.cameraId, request.width, request.height).then(buffer => {
      if (!buffer?.length) callback(new Error('Camera.UI did not provide a JPEG snapshot'));
      else callback(undefined, buffer);
    }, error => callback(errorValue(error)));
  }

  prepareStream(request: PrepareStreamRequest, callback: (error?: Error, response?: PrepareStreamResponse) => void): void {
    void this.prepare(request).then(response => callback(undefined, response), error => callback(errorValue(error)));
  }

  private async prepare(request: PrepareStreamRequest): Promise<PrepareStreamResponse> {
    if (this.prepared.has(request.sessionID) || this.running.has(request.sessionID)) throw new Error('Duplicate HAP stream session ID');
    if (request.video.srtpCryptoSuite !== SRTP_AES_CM_128_HMAC_SHA1_80 ||
      request.audio.srtpCryptoSuite !== SRTP_AES_CM_128_HMAC_SHA1_80) throw new Error('HAP selected an unsupported SRTP suite');
    const family = request.addressVersion === 'ipv6' ? 'udp6' : 'udp4';
    const videoSocket = await bindUdp(family);
    const audioSocket = await bindUdp(family).catch(error => { videoSocket.close(); throw error; });
    const videoEndpoint = videoSocket.address(); const audioEndpoint = audioSocket.address();
    if (typeof videoEndpoint === 'string' || typeof audioEndpoint === 'string') {
      videoSocket.close(); audioSocket.close(); throw new Error('UDP endpoint allocation did not return socket addresses');
    }

    // HomeKit's prepare request contains controller-side key material. Use
    // independent accessory-to-controller keys and SSRCs for both RTP tracks.
    const videoKey = randomBytes(16); const videoSalt = randomBytes(14);
    const audioKey = randomBytes(16); const audioSalt = randomBytes(14);
    const video: OutgoingVideo = { socket: videoSocket, port: videoEndpoint.port,
      ssrc: randomBytes(4).readUInt32BE(0) || 1, srtp: new SrtpContext(videoKey, videoSalt) };
    const audio: OutgoingAudio = { socket: audioSocket, port: audioEndpoint.port,
      ssrc: randomBytes(4).readUInt32BE(0) || 1, srtp: new SrtpContext(audioKey, audioSalt) };
    if (this.talkbackAvailable && (!request.audio.srtp_key?.length || !request.audio.srtp_salt?.length)) {
      video.srtp.close(); audio.srtp.close(); videoSocket.close(); audioSocket.close();
      throw new Error('HomeKit microphone SRTP key material is missing');
    }
    this.prepared.set(request.sessionID, { address: request.targetAddress, videoTargetPort: request.video.port,
      audioTargetPort: request.audio.port, video, audio,
      ...(this.talkbackAvailable ? { microphoneSrtp: new SrtpContext(request.audio.srtp_key, request.audio.srtp_salt) } : {}) });
    const responseVideoKey = Buffer.from(videoKey); const responseVideoSalt = Buffer.from(videoSalt);
    const responseAudioKey = Buffer.from(audioKey); const responseAudioSalt = Buffer.from(audioSalt);
    videoKey.fill(0); videoSalt.fill(0); audioKey.fill(0); audioSalt.fill(0);
    return { video: { port: video.port, ssrc: video.ssrc, srtp_key: responseVideoKey, srtp_salt: responseVideoSalt },
      audio: { port: audio.port, ssrc: audio.ssrc, srtp_key: responseAudioKey, srtp_salt: responseAudioSalt } };
  }

  handleStreamRequest(request: StreamingRequest, callback: (error?: Error) => void): void {
    if (request.type === 'start') { void this.start(request, callback); return; }
    if (request.type === 'stop') {
      void this.stopSession(request.sessionID).then(() => callback(), error => callback(errorValue(error))); return;
    }
    callback();
  }

  private async start(request: Extract<StreamingRequest, { type: 'start' }>, callback: (error?: Error) => void): Promise<void> {
    const prepared = this.prepared.get(request.sessionID);
    if (!prepared) { callback(new Error('HAP stream was not prepared')); return; }
    const audioProfile = request.audio.codec === 'OPUS' ? 'OPUS' : request.audio.codec === 'AAC-eld' ? 'AAC_ELD' : undefined;
    const supportedAudio = request.audio.channel === 1 && request.audio.packet_time === 20 &&
      (audioProfile === 'OPUS' && [16, 24].includes(request.audio.sample_rate) || audioProfile === 'AAC_ELD' && request.audio.sample_rate === 24);
    if (!supportedAudio || !audioProfile) {
      const error = new Error('The negotiated HomeKit audio format is unsupported; available routes are Opus mono 16/24 kHz or AAC-ELD mono 24 kHz at 20 ms');
      this.report(error.message, error, request.sessionID); await this.stopSession(request.sessionID); callback(error); return;
    }
    this.report(`HomeKit negotiated ${audioProfile === 'OPUS' ? 'Opus 48 kHz RTP from Camera.UI PCMA 8 kHz' :
      'AAC-ELD 24 kHz/20 ms RTP from Camera.UI PCMA 8 kHz'}`, undefined, request.sessionID);
    if (request.video.width !== this.selected.inspection.width?.value || request.video.height !== this.selected.inspection.height?.value) {
      const error = new Error('The negotiated HAP dimensions do not match the probed Camera.UI source; refusing an implicit video resize');
      this.report(error.message, error); await this.stopSession(request.sessionID); callback(error); return;
    }
    const sourceUrl = this.selected.source.generateRTSPUrl({ video: true, audio: 'pcma', backchannel: this.talkbackAvailable, gop: true });
    const input = this.selected.source.createRtpSession(sourceUrl);
    const onTranscodedPacket = (packet: Buffer) => this.forwardRaw(packet, prepared.audio, prepared, request.audio.pt, request.sessionID);
    const onTranscodeError = (error: Error) => {
      this.report('HAP Opus audio transcoder failed', error, request.sessionID);
      void this.stopSession(request.sessionID).catch(cleanupError =>
        this.report('HAP Opus failure cleanup failed', errorValue(cleanupError), request.sessionID));
    };
    const audioTranscoder = this.transcoderFactory ? this.transcoderFactory(audioProfile, onTranscodedPacket, onTranscodeError) :
      audioProfile === 'OPUS'
        ? new OpusRtpTranscoder(await resolveCameraUiFfmpegPath(), onTranscodedPacket, onTranscodeError)
        : new AacEldRtpTranscoder(await resolveCameraUiFfmpegPath(), onTranscodedPacket, onTranscodeError);
    try { await audioTranscoder.start(prepared.audio.ssrc); }
    catch (error) { await audioTranscoder.close().catch(() => undefined); this.destroyTrack(prepared.video, request.sessionID);
      this.destroyTrack(prepared.audio, request.sessionID); this.prepared.delete(request.sessionID); callback(errorValue(error)); return; }
    const running: RunningSession = { ...prepared, input, subscriptions: [], audioTranscoder };
    running.subscriptions.push(input.onVideoRtp.subscribe(packet =>
      this.forward(packet, running.video, request.video.pt, running.address, running.videoTargetPort, request.sessionID)));
    running.subscriptions.push(input.onAudioRtp.subscribe(packet =>
      this.pushAudio(packet.payload, running.audioTranscoder, request.sessionID)));
    running.subscriptions.push(input.onError.subscribe(error => {
      this.report('Camera.UI RTP source failed during HAP live session', error, request.sessionID);
      void this.stopSession(request.sessionID).catch(stopError => this.report('HAP RTP cleanup failed', errorValue(stopError), request.sessionID));
    }));
    running.subscriptions.push(input.onEnded.subscribe(() => {
      if (!this.running.has(request.sessionID)) return;
      this.report('Camera.UI RTP source ended during HAP live session', new Error('Camera.UI RTP source ended unexpectedly'), request.sessionID);
      void this.stopSession(request.sessionID).catch(stopError => this.report('HAP RTP end cleanup failed', errorValue(stopError), request.sessionID));
    }));
    this.running.set(request.sessionID, running);
    try {
      await input.startStream({ video: { mtu: request.video.mtu,
        payloadType: request.video.pt, ssrc: running.video.ssrc }, audio: { codec: 'pcma', mtu: request.video.mtu,
        payloadType: 8, ssrc: 0, sampleRate: 8_000, channels: 1,
        frameDuration: request.audio.packet_time } });
      if (this.talkbackAvailable) {
        try {
          await input.startBackchannel({ decoderCodec: homeKitMicrophoneDecoder(request.audio.codec), payloadType: request.audio.pt,
            clockRate: request.audio.sample_rate * 1_000, channels: request.audio.channel });
          if (input.hasBackchannel === false) throw new Error('Camera.UI reported talkback audio, but this RTSP source has no sendonly track');
          const onMicrophone = (packet: Buffer, remote: RemoteInfo) => {
            if (!this.running.has(request.sessionID) || remote.address !== running.address) return;
            if (packet.length < 22 || packet[0]! >> 6 !== 2 || (packet[1]! & 0x7f) !== request.audio.pt) return;
            try {
              const clear = running.microphoneSrtp!.unprotect(packet);
              if ((clear[1]! & 0x7f) !== request.audio.pt) return;
              void input.sendAudioPacket(clear).catch(error => this.report('HomeKit microphone forwarding failed', errorValue(error), request.sessionID));
            } catch (error) { this.report('HomeKit microphone SRTP packet rejected', errorValue(error), request.sessionID); }
          };
          running.audio.socket.on('message', onMicrophone);
          running.subscriptions.push({ dispose: () => running.audio.socket.off('message', onMicrophone) });
        } catch (error) { this.report('HomeKit talkback unavailable for this RTSP session', errorValue(error), request.sessionID); }
      }
      this.prepared.delete(request.sessionID);
      callback();
    } catch (error) {
      await this.stopSession(request.sessionID).catch(cleanupError => this.report('HAP stream startup cleanup failed', errorValue(cleanupError)));
      callback(errorValue(error));
    }
  }

  private forward(packet: RtpPacket, track: OutgoingVideo | OutgoingAudio, payloadType: number, address: string, port: number, sessionId: string): void {
    try {
      const output = packet.clone();
      output.header.payloadType = payloadType;
      output.header.ssrc = track.ssrc;
      track.socket.send(track.srtp.protect(output.serialize()), port, address, error => {
        if (error) this.report('HAP RTP packet send failed', error, sessionId);
      });
    } catch (error) { this.report('HAP RTP packet protection failed', errorValue(error), sessionId); }
  }

  private pushAudio(payload: Buffer, transcoder: OpusRtpTranscoderPort, sessionId: string): void {
    try { transcoder.pushRtp(payload, 'PCMA'); }
    catch (error) { this.report('HAP Opus input audio failed', errorValue(error), sessionId); }
  }

  private forwardRaw(packet: Buffer, track: OutgoingAudio, session: PreparedSession, payloadType: number, sessionId: string): void {
    try {
      if (packet.length < 12 || packet[0]! >> 6 !== 2) throw new Error('Audio transcoder emitted an invalid RTP packet');
      const output = Buffer.from(packet);
      output[1] = (output[1]! & 0x80) | (payloadType & 0x7f);
      output.writeUInt32BE(track.ssrc >>> 0, 8);
      track.socket.send(track.srtp.protect(output), session.audioTargetPort, session.address, error => {
        if (error) this.report('HAP Opus SRTP send failed', error, sessionId);
      });
    } catch (error) { this.report('HAP Opus SRTP protection failed', errorValue(error), sessionId); }
  }

  async stopSession(sessionId: string): Promise<void> {
    const running = this.running.get(sessionId);
    const prepared = this.prepared.get(sessionId);
    this.running.delete(sessionId); this.prepared.delete(sessionId);
    if (running) {
      for (const subscription of running.subscriptions) {
        try { subscription.dispose(); } catch (error) { this.report('HAP RTP subscription cleanup failed', errorValue(error), sessionId); }
      }
      running.microphoneSrtp?.close();
      await running.audioTranscoder.close().catch(error => this.report('HAP Opus transcoder cleanup failed', errorValue(error), sessionId));
      try { await running.input.stop(); } finally { this.destroyTrack(running.video, sessionId); this.destroyTrack(running.audio, sessionId); }
    } else if (prepared) { prepared.microphoneSrtp?.close(); this.destroyTrack(prepared.video, sessionId); this.destroyTrack(prepared.audio, sessionId); }
  }

  async close(): Promise<void> {
    const ids = new Set([...this.running.keys(), ...this.prepared.keys()]);
    const results = await Promise.allSettled([...ids].map(id => this.stopSession(id)));
    for (const [index, result] of results.entries()) if (result.status === 'rejected') {
      this.report('HAP stream close failed', errorValue(result.reason), [...ids][index]);
    }
  }

  private destroyTrack(track: OutgoingVideo, sessionId: string): void {
    track.srtp.close();
    try { track.socket.close(); } catch (error) { this.report('HAP UDP socket close failed', errorValue(error), sessionId); }
  }
}

export const DYNAMIC_HOMEKIT_FPS = [30, 25, 20, 15] as const;

const HEVC_LADDER: ReadonlyArray<readonly [number, number]> = [
  [3840, 2160],
  [2560, 1440],
  [1920, 1080],
  [1280, 720],
  [640, 360],
];

function expandDynamicFps(pairs: ReadonlyArray<readonly [number, number]>): Array<[number, number, number]> {
  const seen = new Set<string>();
  const result: Array<[number, number, number]> = [];
  for (const [width, height] of pairs) {
    for (const fps of DYNAMIC_HOMEKIT_FPS) {
      const key = `${width}x${height}@${fps}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push([width, height, fps]);
    }
  }
  return result;
}

/** Build H.264 recording tuples supporting 15, 20, 25 and 30 fps dynamically for the active output size. */
export function buildH264RecordingResolutions(width: number, height: number): Array<[number, number, number]> {
  return expandDynamicFps([[width, height]]);
}

/** Build HEVC recording tuples stepping down from the camera's measured 4K/2K/1080p native size. */
export function buildHevcRecordingResolutions(maxWidth: number, maxHeight: number): Array<[number, number, number]> {
  const pairs: Array<readonly [number, number]> = [[maxWidth, maxHeight]];
  for (const [width, height] of HEVC_LADDER) {
    if (width <= maxWidth && height <= maxHeight && height >= 720) {
      pairs.push([width, height]);
    }
  }
  return expandDynamicFps(pairs);
}

/** Build HEVC streaming options stepping down from 4K/2K/1080p to 360p across dynamic FPS. */
export function buildHevcStreamingResolutions(maxWidth: number, maxHeight: number): Array<[number, number, number]> {
  const pairs: Array<readonly [number, number]> = [[maxWidth, maxHeight]];
  for (const [width, height] of HEVC_LADDER) {
    if (width <= maxWidth && height <= maxHeight) {
      pairs.push([width, height]);
    }
  }
  return expandDynamicFps(pairs);
}

export function makeCameraController(hap: HapRuntimeModule, delegate: CameraStreamingDelegate & { options(): CameraStreamingOptions }, hasMotion: boolean,
  recordingDelegate: CameraRecordingDelegate, recordingResolutions?: Array<[number, number, number]>): CameraController {
  const streamingOptions = delegate.options();
  return new hap.CameraController({ cameraStreamCount: 10, delegate, streamingOptions, sensors: { motion: hasMotion },
    recording: { delegate: recordingDelegate, options: {
      prebufferLength: 8_000,
      mediaContainerConfiguration: { type: 0, fragmentLength: 4_000 },
      video: { type: 0, parameters: { profiles: [1], levels: [0, 1, 2] }, resolutions: recordingResolutions ?? buildH264RecordingResolutions(1920, 1080) },
      audio: { codecs: [{ type: 0, audioChannels: 1, samplerate: [5] }] },
    } } });
}

/** Build the real HAP secure-video controller and connect both signaling/media delegates to it. */
export function makeSecureVideoController(hap: HapRuntimeModule, input: {
  sensorUuid: string; width: number; height: number;
  twoWayAudio?: boolean;
  tiers: SecureVideoControllerOptions['video']['tiers'];
  webrtc: SecureVideoControllerOptions['webrtc']['delegate'];
  rtp: SecureVideoControllerOptions['rtp']['delegate'];
  recordingDelegate: CameraRecordingDelegate;
  snapshot: NonNullable<SecureVideoControllerOptions['snapshot']>;
  recordingResolutions: Array<[number, number, number]>;
  ingest?: SecureVideoControllerOptions['ingest'];
}): SecureVideoController {
  if (!input.recordingResolutions.length) throw new Error('Secure Video HDS recording options are missing');
  return new hap.SecureVideoController({
    sensor: { uuid: input.sensorUuid, width: input.width, height: input.height, type: 1, intent: 1 },
    video: { codec: 2, payloadType: 99, tiers: input.tiers },
    audio: { payloadType: 111, twoWayAudio: input.twoWayAudio, tier: { identifier: 1, targetAverageBitrate: 24_000,
      sampleRate: 4 /* StreamTierAudioSampleRate.KHZ_48 */, bitDepth: 2 /* StreamTierAudioBitDepth.BITS_16 */, packetTime: 20, channels: 1 } },
    webrtc: { delegate: input.webrtc, maxSessions: 6 },
    rtp: { delegate: input.rtp },
    streamingDelegate: input.rtp as unknown as CameraStreamingDelegate,
    streamingOptions: {
      supportedCryptoSuites: [SRTP_AES_CM_128_HMAC_SHA1_80],
      video: {
        codec: { profiles: [0, 1, 2], levels: [0, 1, 2] },
        resolutions: buildHevcStreamingResolutions(input.width, input.height),
      },
      audio: {
        twoWayAudio: Boolean(input.twoWayAudio),
        codecs: [
          { type: 'AAC-eld', audioChannels: 1, bitrate: 0, samplerate: [16, 24] },
          { type: 'OPUS', audioChannels: 1, bitrate: 0, samplerate: [16, 24] },
        ],
        comfort_noise: false,
      },
    },
    recording: { delegate: input.recordingDelegate, options: {
      prebufferLength: 8_000,
      mediaContainerConfiguration: { type: 0, fragmentLength: 4_000 },
      video: { type: 0, parameters: { profiles: [1], levels: [0, 1, 2] }, resolutions: input.recordingResolutions },
      audio: { codecs: [{ type: 0, audioChannels: 1, samplerate: [5] }] },
    } },
    snapshot: input.snapshot,
    ...(input.ingest ? { ingest: input.ingest } : {}),
  } as unknown as SecureVideoControllerOptions);
}

export type PublishedCameraAccessory = Accessory;
