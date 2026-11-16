import { createHash } from 'node:crypto';
import net from 'node:net';

export type BackchannelWireCodec = 'opus' | 'pcma' | 'pcmu' | 'aac';

export interface BackchannelTrackInfo {
  codec: BackchannelWireCodec;
  payloadType: number;
  clockRate: number;
  channels: number;
  controlUri: string;
}

export interface Go2RtcBackchannelClientOptions {
  acceptTrack?: (track: BackchannelTrackInfo) => boolean;
  connectTimeoutMs?: number;
  onDiagnostic?: (stage: string, message: string, details?: Record<string, unknown>) => void;
}

interface RtspResponse {
  statusCode: number;
  statusLine: string;
  headers: Record<string, string>;
  body: string;
}

interface DigestChallenge {
  realm: string;
  nonce: string;
  qop?: string;
  opaque?: string;
}

const CODEC_PREFERENCE: readonly BackchannelWireCodec[] = ['opus', 'pcma', 'pcmu', 'aac'];

function normalizeWireCodec(name: string): BackchannelWireCodec | undefined {
  const lower = name.trim().toLowerCase();
  if (lower === 'opus') return 'opus';
  if (lower === 'pcma') return 'pcma';
  if (lower === 'pcmu') return 'pcmu';
  if (lower === 'aac' || lower === 'mpeg4-generic') return 'aac';
  return undefined;
}

/**
 * Parses the SDP returned by `DESCRIBE` and selects the preferred `a=sendonly`
 * audio backchannel track (`opus` > `pcma` > `pcmu`).
 */
export function parseBackchannelTrackFromSdp(sdp: string, acceptTrack?: (track: BackchannelTrackInfo) => boolean): BackchannelTrackInfo | undefined {
  const sections = sdp.split(/\r?\n(?=m=)/);
  for (const section of sections) {
    const lines = section.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const mediaLine = lines[0];
    if (!mediaLine?.startsWith('m=audio ')) continue;
    const isBackchannel = lines.some(line => {
      const l = line.toLowerCase();
      return l === 'a=sendonly' || l === 'a=sendrecv';
    });
    if (!isBackchannel) continue;

    const mediaParts = mediaLine.split(/\s+/);
    const offeredPts = mediaParts.slice(3).map(Number).filter(pt => Number.isInteger(pt) && pt >= 0 && pt <= 127);
    if (!offeredPts.length) continue;

    const rtpmap = new Map<number, { codec: BackchannelWireCodec; clockRate: number; channels: number }>();
    let controlUri = '';
    for (const line of lines) {
      if (line.startsWith('a=control:')) {
        controlUri = line.slice('a=control:'.length).trim();
        continue;
      }
      const match = /^a=rtpmap:(\d+)\s+([^/\s]+)\/(\d+)(?:\/(\d+))?/i.exec(line);
      if (!match) continue;
      const pt = Number(match[1]);
      const codec = normalizeWireCodec(match[2] ?? '');
      const clockRate = Number(match[3]);
      const channels = match[4] ? Number(match[4]) : 1;
      if (codec && Number.isFinite(clockRate) && clockRate > 0) {
        rtpmap.set(pt, { codec, clockRate, channels: Math.max(1, channels) });
      }
    }

    // Populate RFC 3551 static payload defaults if server omitted a=rtpmap.
    if (!rtpmap.has(0) && offeredPts.includes(0)) rtpmap.set(0, { codec: 'pcmu', clockRate: 8_000, channels: 1 });
    if (!rtpmap.has(8) && offeredPts.includes(8)) rtpmap.set(8, { codec: 'pcma', clockRate: 8_000, channels: 1 });

    for (const preferred of CODEC_PREFERENCE) {
      for (const pt of offeredPts) {
        const mapped = rtpmap.get(pt);
        if (mapped && mapped.codec === preferred) {
          const track = {
            codec: mapped.codec,
            payloadType: pt,
            clockRate: mapped.clockRate,
            channels: mapped.channels,
            controlUri,
          };
          if (!acceptTrack || acceptTrack(track)) return track;
        }
      }
    }
  }
  return undefined;
}

