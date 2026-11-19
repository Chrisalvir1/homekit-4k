import type { Socket } from 'node:dgram';
import { randomBytes } from 'node:crypto';
import { h264RouteEndpoint } from './NetworkEndpoint.ts';
import { H264RtpContinuity } from './RtpContinuity.ts';
import type { CameraStreamingDelegate, CameraStreamingOptions, PrepareStreamRequest, PrepareStreamResponse, StreamingRequest } from '@homebridge/hap-nodejs';
import type { CameraUiAdapter } from '../camera-ui/CameraUiAdapter.ts';
import type { SelectedCameraStream } from '../accessories/HapCameraAccessory.ts';
import { SrtpContext } from '../hap/SrtpContext.ts';
import { safeError, type H264AudioRuntime } from './AudioRuntime.ts';
import { CameraUiNativeH264LiveSession, CameraUiTalkbackSession, H264LiveRtpSession, type H264LiveProfile, type H264LiveSession } from './LiveRtpSession.ts';
import { resolveH264VideoPlan } from './VideoProcessing.ts';

type Stats = { timestamp: number; at: number; packets: number; octets: number };
type Track = { socket: Socket; port: number; ssrc: number; crypto: SrtpContext; stats?: Stats; timeline: H264RtpContinuity; received: number };
type Session = { address: string; videoPort: number; audioPort: number; audioPt: number; video: Track; audio: Track;
  media?: H264LiveSession; talkback?: CameraUiTalkbackSession; audioSrtp?: { key: Buffer; salt: Buffer }; rtcp?: ReturnType<typeof setInterval>; cancelled: boolean;
  generation: number };
export type H264LiveFactory = (input: string, profile: H264LiveProfile, video: (packet: Buffer) => void,
  audio: (packet: Buffer) => void, failure: (error: Error) => void) => H264LiveSession;

export function h264SenderReport(track: { ssrc: number; stats: Stats }, clock: number, cname: string, now = Date.now()): Buffer {
  const sr = Buffer.alloc(28); sr[0] = 0x80; sr[1] = 200; sr.writeUInt16BE(6, 2); sr.writeUInt32BE(track.ssrc >>> 0, 4);
  sr.writeUInt32BE((Math.floor(now / 1000) + 2_208_988_800) >>> 0, 8);
  sr.writeUInt32BE(Math.floor((now % 1000) / 1000 * 2 ** 32) >>> 0, 12);
  sr.writeUInt32BE((track.stats.timestamp + Math.round(Math.max(0, now - track.stats.at) * clock / 1000)) >>> 0, 16);
  sr.writeUInt32BE(track.stats.packets >>> 0, 20); sr.writeUInt32BE(track.stats.octets >>> 0, 24);
  const name = Buffer.from(cname).subarray(0, 255); const size = Math.ceil((4 + 4 + 2 + name.length + 1) / 4) * 4;
  const sdes = Buffer.alloc(size); sdes[0] = 0x81; sdes[1] = 202; sdes.writeUInt16BE(size / 4 - 1, 2);
  sdes.writeUInt32BE(track.ssrc >>> 0, 4); sdes[8] = 1; sdes[9] = name.length; name.copy(sdes, 10);
  return Buffer.concat([sr, sdes]);
}

