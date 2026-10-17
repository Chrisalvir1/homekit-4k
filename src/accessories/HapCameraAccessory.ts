import { createSocket } from 'node:dgram';
import { randomBytes } from 'node:crypto';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import type { Accessory, CameraController, CameraStreamingDelegate, CameraStreamingOptions, PrepareStreamRequest,
  PrepareStreamResponse, StreamingRequest, SRTPCryptoSuites } from '@homebridge/hap-nodejs';
import type { HapRuntimeModule } from '../hap/HapAdapter.ts';
import { SrtpContext } from '../hap/SrtpContext.ts';
import type { CameraUiAdapter } from '../camera-ui/CameraUiAdapter.ts';
import type { VideoSourceInspection } from '../types/media.ts';

// hap-nodejs declares these as const enums, so use their wire values instead
// of attempting runtime access through the type-only declaration.
const SRTP_AES_CM_128_HMAC_SHA1_80 = 0 as SRTPCryptoSuites;

export interface SelectedCameraStream {
  source: CameraDeviceSource;
  inspection: VideoSourceInspection;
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
type PreparedSession = { address: string; videoTargetPort: number; audioTargetPort: number; video: OutgoingVideo; audio: OutgoingAudio };
type RunningSession = PreparedSession & { input: RtpSession; subscriptions: Array<{ dispose(): void }> };

function errorValue(error: unknown): Error { return error instanceof Error ? error : new Error(String(error)); }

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
  constructor(private readonly host: CameraUiAdapter,
    readonly cameraId: string, readonly selected: SelectedCameraStream,
    private readonly report: (message: string, error?: Error, sessionId?: string) => void = () => undefined) {}

  options(): CameraStreamingOptions {
    const fps = this.selected.inspection.fps?.value ?? 30;
    // Camera.UI converts the selected source audio to G.711 A-law (PCMA) at
    // 8 kHz for HomeKit. AAC input metadata is not itself proof of a live route.
    return { supportedCryptoSuites: [SRTP_AES_CM_128_HMAC_SHA1_80],
      video: { codec: { profiles: [0, 1, 2], levels: [0, 1, 2] },
        resolutions: [[this.selected.inspection.width!.value, this.selected.inspection.height!.value,
          Math.min(60, Math.max(1, Math.round(fps)))]] },
      audio: { codecs: [{ type: 'PCMA', audioChannels: 1, bitrate: 0, samplerate: 8 }], comfort_noise: false } };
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
    this.prepared.set(request.sessionID, { address: request.targetAddress, videoTargetPort: request.video.port,
      audioTargetPort: request.audio.port, video, audio });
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
    if (request.audio.codec !== 'PCMA' || request.audio.sample_rate !== 8 || request.audio.channel !== 1 || request.audio.packet_time <= 0) {
      const error = new Error('The negotiated HomeKit audio format is not the supported PCMA 8 kHz mono route');
      this.report(error.message, error, request.sessionID); await this.stopSession(request.sessionID); callback(error); return;
    }
    if (request.video.width !== this.selected.inspection.width?.value || request.video.height !== this.selected.inspection.height?.value) {
      const error = new Error('The negotiated HAP dimensions do not match the probed Camera.UI source; refusing an implicit video resize');
      this.report(error.message, error); await this.stopSession(request.sessionID); callback(error); return;
    }
    const sourceUrl = this.selected.source.generateRTSPUrl({ video: true, audio: true, backchannel: false, gop: true });
    const input = this.selected.source.createRtpSession(sourceUrl);
    const running: RunningSession = { ...prepared, input, subscriptions: [] };
    running.subscriptions.push(input.onVideoRtp.subscribe(packet =>
      this.forward(packet, running.video, request.video.pt, running.address, running.videoTargetPort, request.sessionID)));
    running.subscriptions.push(input.onAudioRtp.subscribe(packet =>
      this.forward(packet, running.audio, request.audio.pt, running.address, running.audioTargetPort, request.sessionID)));
    running.subscriptions.push(input.onError.subscribe(error => {
      this.report('Camera.UI RTP source failed during HAP live session', error, request.sessionID);
      void this.stopSession(request.sessionID).catch(stopError => this.report('HAP RTP cleanup failed', errorValue(stopError), request.sessionID));
    }));
    this.running.set(request.sessionID, running);
    try {
      await input.startStream({ video: { codec: 'h264', mtu: request.video.mtu,
        payloadType: request.video.pt, ssrc: running.video.ssrc }, audio: { codec: 'pcma', mtu: request.video.mtu,
        payloadType: request.audio.pt, ssrc: running.audio.ssrc, sampleRate: 8_000, channels: 1,
        frameDuration: request.audio.packet_time } });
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

  async stopSession(sessionId: string): Promise<void> {
    const running = this.running.get(sessionId);
    const prepared = this.prepared.get(sessionId);
    this.running.delete(sessionId); this.prepared.delete(sessionId);
    if (running) {
      for (const subscription of running.subscriptions) {
        try { subscription.dispose(); } catch (error) { this.report('HAP RTP subscription cleanup failed', errorValue(error), sessionId); }
      }
      try { await running.input.stop(); } finally { this.destroyTrack(running.video, sessionId); this.destroyTrack(running.audio, sessionId); }
    } else if (prepared) { this.destroyTrack(prepared.video, sessionId); this.destroyTrack(prepared.audio, sessionId); }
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

export function makeCameraController(hap: HapRuntimeModule, delegate: HapCameraStreamDelegate, hasMotion: boolean): CameraController {
  return new hap.CameraController({ cameraStreamCount: 2, delegate, streamingOptions: delegate.options(), sensors: { motion: hasMotion } });
}

export type PublishedCameraAccessory = Accessory;