/**
 * Resolves a track `a=control:` URI against `Content-Base` or the base RTSP URL
 * without leaking query string parameters into relative track paths.
 */
export function resolveRtspTrackUrl(baseRtspUrl: string, controlUri: string, contentBase?: string): string {
  if (/^rtsps?:\/\//i.test(controlUri)) return controlUri;
  const parsed = new URL(contentBase || baseRtspUrl);
  parsed.username = '';
  parsed.password = '';
  const originAndPath = `${parsed.origin}${parsed.pathname}`;
  if (!controlUri || controlUri === '*') return originAndPath;
  return `${originAndPath.replace(/\/+$/, '')}/${controlUri.replace(/^\/+/, '')}`;
}

function md5Hex(value: string): string {
  return createHash('md5').update(value).digest('hex');
}

function parseDigestChallenge(headerValue: string): DigestChallenge | undefined {
  if (!/^Digest\s+/i.test(headerValue)) return undefined;
  const extract = (key: string): string | undefined => {
    const quoted = new RegExp(`${key}="([^"]*)"`, 'i').exec(headerValue);
    if (quoted) return quoted[1];
    const bare = new RegExp(`${key}=([^,\\s]+)`, 'i').exec(headerValue);
    return bare?.[1];
  };
  const realm = extract('realm');
  const nonce = extract('nonce');
  if (!realm || !nonce) return undefined;
  return { realm, nonce, qop: extract('qop'), opaque: extract('opaque') };
}

function parseRtspResponseHeaders(rawHeader: string): { statusCode: number; statusLine: string; headers: Record<string, string> } {
  const lines = rawHeader.split(/\r?\n/);
  const statusLine = lines[0] ?? '';
  const statusMatch = /^RTSP\/\d\.\d\s+(\d{3})/i.exec(statusLine);
  const statusCode = statusMatch ? Number(statusMatch[1]) : 0;
  const headers: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    headers[key] = val;
  }
  return { statusCode, statusLine, headers };
}

/**
 * Lightweight RTSP-over-TCP interleaved client dedicated to sending
 * `a=sendonly` backchannel RTP packets directly to go2rtc / Camera.UI.
 */
export class Go2RtcBackchannelClient {
  private socket?: net.Socket;
  private closed = false;
  private cseq = 1;
  private rxBuffer: Buffer = Buffer.alloc(0);
  private pendingWaiter?: { resolve: (res: RtspResponse) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> };
  private keepaliveTimer?: ReturnType<typeof setInterval>;
  private sessionId = '';
  private rtpChannel = 0;
  private trackInfo?: BackchannelTrackInfo;
  private readonly username: string;
  private readonly password: string;
  private readonly cleanUrl: string;
  private readonly host: string;
  private readonly port: number;
  private digestChallenge?: DigestChallenge;
  private digestNc = 0;
  private packetsSent = 0;

  constructor(
    rtspUrl: string,
    private readonly options: Go2RtcBackchannelClientOptions = {},
  ) {
    const parsed = new URL(rtspUrl);
    if (parsed.protocol !== 'rtsp:') {
      throw new Error(`Unsupported backchannel RTSP protocol: ${parsed.protocol}`);
    }
    this.username = decodeURIComponent(parsed.username);
    this.password = decodeURIComponent(parsed.password);
    this.host = parsed.hostname;
    this.port = parsed.port ? Number(parsed.port) : 554;
    parsed.username = '';
    parsed.password = '';
    this.cleanUrl = parsed.toString();
  }

  get negotiatedTrack(): BackchannelTrackInfo | undefined {
    return this.trackInfo;
  }

  get interleavedRtpChannel(): number {
    return this.rtpChannel;
  }

  get sentPacketCount(): number {
    return this.packetsSent;
  }