export class H264CameraStreamDelegate implements CameraStreamingDelegate {
  private readonly sessions = new Map<string, Session>();
  private readonly preparing = new Map<string, { abort: AbortController; done: Promise<PrepareStreamResponse> }>();
  private readonly stopping = new Map<string, Promise<void>>();
  private closing?: Promise<void>;
  private lastSnapshot?: Buffer;
  private controller?: { forceStopStreamingSession(sessionId: string): void };
  setController(controller: { forceStopStreamingSession(sessionId: string): void }): void {
    this.controller = controller;
  }
  constructor(private readonly host: CameraUiAdapter, readonly cameraId: string, readonly selected: SelectedCameraStream,
    private readonly report: (message: string, error?: Error, sessionId?: string) => void,
    private readonly runtime: H264AudioRuntime, private readonly factory?: H264LiveFactory,
    private readonly go2rtcStream?: string, private readonly directRtspUrl?: string) {}
  private videoPlan() {
    const width = this.selected.inspection.width?.value;
    const height = this.selected.inspection.height?.value;
    if (!Number.isInteger(width) || !Number.isInteger(height)) throw new Error('H.264 requires measured source dimensions');
    return this.selected.h264VideoPlan ?? resolveH264VideoPlan(width!, height!, this.runtime.h264VideoEncoder);
  }
  options(): CameraStreamingOptions {
    const fps = Math.min(30, Math.max(1, Math.round(this.selected.inspection.fps?.value ?? 15)));
    const width = this.selected.inspection.width?.value;
    const height = this.selected.inspection.height?.value;
    if (this.selected.inspection.codec?.value !== 'H264' ||
      !['PROBED', 'OBSERVED'].includes(this.selected.inspection.codec.provenance) ||
      !['PROBED', 'OBSERVED'].includes(this.selected.inspection.width?.provenance ?? '') ||
      !['PROBED', 'OBSERVED'].includes(this.selected.inspection.height?.provenance ?? '') ||
      !Number.isInteger(width) || !Number.isInteger(height) || width! <= 0 || height! <= 0) {
      throw new Error('H.264 passthrough requires a probed/observed source codec and resolution');
    }
    const plan = this.videoPlan();
    // Keep the same standard H.264 negotiation choices as Camera.UI's
    // HomeKit plugin. A single source-sized tuple differs from the known
    // working HAP implementation and may prevent some controllers choosing
    // a live-stream configuration. These are requested output modes, not
    // source measurements: start() retains this camera's measured video plan.
    const presets: Array<[number, number, number]> = [
      [320, 180, 30], [320, 240, 15], [320, 240, 30], [480, 270, 30], [480, 360, 30],
      [640, 360, 30], [640, 480, 30], [1280, 720, 30], [1280, 960, 30], [1920, 1080, 30],
    ];
    const resolutions: Array<[number, number, number]> = [[plan.outputWidth, plan.outputHeight, fps]];
    for (const preset of presets) {
      if (preset[0] <= plan.outputWidth && preset[1] <= plan.outputHeight &&
        !resolutions.some(value => value.every((part, index) => part === preset[index]))) resolutions.push(preset);
    }
    return {
      supportedCryptoSuites: [0],
      video: {
        codec: { profiles: [0], levels: [0, 1, 2] },
        resolutions,
      },
      audio: {
        comfort_noise: false,
        twoWayAudio: Boolean(
          (this.selected.talkbackAvailable || this.selected.source?.backchannelAudioCodec) &&
          !this.selected.source?.backchannelDisabled,
        ),
        codecs: [
          { type: 'OPUS' as const, audioChannels: 1, bitrate: 0 as const, samplerate: [8 as const, 16 as const, 24 as const] },
          ...(this.runtime.aacEld ? [{ type: 'AAC-eld' as const, audioChannels: 1, bitrate: 0 as const,
            samplerate: [24 as const] }] : []),
        ],
      },
    };
  }
  handleSnapshotRequest(request: { width: number; height: number }, callback: (error?: Error, buffer?: Buffer) => void): void {
    const fetchSnapshot = async (): Promise<Buffer> => {
      // 1. First attempt: go2rtc frame endpoint (instantaneous from memory, typically < 20ms)
      if (this.go2rtcStream) {
        try {
          const https = await import('node:https');
          const url = `https://127.0.0.1:2100/api/frame.jpeg?src=${encodeURIComponent(this.go2rtcStream)}`;
          const buf = await new Promise<Buffer>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('go2rtc snapshot timeout')), 1_500);
            https.get(url, { rejectUnauthorized: false, headers: { Authorization: `Basic ${Buffer.from('admin:admin').toString('base64')}` } }, res => {
              const chunks: Buffer[] = [];
              res.on('data', chunk => chunks.push(Buffer.from(chunk)));
              res.on('end', () => { clearTimeout(timer); resolve(Buffer.concat(chunks)); });
              res.on('error', err => { clearTimeout(timer); reject(err); });
            }).on('error', err => { clearTimeout(timer); reject(err); });
          });
          if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
            this.lastSnapshot = buf;
            this.report(`snapshot-go2rtc-success: ${buf.length} bytes`);
            return buf;
          }
        } catch (error) {
          this.report(`snapshot-go2rtc-fallback: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      // 2. Second attempt: Camera.UI cached snapshot
      try {
        const image = await Promise.race([
          this.host.snapshotJpeg(this.cameraId, request.width, request.height),
          new Promise<undefined>(resolve => setTimeout(resolve, 1_500)),
        ]);
        if (image && image.length >= 4 && image[0] === 0xff && image[1] === 0xd8) {
          this.lastSnapshot = image;
          this.report(`snapshot-cameraui-success: ${image.length} bytes`);
          return image;
        }
      } catch (error) {
        this.report(`snapshot-cameraui-fallback: ${error instanceof Error ? error.message : String(error)}`);
      }
      // 3. Third attempt: In-memory cached snapshot if available
      if (this.lastSnapshot) {
        this.report(`snapshot-cached-fallback: ${this.lastSnapshot.length} bytes`);
        return this.lastSnapshot;
      }
      // 4. Fourth attempt: FFmpeg 1-frame grab from go2rtc RTSP
      if (this.go2rtcStream && this.runtime.binary) {
        try {
          const { spawn } = await import('node:child_process');
          const ff = spawn(this.runtime.binary, [
            '-hide_banner', '-loglevel', 'error', '-rtsp_transport', 'tcp',
            '-i', `rtsp://admin:admin@127.0.0.1:2101/${this.go2rtcStream}`,
            '-vframes', '1', '-f', 'image2pipe', '-'
          ], { stdio: ['ignore', 'pipe', 'ignore'] });
          const chunks: Buffer[] = [];
          const buf = await new Promise<Buffer>((resolve, reject) => {
            const timer = setTimeout(() => { ff.kill('SIGKILL'); reject(new Error('ffmpeg snapshot timeout')); }, 2_000);
            ff.stdout.on('data', chunk => chunks.push(Buffer.from(chunk)));
            ff.once('close', code => {
              clearTimeout(timer);
              if (code === 0 && chunks.length > 0) resolve(Buffer.concat(chunks));
              else reject(new Error(`ffmpeg snapshot exited with ${code}`));
            });
            ff.once('error', err => { clearTimeout(timer); reject(err); });
          });
          if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
            this.lastSnapshot = buf;
            this.report(`snapshot-ffmpeg-success: ${buf.length} bytes`);
            return buf;
          }
        } catch (error) {
          this.report(`snapshot-ffmpeg-fallback: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (this.lastSnapshot) return this.lastSnapshot;
      throw new Error('No snapshot available from Camera.UI, go2rtc, or FFmpeg');
    };
    fetchSnapshot().then(image => callback(undefined, image), error => {
      if (this.lastSnapshot) {
        this.report('snapshot-cached-emergency', safeError(error));
        callback(undefined, this.lastSnapshot);
        return;
      }
      this.report('snapshot-failed', safeError(error));
      callback(safeError(error));
    });
  }
  prepareStream(request: PrepareStreamRequest, callback: (error?: Error, response?: PrepareStreamResponse) => void): void {
    const id = request.sessionID;
    if (this.closing || this.sessions.has(id) || this.preparing.has(id) || this.stopping.has(id)) {
      callback(new Error(this.closing ? 'H264 live delegate is closed' : 'Duplicate H264 live session'));
      return;
    }
    const abort = new AbortController();
    const done = Promise.resolve().then(() => this.prepare(request, abort.signal))
      .finally(() => { this.preparing.delete(id); });
    this.preparing.set(id, { abort, done });
    void done.then(response => {
      if (this.closing || this.stopping.has(id) || !this.sessions.has(id)) {
        callback(new Error('H264 live preparation cancelled'));
        return;
      }
      this.report('prepare-ready', undefined, request.sessionID);
      callback(undefined, response);
    }, error => {
      this.report('prepare-failed', safeError(error), request.sessionID);
      callback(safeError(error));
    });
  }

  private async prepare(request: PrepareStreamRequest, signal: AbortSignal): Promise<PrepareStreamResponse> {
    signal.throwIfAborted();
    if (this.closing) throw new Error('H264 live delegate is closed');
    if (request.audio.srtpCryptoSuite !== 0 || request.video.srtpCryptoSuite !== 0) throw new Error('Unsupported H264 SRTP suite');
    const sockets: Socket[] = [];
    const tracks: Track[] = []; const keys: Array<{ key: Buffer; salt: Buffer }> = [];
    const cleanTarget = request.targetAddress.startsWith('::ffff:') ? request.targetAddress.slice(7) : request.targetAddress;
    const targetAddress = cleanTarget;
    let localAddress: string | undefined;
    let addressOverride: string | undefined;
    try {
      for (let i = 0; i < 2; i++) {
        const endpoint = await h264RouteEndpoint(cleanTarget, i === 0 ? request.video.port : request.audio.port);
        const socket = endpoint.socket;
        sockets.push(socket);
        signal.throwIfAborted();
        localAddress = endpoint.address;
        // The HAP connection can arrive on a different local interface from
        // the route to the controller. Advertise the address the RTP socket
        // is actually bound to so HomeKit sends its return traffic there.
        addressOverride = endpoint.address;
        const address = socket.address();
        if (typeof address === 'string') throw new Error('Invalid H264 UDP endpoint');
        const key = randomBytes(16), salt = randomBytes(14);
        keys.push({ key, salt });
        const track: Track = { socket, port: address.port, ssrc: randomBytes(4).readUInt32BE(0) || 1, crypto: new SrtpContext(key, salt), timeline: new H264RtpContinuity(i === 0 ? 90_000 : 48_000), received: 0 };
        tracks.push(track);
        socket.on('error', error => { this.report('H264 UDP error', safeError(error), request.sessionID); void this.stopSession(request.sessionID); });
        socket.on('message', (data, remote) => {
          const remoteClean = remote.address.startsWith('::ffff:') ? remote.address.slice(7) : remote.address;
          if (remoteClean !== cleanTarget || data.length < 12) return;
          track.received++;
          if (track.received === 1) this.report(`h264-controller-udp-received: track=${i === 0 ? 'video' : 'audio'} bytes=${data.length}`, undefined, request.sessionID);
          const current = this.sessions.get(request.sessionID);
          if (i === 1 && current) {
            const ptByte = data.readUInt8(1);
            if (ptByte >= 192 && ptByte <= 223) return;
            const pt = ptByte & 127;
            const isRtp = (data[0]! >> 6) === 2 && (pt === current.audioPt || pt > 90 || pt === 0);
            if (isRtp) {
              try {
                if (current.talkback) {
                  current.talkback.sendAudio(data);
                } else if (!this.selected.talkbackRtspUrl) {
                  current.media?.sendAudioPacket?.(data);
                }
              } catch {
                // Ignore talkback send errors
              }
            }
          }
        });
      }
      const audioSrtp = request.audio.srtp_key && request.audio.srtp_salt
        ? { key: Buffer.from(request.audio.srtp_key), salt: Buffer.from(request.audio.srtp_salt) }
        : undefined;
      this.sessions.set(request.sessionID, { address: targetAddress, videoPort: request.video.port, audioPort: request.audio.port, audioPt: 110,
        video: tracks[0]!, audio: tracks[1]!, audioSrtp, cancelled: false, generation: 0 });
      this.report(`h264-route-prepared: source=${addressOverride ?? localAddress} target=${cleanTarget} videoPort=${request.video.port} audioPort=${request.audio.port}`, undefined, request.sessionID);
      return {
        addressOverride,
        video: { port: tracks[0]!.port, ssrc: tracks[0]!.ssrc, srtp_key: Buffer.from(keys[0]!.key), srtp_salt: Buffer.from(keys[0]!.salt) },
        audio: { port: tracks[1]!.port, ssrc: tracks[1]!.ssrc, srtp_key: Buffer.from(keys[1]!.key), srtp_salt: Buffer.from(keys[1]!.salt) }
      };
    } catch (error) {
      for (const track of tracks) track.crypto.close();
      for (const socket of sockets) { try { socket.close(); } catch { /* Already closed. */ } }
      throw error;
    }
    finally { for (const entry of keys) { entry.key.fill(0); entry.salt.fill(0); } }
  }
  handleStreamRequest(request: StreamingRequest, callback: (error?: Error) => void): void {
    if (request.type === 'stop') { void this.stopSession(request.sessionID).then(() => callback(), error => callback(safeError(error))); return; }
    if (request.type === 'reconfigure') {
      this.report(`stream-reconfigure: ${request.video.width}x${request.video.height} @ ${request.video.fps}fps maxBitrate=${request.video.max_bit_rate}kbps`, undefined, request.sessionID);
      const session = this.sessions.get(request.sessionID);
      if (session && !session.cancelled && session.media) {
        const plan = this.videoPlan();
        if (request.video.width !== plan.outputWidth || request.video.height !== plan.outputHeight) {
          this.report(`reconfigure-resolution-retained: request=${request.video.width}x${request.video.height} output=${plan.outputWidth}x${plan.outputHeight}; active session keeps negotiated H.264 output`, undefined, request.sessionID);
        } else {
          this.report(`reconfigure-resolution-retained: mode=${plan.mode}; output=${plan.outputWidth}x${plan.outputHeight}`, undefined, request.sessionID);
        }
      }
      callback();
      return;
    }
    if (request.type !== 'start') { callback(); return; }
    void this.start(request).then(() => {
      this.report('start-ready', undefined, request.sessionID);
      callback();
    }, error => {
      this.report('start-failed', safeError(error), request.sessionID);
      callback(safeError(error));
    });
  }
  private async start(request: Extract<StreamingRequest, { type: 'start' }>): Promise<void> {
    const session = this.sessions.get(request.sessionID);
    if (this.closing || this.stopping.has(request.sessionID) || !session || session.media) throw new Error('H264 session is not prepared or is already started');
    try {
      const codec = request.audio.codec === 'OPUS'
        ? 'OPUS'
        : (request.audio.codec === 'AAC-eld' || (request.audio.codec as string) === 'AAC_ELD')
          ? 'AAC_ELD'
          : undefined;
      const sampleRate = request.audio.sample_rate;
      if (!codec || (request.audio.channel !== 1 && request.audio.channel !== undefined) ||
        !(codec === 'OPUS' ? [8, 16, 24] : [24]).includes(sampleRate)) {
        throw new Error(`Unsupported negotiated H264 audio format: ${JSON.stringify(request.audio)}`);
      }
      const sourceWidth = this.selected.inspection.width?.value;
      const sourceHeight = this.selected.inspection.height?.value;
      const videoPlan = this.videoPlan();
      if (this.selected.inspection.codec?.value !== 'H264' ||
        !['PROBED', 'OBSERVED'].includes(this.selected.inspection.codec.provenance) ||
        !['PROBED', 'OBSERVED'].includes(this.selected.inspection.width?.provenance ?? '') ||
        !['PROBED', 'OBSERVED'].includes(this.selected.inspection.height?.provenance ?? '') ||
        !Number.isInteger(sourceWidth) || !Number.isInteger(sourceHeight) ||
        ![request.video.width, request.video.height].every(value => Number.isInteger(value) && value > 0) ||
        request.video.width > 1920 || request.video.height > 1080) {
        throw new Error(`H.264 HomeKit request ${request.video.width}x${request.video.height} is invalid or exceeds 1080p; selected output ${videoPlan.outputWidth}x${videoPlan.outputHeight}`);
      }
      if (!Number.isInteger(request.video.mtu) || request.video.mtu < 256 || request.video.mtu > 1500) throw new Error('Invalid negotiated RTP MTU');
      if (request.audio.max_bit_rate !== undefined && (!Number.isFinite(request.audio.max_bit_rate) || request.audio.max_bit_rate < 6)) throw new Error('Invalid negotiated audio bitrate');
      const videoOnly = codec === 'AAC_ELD' && !this.runtime.aacEld;
      if (videoOnly) this.report('h264-video-only: AAC-ELD encoder unavailable', undefined, request.sessionID);
      const profile: H264LiveProfile = { codec, videoOnly, sampleRate: sampleRate as 8 | 16 | 24, packetTime: request.audio.packet_time ?? 20,
        bitrateKbps: Math.min(64, request.audio.max_bit_rate ?? 48), variableBitrate: request.audio.bit_rate === 0,
        videoSsrc: session.video.ssrc, audioSsrc: session.audio.ssrc, videoPt: request.video.pt, audioPt: request.audio.pt, mtu: request.video.mtu,
        videoPlan, videoBitrateKbps: request.video.max_bit_rate ?? 2500, videoFps: request.video.fps };
      const audioClock = profile.codec === 'OPUS' ? 48_000 : profile.sampleRate * 1000;
      session.audio.timeline = new H264RtpContinuity(audioClock);
      session.audioPt = request.audio.pt;
      let isNative = false;
      const send = (packet: Buffer, track: Track, port: number, pt: number) => {
        if (session.cancelled || session.generation !== 0) return;
        const output = Buffer.from(packet);
        output[1] = (output[1]! & 0x80) | (pt & 0x7f);
        output.writeUInt16BE(track.timeline.nextSequence(packet.readUInt16BE(2)), 2);
        output.writeUInt32BE(track.ssrc, 8);
        const csrcBytes = (output[0]! & 15) * 4;
        let header = 12 + csrcBytes;
        if (output[0]! & 16) header += 4 + output.readUInt16BE(header + 2) * 4;
        if (header > output.length) throw new Error('Truncated outgoing H264 RTP header');
        const old = track.stats;
        track.stats = { timestamp: output.readUInt32BE(4), at: Date.now(), packets: (old?.packets ?? 0) + 1, octets: (old?.octets ?? 0) + output.length - header };
        track.socket.send(track.crypto.protect(output), port, session.address, error => {
          if (error) this.report('h264-udp-send-dropped', safeError(error), request.sessionID);
        });
      };
      const failure = (error: Error) => { this.report('H264 live media failed', safeError(error), request.sessionID); void this.stopSession(request.sessionID); };
      const useNative = !this.factory && profile.codec === 'OPUS' &&
        typeof this.selected.source?.createRtpSession === 'function';
      const input = this.directRtspUrl ?? (typeof this.selected.source?.generateRTSPUrl === 'function'
        ? this.selected.source.generateRTSPUrl({ video: true, audio: !videoOnly, backchannel: false, gop: true })
        : 'rtsp://127.0.0.1/stream');
      session.media = this.factory ? this.factory(input, profile,
        packet => send(packet, session.video, session.videoPort, profile.videoPt), packet => send(packet, session.audio, session.audioPort, profile.audioPt), failure)
        : useNative
          ? new CameraUiNativeH264LiveSession(this.selected.source, profile,
            packet => send(packet, session.video, session.videoPort, profile.videoPt), packet => send(packet, session.audio, session.audioPort, profile.audioPt), failure, this.directRtspUrl, session.audioSrtp)
          : new H264LiveRtpSession(this.runtime, input, profile, packet => send(packet, session.video, session.videoPort, profile.videoPt),
            packet => send(packet, session.audio, session.audioPort, profile.audioPt), failure);
      isNative = session.media instanceof CameraUiNativeH264LiveSession;
      const startTalkbackSession = () => {
        const canTalkback = Boolean(this.selected.talkbackAvailable || this.selected.source?.backchannelAudioCodec || this.selected.vimtagTalkUrlProvider) &&
          !this.selected.source?.backchannelDisabled &&
          (Boolean(this.selected.vimtagTalkUrlProvider) || this.selected.talkbackRtspUrl || typeof this.selected.source?.generateRTSPUrl === 'function' || typeof this.selected.source?.createRtpSession === 'function');
        if (session.talkback || !session.audioSrtp || !canTalkback) return;
        const mockAacTranscoderFactory = this.factory
          ? (_pt: number, _rate: number, onOpusRtp: (packet: Buffer) => void) => ({
            start: async () => undefined,
            pushClearRtp: (clear: Buffer) => onOpusRtp(clear),
            close: async () => undefined,
          })
          : undefined;
        const talkbackOptions = {
          ...(this.selected.acquireSpeakerForTalk ? { acquireSpeakerForTalk: this.selected.acquireSpeakerForTalk } : {}),
          ...(this.selected.talkbackRtspUrl ? { dedicatedRtspUrl: this.selected.talkbackRtspUrl } : {}),
          ...(this.selected.vimtagTalkUrlProvider ? { vimtagTalkUrlProvider: this.selected.vimtagTalkUrlProvider } : {}),
        };
        session.talkback = new CameraUiTalkbackSession(
          this.selected.source,
          (msg, err) => this.report(msg, err, request.sessionID),
          session.audioSrtp,
          this.runtime.binary,
          mockAacTranscoderFactory,
          Object.keys(talkbackOptions).length ? talkbackOptions : undefined,
        );
        void session.talkback.start(request.audio.pt, request.audio.sample_rate, codec);
      };
      startTalkbackSession();
      try {
        await session.media.start();
      } catch (mediaError) {
        if (session.media instanceof CameraUiNativeH264LiveSession) {
          this.report('Camera.UI native RTP session failed, falling back to FFmpeg RTP', safeError(mediaError), request.sessionID);
          try { await session.media.close(); } catch { /* ignore */ }
          isNative = false;
          session.media = new H264LiveRtpSession(this.runtime, input, profile,
            packet => send(packet, session.video, session.videoPort, profile.videoPt),
            packet => send(packet, session.audio, session.audioPort, profile.audioPt), failure);
          startTalkbackSession();
          await session.media.start();
        } else {
          throw mediaError;
        }
      }
      if (session.cancelled) throw new Error('H264 live startup cancelled');
      const cname = `h264-${randomBytes(8).toString('hex')}`;
      session.rtcp = setInterval(() => {
        for (const [track, port, clock] of [[session.video, session.videoPort, 90_000], [session.audio, session.audioPort, audioClock]] as const) {
          if (!track.stats || session.cancelled) continue;
          if (Date.now() - track.stats.at > 20_000) { failure(new Error('H264 live media stalled for 20 seconds')); break; }
          try { track.socket.send(track.crypto.protectRtcp(h264SenderReport({ ssrc: track.ssrc, stats: track.stats }, clock, cname)), port, session.address, error => {
            if (error) this.report('h264-rtcp-send-dropped', safeError(error), request.sessionID);
          }); }
          catch (error) { failure(safeError(error)); }
        }
      }, 1_000); session.rtcp.unref();
      isNative = session.media instanceof CameraUiNativeH264LiveSession;
      this.report(`HomeKit negotiated H264 live: audio=${codec} ${profile.sampleRate}kHz mono ${profile.bitrateKbps}kbps; requestedVideo=${request.video.width}x${request.video.height}; sourceVideo=${sourceWidth}x${sourceHeight}; outputVideo=${videoPlan.outputWidth}x${videoPlan.outputHeight}; videoMode=${videoPlan.mode}; videoEncoder=${videoPlan.encoder ?? 'none'}; transport=${isNative ? 'CAMERA_UI_RTP_PASSTHROUGH' : 'FFMPEG_RTP'}; videoReencode=${videoPlan.mode !== 'passthrough'} (target=${session.address})`, undefined, request.sessionID);
    } catch (error) { await this.stopSession(request.sessionID); throw safeError(error); }
  }
  stopSession(id: string): Promise<void> {
    const pending = this.stopping.get(id);
    if (pending) return pending;
    const stopping = Promise.resolve().then(() => this.stopSessionResources(id))
      .finally(() => { this.stopping.delete(id); });
    this.stopping.set(id, stopping);
    return stopping;
  }

  private async stopSessionResources(id: string): Promise<void> {
    const preparing = this.preparing.get(id);
    if (preparing) {
      preparing.abort.abort(new Error('H264 live preparation cancelled'));
      await preparing.done.catch(() => undefined);
    }
    const session = this.sessions.get(id); if (!session) return;
    this.sessions.delete(id); session.cancelled = true; if (session.rtcp) clearInterval(session.rtcp);
    this.report(`h264-session-stopped: videoPackets=${session.video.stats?.packets ?? 0} audioPackets=${session.audio.stats?.packets ?? 0} videoFeedback=${session.video.received} audioFeedback=${session.audio.received}`, undefined, id);
    if (session.talkback) this.report(`h264-talkback-summary: ${session.talkback.diagnosticSummary()}`, undefined, id);
    try {
      await Promise.allSettled([
        session.media?.close(),
        session.talkback?.close(),
      ]);
    }
    finally {
      session.audioSrtp?.key.fill(0);
      session.audioSrtp?.salt.fill(0);
      for (const track of [session.video, session.audio]) {
        track.crypto.close();
        try { track.socket.close(); } catch { /* Already closed. */ }
      }
      this.controller?.forceStopStreamingSession(id);
    }
  }
  close(): Promise<void> {
    this.closing ??= Promise.resolve().then(async () => {
      const ids = new Set([...this.preparing.keys(), ...this.sessions.keys(), ...this.stopping.keys()]);
      await Promise.all([...ids].map(id => this.stopSession(id)));
    });
    return this.closing;
  }
}
