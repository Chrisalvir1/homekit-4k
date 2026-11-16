import net from 'node:net';

export interface VimtagRtspTalkbackClientOptions {
  connectTimeoutMs?: number;
  onDiagnostic?: (stage: string, message: string) => void;
}

interface RtspResponse {
  statusCode: number;
  statusLine: string;
  headers: Record<string, string>;
}

function parseRtspHeaders(rawHeader: string): RtspResponse {
  const lines = rawHeader.split(/\r?\n/);
  const statusLine = lines[0] ?? '';
  const statusMatch = /^RTSP\/\d\.\d\s+(\d{3})/i.exec(statusLine);
  const statusCode = statusMatch ? Number(statusMatch[1]) : 0;
  const headers: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return { statusCode, statusLine, headers };
}

/**
 * RTSP-over-TCP publisher client (`ANNOUNCE` -> `SETUP` -> `RECORD`) for Vimtag
 * MIPC `ccm_talk` (`proto: 'rtsp'`) endpoints, streaming 8 kHz mono PCMA RTP.
 */
export class VimtagRtspTalkbackClient {
  private socket?: net.Socket;
  private closed = false;
  private cseq = 1;
  private rxBuffer: Buffer = Buffer.alloc(0);
  private pendingWaiter?: { resolve: (res: RtspResponse) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> };
  private keepaliveTimer?: ReturnType<typeof setInterval>;
  private sessionId = '';
  private rtpChannel = 0;
  private packetsSent = 0;
  private readonly host: string;
  private readonly port: number;

  constructor(
    private readonly publisherUrl: string,
    private readonly options: VimtagRtspTalkbackClientOptions = {},
  ) {
    const parsed = new URL(publisherUrl);
    if (parsed.protocol !== 'rtsp:') {
      throw new Error(`Unsupported Vimtag talkback protocol: ${parsed.protocol}`);
    }
    this.host = parsed.hostname;
    this.port = parsed.port ? Number(parsed.port) : 554;
  }

  get sentPacketCount(): number {
    return this.packetsSent;
  }