  /**
   * Connects to go2rtc RTSP, locates `a=sendonly`, runs `SETUP` + `PLAY`,
   * and returns the negotiated backchannel track (or `undefined` when the
   * server confirms no `a=sendonly` track exists).
   */
  async start(): Promise<BackchannelTrackInfo | undefined> {
    if (this.closed) throw new Error('Backchannel client already stopped');
    const timeoutMs = this.options.connectTimeoutMs ?? 3_500;
    const sock = net.connect(this.port, this.host);
    this.socket = sock;

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new Error(`RTSP backchannel connect timeout after ${timeoutMs}ms`));
      }, timeoutMs);
      sock.once('connect', () => { clearTimeout(timer); resolve(); });
      sock.once('error', err => { clearTimeout(timer); reject(err); });
    });

    sock.on('data', chunk => this.handleIncomingChunk(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    sock.on('error', err => this.rejectPending(err instanceof Error ? err : new Error(String(err))));
    sock.on('close', () => this.rejectPending(new Error('RTSP backchannel socket closed')));

    let describeRes = await this.sendAuthorizedRequest('DESCRIBE', this.cleanUrl, {
      Accept: 'application/sdp',
      Require: 'www.onvif.org/ver20/backchannel',
    }, timeoutMs);
    if (describeRes.statusCode === 551) {
      describeRes = await this.sendAuthorizedRequest('DESCRIBE', this.cleanUrl, {
        Accept: 'application/sdp',
      }, timeoutMs);
    }
    if (describeRes.statusCode !== 200) {
      await this.stop();
      throw new Error(`RTSP DESCRIBE failed: ${describeRes.statusLine}`);
    }

    const track = parseBackchannelTrackFromSdp(describeRes.body, this.options.acceptTrack);
    if (!track) {
      await this.stop();
      return undefined;
    }
    this.trackInfo = track;

    const trackUrl = resolveRtspTrackUrl(this.cleanUrl, track.controlUri, describeRes.headers['content-base']);
    let setupRes = await this.sendAuthorizedRequest('SETUP', trackUrl, {
      Transport: 'RTP/AVP/TCP;unicast;interleaved=0-1',
      Require: 'www.onvif.org/ver20/backchannel',
    }, timeoutMs);
    if (setupRes.statusCode === 551) {
      setupRes = await this.sendAuthorizedRequest('SETUP', trackUrl, {
        Transport: 'RTP/AVP/TCP;unicast;interleaved=0-1',
      }, timeoutMs);
    }
    if (setupRes.statusCode !== 200) {
      await this.stop();
      throw new Error(`RTSP SETUP backchannel failed: ${setupRes.statusLine}`);
    }

    const sessionHeader = setupRes.headers.session ?? '';
    const sessionParts = sessionHeader.split(';');
    this.sessionId = (sessionParts[0] ?? '').trim();
    const timeoutParam = /timeout=(\d+)/i.exec(sessionHeader);
    const timeoutSec = timeoutParam ? Math.max(20, Number(timeoutParam[1])) : 60;

    const transportHeader = setupRes.headers.transport ?? '';
    const interleavedMatch = /interleaved=(\d+)-(\d+)/i.exec(transportHeader);
    this.rtpChannel = interleavedMatch ? Number(interleavedMatch[1]) : 0;

    let playRes = await this.sendAuthorizedRequest('PLAY', this.cleanUrl, {
      ...(this.sessionId ? { Session: this.sessionId } : {}),
      Require: 'www.onvif.org/ver20/backchannel',
    }, timeoutMs);
    if (playRes.statusCode === 551) {
      playRes = await this.sendAuthorizedRequest('PLAY', this.cleanUrl, {
        ...(this.sessionId ? { Session: this.sessionId } : {}),
      }, timeoutMs);
    }
    if (playRes.statusCode !== 200) {
      await this.stop();
      throw new Error(`RTSP PLAY backchannel failed: ${playRes.statusLine}`);
    }

    const keepaliveMs = Math.min(25_000, Math.max(10_000, Math.floor((timeoutSec * 1_000) / 2)));
    this.keepaliveTimer = setInterval(() => {
      if (this.closed || !this.socket?.writable || this.pendingWaiter) return;
      void this.sendAuthorizedRequest('OPTIONS', this.cleanUrl, {
        ...(this.sessionId ? { Session: this.sessionId } : {}),
      }, 3_000).catch(() => undefined);
    }, keepaliveMs);
    this.keepaliveTimer.unref?.();

    this.options.onDiagnostic?.(
      'backchannel-rtsp-ready',
      `Direct RTSP backchannel ready: codec=${track.codec} pt=${track.payloadType} ch=${this.rtpChannel} clock=${track.clockRate}`,
      { codec: track.codec, payloadType: track.payloadType, clockRate: track.clockRate, rtpChannel: this.rtpChannel },
    );
    return track;
  }

  /**
   * Sends a single RTP packet over the negotiated RTSP interleaved TCP channel,
   * rewriting byte 1 payload type so it matches the SDP-negotiated backchannel PT.
   */
  sendRtpPacket(rtpPacket: Buffer): boolean {
    if (this.closed || !this.socket?.writable || !this.trackInfo) return false;
    if (rtpPacket.length < 12 || (rtpPacket[0]! & 0xc0) !== 0x80) return false;

    const frame = Buffer.allocUnsafe(4 + rtpPacket.length);
    frame[0] = 0x24;
    frame[1] = this.rtpChannel & 0xff;
    frame.writeUInt16BE(rtpPacket.length, 2);
    rtpPacket.copy(frame, 4);
    frame[5] = (rtpPacket[1]! & 0x80) | (this.trackInfo.payloadType & 0x7f);

    try {
      this.socket.write(frame);
      this.packetsSent++;
      if (this.packetsSent === 1) {
        this.options.onDiagnostic?.(
          'backchannel-rtsp-first-packet',
          `Sent first interleaved backchannel RTP packet: pt=${this.trackInfo.payloadType} ch=${this.rtpChannel} bytes=${rtpPacket.length}`,
          { payloadType: this.trackInfo.payloadType, rtpChannel: this.rtpChannel, bytes: rtpPacket.length },
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  async stop(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = undefined;
    }
    this.rejectPending(new Error('RTSP backchannel stopped'));
    const sock = this.socket;
    this.socket = undefined;
    if (sock) {
      if (this.sessionId && sock.writable) {
        try {
          const teardown = this.formatRequest('TEARDOWN', this.cleanUrl, { Session: this.sessionId });
          sock.write(teardown);
        } catch {
          // Ignore teardown write failures on closing sockets.
        }
      }
      try { sock.end(); } catch { /* ignore */ }
      try { sock.destroy(); } catch { /* ignore */ }
    }
  }

  private buildAuthorizationHeader(method: string, uri: string): string | undefined {
    if (!this.username && !this.password) return undefined;
    if (this.digestChallenge) {
      const { realm, nonce, qop, opaque } = this.digestChallenge;
      const ha1 = md5Hex(`${this.username}:${realm}:${this.password}`);
      const ha2 = md5Hex(`${method}:${uri}`);
      if (qop && qop.split(',').map(v => v.trim().toLowerCase()).includes('auth')) {
        this.digestNc++;
        const nc = this.digestNc.toString(16).padStart(8, '0');
        const cnonce = md5Hex(`${Date.now()}:${nc}`).slice(0, 16);
        const response = md5Hex(`${ha1}:${nonce}:${nc}:${cnonce}:auth:${ha2}`);
        return `Digest username="${this.username}", realm="${realm}", nonce="${nonce}", uri="${uri}", qop=auth, nc=${nc}, cnonce="${cnonce}", response="${response}"${opaque ? `, opaque="${opaque}"` : ''}`;
      }
      const response = md5Hex(`${ha1}:${nonce}:${ha2}`);
      return `Digest username="${this.username}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}"${opaque ? `, opaque="${opaque}"` : ''}`;
    }
    const token = Buffer.from(`${this.username}:${this.password}`, 'utf8').toString('base64');
    return `Basic ${token}`;
  }

  private formatRequest(method: string, uri: string, extraHeaders: Record<string, string>): string {
    const auth = this.buildAuthorizationHeader(method, uri);
    const lines = [
      `${method} ${uri} RTSP/1.0`,
      `CSeq: ${this.cseq++}`,
      'User-Agent: homekit-4k-talkback',
      ...(auth ? [`Authorization: ${auth}`] : []),
      ...Object.entries(extraHeaders).map(([k, v]) => `${k}: ${v}`),
      '',
      '',
    ];
    return lines.join('\r\n');
  }

  private async sendAuthorizedRequest(
    method: string,
    uri: string,
    headers: Record<string, string>,
    timeoutMs: number,
  ): Promise<RtspResponse> {
    const res = await this.sendRawRequest(method, uri, headers, timeoutMs);
    if (res.statusCode === 401 && (this.username || this.password)) {
      const challenge = res.headers['www-authenticate'];
      const parsed = challenge ? parseDigestChallenge(challenge) : undefined;
      if (parsed) {
        this.digestChallenge = parsed;
        return this.sendRawRequest(method, uri, headers, timeoutMs);
      }
    }
    return res;
  }

  private sendRawRequest(
    method: string,
    uri: string,
    headers: Record<string, string>,
    timeoutMs: number,
  ): Promise<RtspResponse> {
    const sock = this.socket;
    if (!sock || !sock.writable || this.closed) {
      return Promise.reject(new Error('RTSP backchannel socket is not writable'));
    }
    if (this.pendingWaiter) {
      return Promise.reject(new Error('Concurrent RTSP backchannel request in flight'));
    }
    return new Promise<RtspResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingWaiter?.timer === timer) this.pendingWaiter = undefined;
        reject(new Error(`RTSP ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pendingWaiter = { resolve, reject, timer };
      sock.write(this.formatRequest(method, uri, headers));
    });
  }

  private handleIncomingChunk(chunk: Buffer): void {
    this.rxBuffer = this.rxBuffer.length ? Buffer.concat([this.rxBuffer, chunk]) : chunk;
    while (this.rxBuffer.length > 0) {
      if (this.rxBuffer[0] === 0x24) {
        if (this.rxBuffer.length < 4) return;
        const packetLen = this.rxBuffer.readUInt16BE(2);
        if (this.rxBuffer.length < 4 + packetLen) return;
        this.rxBuffer = this.rxBuffer.subarray(4 + packetLen);
        continue;
      }

      const headerEnd = this.rxBuffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) {
        // Guard against unbounded garbage if non-RTSP bytes arrive.
        if (this.rxBuffer.length > 65_536) {
          this.rxBuffer = Buffer.alloc(0);
          this.rejectPending(new Error('Malformed RTSP response exceeded header limit'));
        }
        return;
      }

      const rawHeader = this.rxBuffer.subarray(0, headerEnd).toString('utf8');
      const parsed = parseRtspResponseHeaders(rawHeader);
      const contentLength = Number(parsed.headers['content-length'] ?? '0');
      const bodyLen = Number.isFinite(contentLength) && contentLength > 0 ? contentLength : 0;
      if (this.rxBuffer.length < headerEnd + 4 + bodyLen) return;

      const body = bodyLen > 0
        ? this.rxBuffer.subarray(headerEnd + 4, headerEnd + 4 + bodyLen).toString('utf8')
        : '';
      this.rxBuffer = this.rxBuffer.subarray(headerEnd + 4 + bodyLen);

      const waiter = this.pendingWaiter;
      if (waiter) {
        this.pendingWaiter = undefined;
        clearTimeout(waiter.timer);
        waiter.resolve({ ...parsed, body });
      }
    }
  }

  private rejectPending(error: Error): void {
    const waiter = this.pendingWaiter;
    if (!waiter) return;
    this.pendingWaiter = undefined;
    clearTimeout(waiter.timer);
    waiter.reject(error);
  }
}
