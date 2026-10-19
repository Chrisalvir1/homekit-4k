import { createSocket, type Socket } from 'node:dgram';
import { randomBytes } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { CameraStreamingDelegate, CameraStreamingOptions, PrepareStreamRequest, PrepareStreamResponse, StreamingRequest } from '@homebridge/hap-nodejs';
import type { CameraUiAdapter } from '../camera-ui/CameraUiAdapter.ts';
import type { SelectedCameraStream } from '../accessories/HapCameraAccessory.ts';
import { SrtpContext } from '../hap/SrtpContext.ts';
import { safeError, type H264AudioRuntime } from './AudioRuntime.ts';
import { H264LiveRtpSession, type H264LiveProfile, type H264LiveSession } from './LiveRtpSession.ts';

type Stats = { timestamp: number; at: number; packets: number; octets: number };
type Track = { socket: Socket; port: number; ssrc: number; crypto: SrtpContext; stats?: Stats };
type Session = { address: string; videoPort: number; audioPort: number; video: Track; audio: Track;
  media?: H264LiveSession; rtcp?: ReturnType<typeof setInterval>; cancelled: boolean; profile?: H264LiveProfile;
  currentWidth?: number; currentHeight?: number };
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

function normalizeSourceAddress(family: 'udp4' | 'udp6', sourceAddress?: string): string | undefined {
  if (!sourceAddress) return undefined;
  if (sourceAddress.startsWith('::ffff:')) {
    const v4 = sourceAddress.slice(7);
    return family === 'udp4' ? v4 : sourceAddress;
  }
  if (family === 'udp6') return sourceAddress.split('%')[0];
  return sourceAddress;
}

async function bindUdp(family: 'udp4' | 'udp6', sourceAddress?: string): Promise<Socket> {
  const bindHost = normalizeSourceAddress(family, sourceAddress);
  const tryBind = async (host?: string): Promise<Socket> => {
    const socket = createSocket(family);
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => { socket.off('listening', onListening); try { socket.close(); } catch { /* ignore */ } reject(error); };
      const onListening = () => { socket.off('error', onError); resolve(); };
      socket.once('error', onError);
      socket.once('listening', onListening);
      if (host) socket.bind(0, host); else socket.bind(0);
    });
    return socket;
  };
  if (bindHost) {
    try { return await tryBind(bindHost); } catch { /* fall back to wildcard bind */ }
  }
  return tryBind();
}

export class H264CameraStreamDelegate implements CameraStreamingDelegate {
  private readonly sessions = new Map<string, Session>();
  private lastSnapshot?: Buffer;
  private controller?: { forceStopStreamingSession(sessionId: string): void };
  setController(controller: { forceStopStreamingSession(sessionId: string): void }): void {
    this.controller = controller;
  }
  constructor(private readonly host: CameraUiAdapter, readonly cameraId: string, readonly selected: SelectedCameraStream,
    private readonly report: (message: string, error?: Error, sessionId?: string) => void,
    private readonly runtime: H264AudioRuntime, private readonly factory?: H264LiveFactory,
    private readonly go2rtcStream?: string, private readonly directRtspUrl?: string) {}
  options(): CameraStreamingOptions {
    const fps = Math.min(30, Math.max(1, Math.round(this.selected.inspection.fps?.value ?? 30)));
    const resolutions: Array<[number, number, number]> = [
      [1920, 1080, fps],
      [1280, 720, 30],
      [640, 360, 30],
      [480, 270, 30],
      [320, 240, 30],
    ];
    return { supportedCryptoSuites: [0], video: { codec: { profiles: [0, 1, 2], levels: [0, 1, 2] },
      resolutions },
      audio: { comfort_noise: false, codecs: [
        ...(this.runtime.aacEld
          ? [{ type: 'AAC-eld' as const, audioChannels: 1, bitrate: 0 as const, samplerate: [16 as const, 24 as const] }]
          : []),
        { type: 'OPUS' as const, audioChannels: 1, bitrate: 0 as const, samplerate: [16 as const, 24 as const] },
      ] } };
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
    void this.prepare(request).then(response => {
      this.report('prepare-ready', undefined, request.sessionID);
      callback(undefined, response);
    }, error => {
      this.report('prepare-failed', safeError(error), request.sessionID);
      callback(safeError(error));
    });
  }