  /** Connects to the Vimtag MIPC RTSP publisher and negotiates PCMA/8000 RECORD mode. */
  async start(): Promise<void> {
    if (this.closed) throw new Error('Vimtag talkback client already stopped');
    const timeoutMs = this.options.connectTimeoutMs ?? 4_000;
    const sock = net.connect(this.port, this.host);
    this.socket = sock;

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new Error(`Vimtag RTSP talkback connect timeout after ${timeoutMs}ms`));
      }, timeoutMs);
      sock.once('connect', () => { clearTimeout(timer); resolve(); });
      sock.once('error', err => { clearTimeout(timer); reject(err); });
    });

    sock.on('data', chunk => this.handleIncomingChunk(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    sock.on('error', err => this.rejectPending(err instanceof Error ? err : new Error(String(err))));
    sock.on('close', () => this.rejectPending(new Error('Vimtag RTSP talkback socket closed')));

    const sdp = [
      'v=0',
      'o=shenzhenmining 0 0 IN IP4 127.0.0.1',
      's=Vimtag Talkback',
      'c=IN IP4 0.0.0.0',
      't=0 0',
      'm=audio 0 RTP/AVP 97',
      'a=rtpmap:97 mpeg4-generic/16000/1',
      'a=fmtp:97 profile-level-id=1;mode=AAC-hbr;sizelength=13;indexlength=3;indexdeltalength=3;constantDuration=1024;config=1408',
      'a=control:trackID=1',
      '',
    ].join('\r\n');

    const announceRes = await this.sendRequest(
      'ANNOUNCE',
      this.publisherUrl,
      { 'Content-Type': 'application/sdp', 'Content-Length': String(Buffer.byteLength(sdp)) },
      sdp,
      timeoutMs,
    );
    if (announceRes.statusCode !== 200) {
      await this.stop();
      throw new Error(`Vimtag RTSP ANNOUNCE failed: ${announceRes.statusLine}`);
    }

    const trackUrl = `${this.publisherUrl.replace(/\/+$/, '')}/trackID=1`;
    const setupRes = await this.sendRequest(
      'SETUP',
      trackUrl,
      { Transport: 'RTP/AVP/TCP;unicast;interleaved=0-1;mode=record' },
      '',
      timeoutMs,
    );
    if (setupRes.statusCode !== 200) {
      await this.stop();
      throw new Error(`Vimtag RTSP SETUP failed: ${setupRes.statusLine}`);
    }

    const sessionHeader = setupRes.headers.session ?? '';
    this.sessionId = (sessionHeader.split(';')[0] ?? '').trim();
    const interleavedMatch = /interleaved=(\d+)-(\d+)/i.exec(setupRes.headers.transport ?? '');
    this.rtpChannel = interleavedMatch ? Number(interleavedMatch[1]) : 0;

    const recordRes = await this.sendRequest(
      'RECORD',
      this.publisherUrl,
      this.sessionId ? { Session: this.sessionId } : {},
      '',
      timeoutMs,
    );
    if (recordRes.statusCode !== 200) {
      await this.stop();
      throw new Error(`Vimtag RTSP RECORD failed: ${recordRes.statusLine}`);
    }

    this.keepaliveTimer = setInterval(() => {
      if (this.closed || !this.socket?.writable || this.pendingWaiter) return;
      void this.sendRequest('OPTIONS', this.publisherUrl, this.sessionId ? { Session: this.sessionId } : {}, '', 3_000).catch(() => undefined);
    }, 15_000);
    this.keepaliveTimer.unref?.();

    this.options.onDiagnostic?.(
      'vimtag-rtsp-ready',
      `Vimtag RTSP talkback ready: pt=97 ch=${this.rtpChannel} clock=16000 codec=aac`,
    );
  }

  /** Sends a single cleartext AAC-hbr RTP packet over the interleaved TCP channel. */
  sendRtpPacket(rtpPacket: Buffer): boolean {
    if (this.closed || !this.socket?.writable) return false;
    if (rtpPacket.length < 12 || (rtpPacket[0]! & 0xc0) !== 0x80) return false;

    const frame = Buffer.allocUnsafe(4 + rtpPacket.length);
    frame[0] = 0x24;
    frame[1] = this.rtpChannel & 0xff;
    frame.writeUInt16BE(rtpPacket.length, 2);
    rtpPacket.copy(frame, 4);
    frame[5] = (rtpPacket[1]! & 0x80) | 97; // Enforce AAC payload type 97

    try {
      this.socket.write(frame);
      this.packetsSent++;
      if (this.packetsSent === 1) {
        this.options.onDiagnostic?.(
          'vimtag-rtsp-first-packet',
          `Sent first Vimtag AAC talkback RTP packet: pt=97 ch=${this.rtpChannel} bytes=${rtpPacket.length}`,
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  /** Sends TEARDOWN and closes the TCP connection cleanly. */
  async stop(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = undefined;
    }
    this.rejectPending(new Error('Vimtag RTSP talkback stopped'));
    const sock = this.socket;
    this.socket = undefined;
    if (sock) {
      if (this.sessionId && sock.writable) {
        try {
          sock.write(this.formatRequest('TEARDOWN', this.publisherUrl, { Session: this.sessionId }, ''));
        } catch {
          // Ignore teardown write failures on closing sockets.
        }
      }
      try { sock.end(); } catch { /* ignore */ }
      try { sock.destroy(); } catch { /* ignore */ }
    }
  }

  private formatRequest(method: string, uri: string, extraHeaders: Record<string, string>, body: string): string {
    const lines = [
      `${method} ${uri} RTSP/1.0`,
      `CSeq: ${this.cseq++}`,
      'User-Agent: homekit-4k-talkback',
      ...Object.entries(extraHeaders).map(([k, v]) => `${k}: ${v}`),
      '',
      body,
    ];
    return lines.join('\r\n');
  }

  private sendRequest(
    method: string,
    uri: string,
    headers: Record<string, string>,
    body: string,
    timeoutMs: number,
  ): Promise<RtspResponse> {
    const sock = this.socket;
    if (!sock || !sock.writable || this.closed) {
      return Promise.reject(new Error('Vimtag RTSP talkback socket is not writable'));
    }
    if (this.pendingWaiter) {
      return Promise.reject(new Error('Concurrent Vimtag RTSP talkback request in flight'));
    }
    return new Promise<RtspResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingWaiter?.timer === timer) this.pendingWaiter = undefined;
        reject(new Error(`Vimtag RTSP ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pendingWaiter = { resolve, reject, timer };
      sock.write(this.formatRequest(method, uri, headers, body));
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
        if (this.rxBuffer.length > 65_536) {
          this.rxBuffer = Buffer.alloc(0);
          this.rejectPending(new Error('Malformed Vimtag RTSP response exceeded header limit'));
        }
        return;
      }

      const rawHeader = this.rxBuffer.subarray(0, headerEnd).toString('utf8');
      const parsed = parseRtspHeaders(rawHeader);
      const contentLength = Number(parsed.headers['content-length'] ?? '0');
      const bodyLen = Number.isFinite(contentLength) && contentLength > 0 ? contentLength : 0;
      if (this.rxBuffer.length < headerEnd + 4 + bodyLen) return;

      this.rxBuffer = this.rxBuffer.subarray(headerEnd + 4 + bodyLen);
      const waiter = this.pendingWaiter;
      if (waiter) {
        this.pendingWaiter = undefined;
        clearTimeout(waiter.timer);
        waiter.resolve(parsed);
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