  private async prepare(request: PrepareStreamRequest): Promise<PrepareStreamResponse> {
    if (this.sessions.has(request.sessionID)) throw new Error('Duplicate H264 live session');
    if (request.audio.srtpCryptoSuite !== 0 || request.video.srtpCryptoSuite !== 0) throw new Error('Unsupported H264 SRTP suite');
    const tracks: Track[] = []; const keys: Array<{ key: Buffer; salt: Buffer }> = [];
    const cleanTarget = request.targetAddress.startsWith('::ffff:') ? request.targetAddress.slice(7) : request.targetAddress;
    const isV4 = isIPv4(cleanTarget);
    const family: 'udp4' | 'udp6' = isV4 ? 'udp4' : (request.addressVersion === 'ipv6' ? 'udp6' : 'udp4');
    const targetAddress = cleanTarget;
    try {
      for (let i = 0; i < 2; i++) {
        const socket = await bindUdp(family, request.sourceAddress);
        const address = socket.address();
        if (typeof address === 'string') throw new Error('Invalid H264 UDP endpoint');
        const key = randomBytes(16), salt = randomBytes(14);
        keys.push({ key, salt });
        const track: Track = { socket, port: address.port, ssrc: randomBytes(4).readUInt32BE(0) || 1, crypto: new SrtpContext(key, salt) };
        tracks.push(track);
        socket.on('error', error => { this.report('H264 UDP error', safeError(error), request.sessionID); void this.stopSession(request.sessionID); });
        socket.on('message', () => { /* drain incoming RTCP from controller */ });
      }
      this.sessions.set(request.sessionID, { address: targetAddress, videoPort: request.video.port, audioPort: request.audio.port,
        video: tracks[0]!, audio: tracks[1]!, cancelled: false });
      let addressOverride = normalizeSourceAddress(family, request.sourceAddress);
      if (!cleanTarget.startsWith('127.') && cleanTarget !== '::1') {
        if (!addressOverride || addressOverride === '0.0.0.0' || addressOverride.startsWith('127.') || addressOverride === '::1') {
          const ifaces = networkInterfaces();
          for (const name of Object.keys(ifaces)) {
            const found = ifaces[name]?.find(e => (family === 'udp4' ? e.family === 'IPv4' : e.family === 'IPv6') && !e.internal);
            if (found) { addressOverride = found.address; break; }
          }
        }
      }
      addressOverride ??= request.sourceAddress;
      return {
        addressOverride,
        video: { port: tracks[0]!.port, ssrc: tracks[0]!.ssrc, srtp_key: Buffer.from(keys[0]!.key), srtp_salt: Buffer.from(keys[0]!.salt) },
        audio: { port: tracks[1]!.port, ssrc: tracks[1]!.ssrc, srtp_key: Buffer.from(keys[1]!.key), srtp_salt: Buffer.from(keys[1]!.salt) }
      };
    } catch (error) { for (const track of tracks) { track.crypto.close(); try { track.socket.close(); } catch { /* Not bound. */ } } throw error; }
    finally { for (const entry of keys) { entry.key.fill(0); entry.salt.fill(0); } }
  }
  handleStreamRequest(request: StreamingRequest, callback: (error?: Error) => void): void {
    if (request.type === 'stop') { void this.stopSession(request.sessionID).then(() => callback(), error => callback(safeError(error))); return; }
    if (request.type === 'reconfigure') {
      this.report(`stream-reconfigure: ${request.video.width}x${request.video.height} @ ${request.video.fps}fps maxBitrate=${request.video.max_bit_rate}kbps`, undefined, request.sessionID);
      const session = this.sessions.get(request.sessionID);
      if (session && !session.cancelled && session.profile) {
        session.profile = {
          ...session.profile,
          width: request.video.width,
          height: request.video.height,
          fps: request.video.fps,
          maxBitrateKbps: request.video.max_bit_rate,
        };
        void this.reconfigureMedia(session, request.sessionID);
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
  private async reconfigureMedia(session: Session, sessionId: string): Promise<void> {
    if (session.cancelled || !session.profile) return;
    try {
      const profile = session.profile;
      const oldMedia = session.media;
      // If resolution is unchanged, bitrate/framerate adjustments do not require restarting FFmpeg
      if (oldMedia && profile.width === session.currentWidth && profile.height === session.currentHeight) {
        this.report(`reconfigure-bitrate-only: ${profile.maxBitrateKbps}kbps`, undefined, sessionId);
        return;
      }
      session.currentWidth = profile.width;
      session.currentHeight = profile.height;

      const send = (packet: Buffer, track: Track, port: number, pt: number) => {
        if (session.cancelled) return;
        const output = Buffer.from(packet); output[1] = (output[1]! & 0x80) | pt; output.writeUInt32BE(track.ssrc, 8);
        const csrcBytes = (output[0]! & 15) * 4;
        let header = 12 + csrcBytes;
        if (output[0]! & 16) header += 4 + output.readUInt16BE(header + 2) * 4;
        if (header > output.length) return;
        const old = track.stats;
        track.stats = { timestamp: output.readUInt32BE(4), at: Date.now(), packets: (old?.packets ?? 0) + 1, octets: (old?.octets ?? 0) + output.length - header };
        track.socket.send(track.crypto.protect(output), port, session.address, error => {
          if (error) this.report('h264-udp-send-dropped', safeError(error), sessionId);
        });
      };
      const failure = (error: Error) => { this.report('H264 live media failed', safeError(error), sessionId); void this.stopSession(sessionId); };
      const input = this.directRtspUrl ?? this.selected.source.generateRTSPUrl({ video: true, audio: true, backchannel: false, gop: true });
      const newMedia = this.factory ? this.factory(input, profile,
        packet => send(packet, session.video, session.videoPort, profile.videoPt),
        packet => send(packet, session.audio, session.audioPort, profile.audioPt), failure)
        : new H264LiveRtpSession(this.runtime, input, profile,
          packet => send(packet, session.video, session.videoPort, profile.videoPt),
          packet => send(packet, session.audio, session.audioPort, profile.audioPt), failure);
      await newMedia.start();
      session.media = newMedia;
      if (oldMedia) {
        void oldMedia.close().catch(() => undefined);
      }
      this.report(`reconfigure-started: ${profile.width}x${profile.height} @ ${profile.fps}fps maxBitrate=${profile.maxBitrateKbps}kbps`, undefined, sessionId);
    } catch (error) {
      this.report('reconfigure-failed', safeError(error), sessionId);
    }
  }
  private async start(request: Extract<StreamingRequest, { type: 'start' }>): Promise<void> {
    const session = this.sessions.get(request.sessionID); if (!session || session.media) throw new Error('H264 session is not prepared or is already started');
    try {
      const codec = request.audio.codec === 'OPUS' ? 'OPUS' : (request.audio.codec === 'AAC-eld' || (request.audio.codec as string) === 'AAC_ELD') && this.runtime.aacEld ? 'AAC_ELD' : undefined;
      const sampleRate = request.audio.sample_rate;
      if (!codec || (request.audio.channel !== 1 && request.audio.channel !== undefined) ||
        ![16, 24].includes(sampleRate)) throw new Error(`Unsupported negotiated H264 audio format: ${JSON.stringify(request.audio)}`);
      if (request.video.width > 3840 || request.video.height > 2160) {
        throw new Error('H264 source cannot satisfy a resolution higher than 4K');
      }
      if (!Number.isInteger(request.video.mtu) || request.video.mtu < 256 || request.video.mtu > 1500) throw new Error('Invalid negotiated RTP MTU');
      if (request.audio.max_bit_rate !== undefined && (!Number.isFinite(request.audio.max_bit_rate) || request.audio.max_bit_rate < 6)) throw new Error('Invalid negotiated audio bitrate');
      const profile: H264LiveProfile = { codec, sampleRate: sampleRate as 16 | 24, packetTime: request.audio.packet_time ?? 20,
        bitrateKbps: Math.min(64, request.audio.max_bit_rate ?? 48), variableBitrate: request.audio.bit_rate === 0,
        videoSsrc: session.video.ssrc, audioSsrc: session.audio.ssrc, videoPt: request.video.pt, audioPt: request.audio.pt, mtu: request.video.mtu,
        transcodeVideo: true, h264VideoToolbox: this.runtime.h264VideoToolbox,
        fps: request.video.fps, maxBitrateKbps: request.video.max_bit_rate,
        width: request.video.width, height: request.video.height };
      session.profile = profile;
      session.currentWidth = request.video.width;
      session.currentHeight = request.video.height;
      let resolveReady!: () => void;
      const ready = new Promise<void>(resolve => { resolveReady = resolve; });
      const send = (packet: Buffer, track: Track, port: number, pt: number) => {
        if (session.cancelled) return;
        const output = Buffer.from(packet); output[1] = (output[1]! & 0x80) | pt; output.writeUInt32BE(track.ssrc, 8);
        const csrcBytes = (output[0]! & 15) * 4;
        let header = 12 + csrcBytes;
        if (output[0]! & 16) header += 4 + output.readUInt16BE(header + 2) * 4;
        if (header > output.length) throw new Error('Truncated outgoing H264 RTP header');
        const old = track.stats;
        track.stats = { timestamp: output.readUInt32BE(4), at: Date.now(), packets: (old?.packets ?? 0) + 1, octets: (old?.octets ?? 0) + output.length - header };
        track.socket.send(track.crypto.protect(output), port, session.address, error => {
          if (error) this.report('h264-udp-send-dropped', safeError(error), request.sessionID);
        });
        if (session.video.stats || session.audio.stats) resolveReady();
      };
      const failure = (error: Error) => { this.report('H264 live media failed', safeError(error), request.sessionID); void this.stopSession(request.sessionID); };
      const input = this.directRtspUrl ?? this.selected.source.generateRTSPUrl({ video: true, audio: true, backchannel: false, gop: true });
      session.media = this.factory ? this.factory(input, profile,
        packet => send(packet, session.video, session.videoPort, profile.videoPt), packet => send(packet, session.audio, session.audioPort, profile.audioPt), failure)
        : new H264LiveRtpSession(this.runtime, input, profile, packet => send(packet, session.video, session.videoPort, profile.videoPt),
          packet => send(packet, session.audio, session.audioPort, profile.audioPt), failure);
      await session.media.start();
      const readyTimeout = setTimeout(() => resolveReady(), 1_500);
      await ready;
      clearTimeout(readyTimeout);
      const watchdog = setTimeout(() => {
        if (!session.video.stats && !session.audio.stats && !session.cancelled) {
          failure(new Error('H264 live produced no complete video/audio output within 20 seconds'));
        }
      }, 20_000);
      watchdog.unref();
      if (session.cancelled) throw new Error('H264 live startup cancelled');
      const cname = `h264-${randomBytes(8).toString('hex')}`;
      session.rtcp = setInterval(() => {
        for (const [track, port, clock] of [[session.video, session.videoPort, 90_000], [session.audio, session.audioPort, codec === 'OPUS' ? 48_000 : profile.sampleRate * 1000]] as const) {
          if (!track.stats || session.cancelled) continue;
          if (Date.now() - track.stats.at > 20_000) { failure(new Error('H264 live media stalled for 20 seconds')); break; }
          try { track.socket.send(track.crypto.protectRtcp(h264SenderReport({ ssrc: track.ssrc, stats: track.stats }, clock, cname)), port, session.address, error => {
            if (error) this.report('h264-rtcp-send-dropped', safeError(error), request.sessionID);
          }); }
          catch (error) { failure(safeError(error)); }
        }
      }, 1_000); session.rtcp.unref();
      this.report(`HomeKit negotiated H264 live: audio=${codec} ${profile.sampleRate}kHz mono ${profile.bitrateKbps}kbps; video=${request.video.width}x${request.video.height} @ ${request.video.fps}fps maxBitrate=${request.video.max_bit_rate}kbps mtu=${request.video.mtu} (target=${session.address})`, undefined, request.sessionID);
    } catch (error) { await this.stopSession(request.sessionID); throw safeError(error); }
  }
  async stopSession(id: string): Promise<void> {
    const session = this.sessions.get(id); if (!session) return;
    this.sessions.delete(id); session.cancelled = true; if (session.rtcp) clearInterval(session.rtcp);
    try { await session.media?.close(); }
    finally {
      for (const track of [session.video, session.audio]) {
        track.crypto.close();
        try { track.socket.close(); } catch { /* Already closed. */ }
      }
      this.controller?.forceStopStreamingSession(id);
    }
  }
  async close(): Promise<void> { await Promise.all([...this.sessions.keys()].map(id => this.stopSession(id))); }
}
