import { randomBytes } from 'node:crypto';
import dgram from 'node:dgram';

const P2PEX_MAGIC = Buffer.from('0d1b272bcd9dd7b92f3b434fd97cbd9c', 'hex');
const ALPHANUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

const CTRL_LOCAL_LINK_ID = 0x80000001 >>> 0;
const STREAM_LOCAL_LINK_ID = 0x80000002 >>> 0;
const P2PEX_SEQUENCE_MODULUS = 10_000;
const P2PEX_URGENT_FLAG = 0x8000;
const P2PEX_URGENT_HISTORY = 128;

const FREQ_IDX_MAP: Readonly<Record<number, number>> = {
  96000: 0,
  88200: 1,
  64000: 2,
  48000: 3,
  44100: 4,
  32000: 5,
  24000: 6,
  22050: 7,
  16000: 8,
  12000: 9,
  11025: 10,
  8000: 11,
};

export interface VimtagRtdpTalkbackClientOptions {
  connectTimeoutMs?: number;
  sampleRate?: number;
  localIp?: string;
  onDiagnostic?: (stage: string, message: string) => void;
}

/** Generates a 32-character client peer ID starting with `'0'` as expected by Vimtag p2pex relays. */
export function generateP2pexLocalId(): string {
  const bytes = randomBytes(31);
  let id = '0';
  for (let i = 0; i < bytes.length; i += 1) {
    id += ALPHANUM[bytes[i]! % ALPHANUM.length]!;
  }
  return id;
}

/** Computes the 16-bit LE XOR fold checksum from `libjni_mmec.so` `p2pex_frame__checksum`. */
export function p2pexChecksum(buf: Buffer): number {
  let sum = 0;
  for (let i = 0; i + 1 < buf.length; i += 2) {
    sum ^= buf.readUInt16LE(i);
  }
  if (buf.length & 1) {
    sum ^= buf[buf.length - 1]!;
  }
  return sum & 0xffff;
}

/** Applies the `p2pex_frame__base_confusion_encode` stream cipher to a raw p2pex frame. */
export function confusionEncode(input: Buffer): Buffer {
  const b = Buffer.from(input);
  if (b.length <= 7) return b;
  const b0Lo = (b[0]! & 0x0f) | 0x10;
  const b1 = b[1]!;
  const kA = Buffer.from([
    ((b0Lo + b1 + P2PEX_MAGIC[0]!) ^ P2PEX_MAGIC[4]!) & 0xff,
    (((b0Lo ^ b1) + P2PEX_MAGIC[1]!) ^ P2PEX_MAGIC[5]!) & 0xff,
    ((b0Lo + b1 + P2PEX_MAGIC[2]!) ^ P2PEX_MAGIC[6]!) & 0xff,
    (((b0Lo ^ b1) + P2PEX_MAGIC[3]!) ^ P2PEX_MAGIC[7]!) & 0xff,
  ]);
  const b4 = b[4]!;
  const kB = Buffer.from([
    (((b4 * 2) + P2PEX_MAGIC[8]!) ^ P2PEX_MAGIC[12]!) & 0xff,
    (((b[5]! ^ b4) + P2PEX_MAGIC[9]!) ^ P2PEX_MAGIC[13]!) & 0xff,
    ((b[6]! + b4 + P2PEX_MAGIC[10]!) ^ P2PEX_MAGIC[14]!) & 0xff,
    (((b[7]! ^ b4) + P2PEX_MAGIC[11]!) ^ P2PEX_MAGIC[15]!) & 0xff,
  ]);
  const wA = kA.readUInt32LE(0);
  const wB = kB.readUInt32LE(0);
  let keyState = (wA ^ wB) >>> 0;
  b.writeUInt32LE((b.readUInt32LE(4) ^ wA) >>> 0, 4);
  const w0Plain = (b0Lo | (b[1]! << 8) | (b[2]! << 16) | (b[3]! << 24)) >>> 0;
  keyState = (keyState ^ w0Plain) >>> 0;
  b[0] = (b[0]! & 0x0f) | 0x40;
  b[2] = (b[2]! ^ (kA[2]! ^ kB[2]!)) & 0xff;
  b[3] = (b[3]! ^ (kA[3]! ^ kB[3]!)) & 0xff;

  const aligned = (b.length >> 2) * 4;
  for (let off = 8; off < aligned; off += 4) {
    const next = (b.readUInt32LE(off) ^ keyState) >>> 0;
    b.writeUInt32LE(next, off);
    keyState = next;
  }
  const rem = b.length - aligned;
  if (rem > 0) {
    const ks = Buffer.alloc(4);
    ks.writeUInt32LE(keyState >>> 0, 0);
    for (let r = rem; r >= 1; r -= 1) {
      if (aligned + r < b.length) b[aligned + r] = (b[aligned + r]! ^ ks[r]!) & 0xff;
    }
  }
  return b;
}

/** Reverses `p2pex_frame__base_confusion_encode` when header flags carry `0x40`. */
export function confusionDecode(input: Buffer): Buffer {
  const b = Buffer.from(input);
  if (b.length <= 7 || ((b[0]! >> 4) & 7) !== 4) return b;
  const b0Lo = (b[0]! & 0x0f) | 0x10;
  const b1 = b[1]!;
  const kA = Buffer.from([
    ((b0Lo + b1 + P2PEX_MAGIC[0]!) ^ P2PEX_MAGIC[4]!) & 0xff,
    (((b0Lo ^ b1) + P2PEX_MAGIC[1]!) ^ P2PEX_MAGIC[5]!) & 0xff,
    ((b0Lo + b1 + P2PEX_MAGIC[2]!) ^ P2PEX_MAGIC[6]!) & 0xff,
    (((b0Lo ^ b1) + P2PEX_MAGIC[3]!) ^ P2PEX_MAGIC[7]!) & 0xff,
  ]);
  const wA = kA.readUInt32LE(0);
  b.writeUInt32LE((b.readUInt32LE(4) ^ wA) >>> 0, 4);
  const b4 = b[4]!;
  const kB = Buffer.from([
    (((b4 * 2) + P2PEX_MAGIC[8]!) ^ P2PEX_MAGIC[12]!) & 0xff,
    (((b[5]! ^ b4) + P2PEX_MAGIC[9]!) ^ P2PEX_MAGIC[13]!) & 0xff,
    ((b[6]! + b4 + P2PEX_MAGIC[10]!) ^ P2PEX_MAGIC[14]!) & 0xff,
    (((b[7]! ^ b4) + P2PEX_MAGIC[11]!) ^ P2PEX_MAGIC[15]!) & 0xff,
  ]);
  const wB = kB.readUInt32LE(0);
  let keyState = (wA ^ wB) >>> 0;
  b[0] = b0Lo;
  b[2] = (b[2]! ^ (kA[2]! ^ kB[2]!)) & 0xff;
  b[3] = (b[3]! ^ (kA[3]! ^ kB[3]!)) & 0xff;
  keyState = (keyState ^ b.readUInt32LE(0)) >>> 0;

  const aligned = (b.length >> 2) * 4;
  for (let off = 8; off < aligned; off += 4) {
    const cipher = b.readUInt32LE(off);
    b.writeUInt32LE((cipher ^ keyState) >>> 0, off);
    keyState = cipher >>> 0;
  }
  const rem = b.length - aligned;
  if (rem > 0) {
    const ks = Buffer.alloc(4);
    ks.writeUInt32LE(keyState >>> 0, 0);
    for (let r = rem; r >= 1; r -= 1) {
      if (aligned + r < b.length) b[aligned + r] = (b[aligned + r]! ^ ks[r]!) & 0xff;
    }
  }
  return b;
}

/** Stamps the 16-bit checksum and confusion-encodes a p2pex frame. */
export function encodeP2pexFrame(frame: Buffer): Buffer {
  const copy = Buffer.from(frame);
  copy.writeUInt16LE(0, 6);
  copy.writeUInt16LE(p2pexChecksum(copy), 6);
  return confusionEncode(copy);
}

/** Encodes a 5-byte-header TLV attribute as used in p2pex CONNECT messages. */
export function buildTlv(tag: number, value: Buffer): Buffer {
  const hdr = Buffer.alloc(5);
  hdr[0] = tag & 0xff;
  hdr.writeUInt32BE(value.length, 1);
  return Buffer.concat([hdr, value]);
}

/** Escapes binary/control characters per `media_params_2_text` (`\0`, `\t`, `\r`, `\n`, `' '`, `'\\'`). */
export function escapeMediaParamBytes(val: Buffer | string): Buffer {
  const src = Buffer.isBuffer(val) ? val : Buffer.from(val, 'utf8');
  const out: number[] = [];
  for (let i = 0; i < src.length; i += 1) {
    const b = src[i]!;
    if (b === 0x00) out.push(0x5c, 0x30);
    else if (b === 0x09) out.push(0x5c, 0x74);
    else if (b === 0x0a) out.push(0x5c, 0x6e);
    else if (b === 0x0d) out.push(0x5c, 0x72);
    else if (b === 0x20) out.push(0x5c, 0x20);
    else if (b === 0x5c) out.push(0x5c, 0x5c);
    else out.push(b);
  }
  return Buffer.from(out);
}

/** Serializes `key=escaped_value` pairs separated by `\r\n` (`media_params_2_text`). */
export function encodeMediaParams(entries: ReadonlyArray<readonly [string, Buffer | string]>): Buffer {
  const parts: Buffer[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    if (i > 0) parts.push(Buffer.from('\r\n', 'ascii'));
    const [k, v] = entries[i]!;
    parts.push(Buffer.from(`${k}=`, 'utf8'));
    parts.push(escapeMediaParamBytes(v));
  }
  return Buffer.concat(parts);
}

/** Builds a `p2pex_tunnel` CONNECT or CONNECT_BACK packet (frame type `1`). */
export function buildTunnelConnectPacket(opts: {
  localId: string;
  remoteId?: string;
  sessionId: number;
  attemptSeq?: number;
  connectedFlag?: number;
  localIp?: string;
  localPort: number;
}): Buffer {
  const remoteId = opts.remoteId ?? '';
  const hdr52 = Buffer.alloc(52);
  hdr52[1] = 0;
  hdr52.writeUInt16LE(opts.attemptSeq ?? 0, 2);
  hdr52.writeUInt32LE(opts.localId.length, 4);
  hdr52.writeUInt32LE(remoteId.length, 8);
  hdr52.writeUInt16LE(2, 12);
  hdr52.writeUInt16BE(opts.localPort & 0xffff, 14);
  const ipParts = (opts.localIp ?? '127.0.0.1').split('.').map(Number);
  hdr52[16] = ipParts[0] || 127;
  hdr52[17] = ipParts[1] || 0;
  hdr52[18] = ipParts[2] || 0;
  hdr52[19] = ipParts[3] || 1;
  hdr52.writeUInt32LE(opts.connectedFlag ?? 0, 44);
  hdr52.writeUInt32LE(opts.sessionId >>> 0, 48);

  const strParts: Buffer[] = [];
  if (opts.localId.length > 0) strParts.push(Buffer.from(`${opts.localId}\0`, 'utf8'));
  if (remoteId.length > 0) strParts.push(Buffer.from(`${remoteId}\0`, 'utf8'));

  const baseLen = 8 + 52 + strParts.reduce((a, b) => a + b.length, 0) + 6 + 5 + 12;
  const padLen = (4 - (baseLen % 4)) % 4;
  const tlv1 = buildTlv(1, Buffer.from([1]));
  const tlv2 = buildTlv(2, Buffer.from([1, ...Array<number>(3 + padLen).fill(0)]));
  const tlv4 = buildTlv(4, Buffer.alloc(7));

  const body = Buffer.concat([hdr52, ...strParts, tlv1, tlv2, tlv4]);
  const frame = Buffer.alloc(8 + body.length);
  frame[0] = 0x11;
  frame.writeUInt16LE(10000, 4);
  body.copy(frame, 8);
  return encodeP2pexFrame(frame);
}

/** Builds a `p2pex_link` CONNECT control payload (`[0, 1, inviterLinkId, paramsLen, params]`). */
export function buildLinkConnectPayload(localLinkId: number, mediaParamsBuf: Buffer | string): Buffer {
  const textBuf = Buffer.isBuffer(mediaParamsBuf) ? mediaParamsBuf : Buffer.from(mediaParamsBuf, 'latin1');
  const buf = Buffer.alloc(16 + textBuf.length);
  buf.writeUInt32LE(0, 0);
  buf.writeUInt32LE(1, 4);
  buf.writeUInt32LE(localLinkId >>> 0, 8);
  buf.writeUInt32LE(textBuf.length, 12);
  textBuf.copy(buf, 16);
  return buf;
}

/** Builds the 28-byte binary `format` blob expected by `frtdp_stream_link_create` (`aac/adts`). */
export function buildAacFormat28(sampleRate = 16_000): Buffer {
  const freqIdx = FREQ_IDX_MAP[sampleRate] ?? 8;
  const asc = Buffer.from([
    ((2 << 3) | (freqIdx >> 1)) & 0xff,
    (((freqIdx & 1) << 7) | (1 << 3)) & 0xff,
  ]);
  const fmt = Buffer.alloc(28);
  fmt.writeUInt32LE(sampleRate >>> 0, 0);
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt32LE(asc.length, 8);
  asc.copy(fmt, 12);
  return fmt;
}

/** Builds the 20-byte RTDP media sample header matching `rtdp_send_channel_on_write`. */
export function buildRtdpSampleHeader(opts: {
  id: number;
  timestamp: number;
  arrivalTime?: number | bigint;
  flag0?: number;
  flag1?: number;
}): Buffer {
  const hdr = Buffer.alloc(20);
  hdr[0] = (0x14 | (((opts.flag1 ?? 0) & 1) << 1) | ((opts.flag0 ?? 1) & 1)) & 0xff;
  hdr.writeUInt32LE(opts.timestamp >>> 0, 4);
  hdr.writeUInt32LE(opts.id >>> 0, 8);
  const atBig = BigInt(opts.arrivalTime ?? 0);
  hdr.writeUInt32LE(Number(atBig & 0xffffffffn) >>> 0, 12);
  hdr.writeUInt16LE(Number((atBig >> 32n) & 0xffffn) >>> 0, 16);
  hdr.writeUInt16LE(0, 18);
  return hdr;
}

/** Splits an incremental ADTS byte stream into complete frames plus any trailing partial bytes. */
export function splitAdtsFrames(buf: Buffer): { frames: Buffer[]; remainder: Buffer } {
  const frames: Buffer[] = [];
  let off = 0;
  while (off + 7 <= buf.length) {
    if (buf[off] !== 0xff || (buf[off + 1]! & 0xf0) !== 0xf0) {
      off += 1;
      continue;
    }
    const frameLen =
      ((buf[off + 3]! & 0x03) << 11) |
      (buf[off + 4]! << 3) |
      ((buf[off + 5]! & 0xe0) >> 5);
    if (frameLen < 7) {
      off += 1;
      continue;
    }
    if (off + frameLen > buf.length) break;
    frames.push(Buffer.from(buf.subarray(off, off + frameLen)));
    off += frameLen;
  }
  return {
    frames,
    remainder: off < buf.length ? Buffer.from(buf.subarray(off)) : Buffer.alloc(0),
  };
}

/** Unwraps an RFC 3640 `AAC-hbr` cleartext RTP packet and prepends a 7-byte MPEG-4 ADTS header. */
export function extractAdtsFromAacHbrRtp(rtpPacket: Buffer, sampleRate = 16_000): Buffer | undefined {
  if (rtpPacket.length < 16 || (rtpPacket[0]! & 0xc0) !== 0x80) return undefined;
  const csrcCount = rtpPacket[0]! & 0x0f;
  let offset = 12 + csrcCount * 4;
  if (rtpPacket[0]! & 0x10) {
    if (offset + 4 > rtpPacket.length) return undefined;
    const extWords = rtpPacket.readUInt16BE(offset + 2);
    offset += 4 + extWords * 4;
  }
  let end = rtpPacket.length;
  if (rtpPacket[0]! & 0x20) {
    const pad = rtpPacket[rtpPacket.length - 1]!;
    if (pad > 0 && pad <= rtpPacket.length - offset) end -= pad;
  }
  if (offset + 4 > end) return undefined;
  const auHeadersLengthBits = rtpPacket.readUInt16BE(offset);
  const auHeaderBytes = Math.ceil(auHeadersLengthBits / 8);
  if (auHeaderBytes < 2 || offset + 2 + auHeaderBytes > end) return undefined;
  const auHeader = rtpPacket.readUInt16BE(offset + 2);
  const auSize = auHeader >> 3;
  const rawStart = offset + 2 + auHeaderBytes;
  const rawEnd = rawStart + auSize;
  if (auSize <= 0 || rawEnd > end) return undefined;

  const freqIdx = FREQ_IDX_MAP[sampleRate] ?? 8;
  const totalLen = 7 + auSize;
  const adts = Buffer.allocUnsafe(totalLen);
  adts[0] = 0xff;
  adts[1] = 0xf1;
  adts[2] = ((1 << 6) | (freqIdx << 2) | 0) & 0xff;
  adts[3] = ((1 << 6) | ((totalLen >> 11) & 0x03)) & 0xff;
  adts[4] = (totalLen >> 3) & 0xff;
  adts[5] = (((totalLen & 0x07) << 5) | 0x1f) & 0xff;
  adts[6] = 0xfc;
  rtpPacket.copy(adts, 7, rawStart, rawEnd);
  return adts;
}

/**
 * Proprietary Vimtag `p2pex` + `frtdp` UDP talkback publisher client (`rtdp://...`).
 * Establishes the encrypted `p2pex` tunnel, control channel (`rtdp_send`), and
 * `aac/adts` `istream` link, then streams 20-byte-framed ADTS audio samples.
 */
export class VimtagRtdpTalkbackClient {
  private readonly host: string;
  private readonly port: number;
  private readonly sampleRate: number;
  private readonly localId = generateP2pexLocalId();
  private readonly sessionId = randomBytes(4).readUInt32LE(0) >>> 0;
  private socket?: dgram.Socket;
  private localPort = 0;
  private closed = false;
  private stopping?: Promise<void>;
  private ready = false;
  private serverId = '';
  private txSeq = 0;
  private urgentFragSeq = 0;
  private normalFragSeq = 0;
  private sampleId = 0;
  private packetsSent = 0;
  private bytesSent = 0;
  private peerAckSeq16 = 0;
  private peerReliableAck = 0;
  private peerUnreliableAck = 0;
  private acksReceived = 0;
  private lastUrgentAck = 0;
  private lastNormalAck?: number;
  private retransmissions = 0;
  private readonly urgentPending = new Map<number, { frame: Buffer; sentAt: number; retries: number }>();
  private tunnelConnected = false;
  private remoteCtrlLinkId = 0;
  private remoteStreamLinkId = 0;
  private notifySent = false;
  private connectRetryTimer?: ReturnType<typeof setInterval>;
  private keepaliveTimer?: ReturnType<typeof setInterval>;
  private pendingReady?: {
    resolve: () => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  };

  constructor(
    private readonly publisherUrl: string,
    private readonly options: VimtagRtdpTalkbackClientOptions = {},
  ) {
    const parsed = new URL(publisherUrl.replace(/^rtdp:/i, 'http:'));
    if (!/^rtdp:/i.test(publisherUrl) || !parsed.hostname) {
      throw new Error('Unsupported Vimtag RTDP talkback URL');
    }
    this.host = parsed.hostname;
    this.port = parsed.port ? Number(parsed.port) : 5030;
    this.sampleRate = options.sampleRate ?? 16_000;
  }

  get sentPacketCount(): number {
    return this.packetsSent;
  }

  /** Connects the p2pex tunnel, opens control + `aac/adts` stream links, and sends `notify.format`. */
  async start(): Promise<void> {
    if (this.closed || this.stopping) throw new Error('Vimtag RTDP talkback client already stopped');
    const timeoutMs = this.options.connectTimeoutMs ?? 5_000;
    const sock = dgram.createSocket('udp4');
    this.socket = sock;

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        sock.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        sock.off('error', onError);
        resolve();
      };
      sock.once('error', onError);
      sock.once('listening', onListening);
      sock.bind(0);
    });
    if (this.stopping) throw new Error('Vimtag RTDP talkback stopped');
    const addr = sock.address();
    this.localPort = typeof addr === 'string' ? 40000 : addr.port;

    sock.on('message', msg => this.handleIncomingDatagram(msg));
    sock.on('error', err => this.failReady(err instanceof Error ? err : new Error(String(err))));

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.failReady(new Error(`Vimtag RTDP talkback connect timeout after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
      this.pendingReady = { resolve, reject, timer };

      const sendInitialConnect = () => {
        if (this.closed || this.tunnelConnected) return;
        this.sendRaw(
          buildTunnelConnectPacket({
            localId: this.localId,
            remoteId: '',
            sessionId: this.sessionId,
            attemptSeq: 0,
            connectedFlag: 0,
            localIp: this.options.localIp ?? '127.0.0.1',
            localPort: this.localPort,
          }),
        );
      };

      sendInitialConnect();
      this.connectRetryTimer = setInterval(sendInitialConnect, 350);
      this.connectRetryTimer.unref?.();
    });
    if (this.stopping) throw new Error('Vimtag RTDP talkback stopped');

    this.keepaliveTimer = setInterval(() => {
      if (this.closed || !this.ready) return;
      if (this.remoteCtrlLinkId) this.sendLinkKeepalive(this.remoteCtrlLinkId);
      if (this.remoteStreamLinkId) this.sendLinkKeepalive(this.remoteStreamLinkId);
    }, 2_000);
    this.keepaliveTimer.unref?.();

    this.options.onDiagnostic?.(
      'vimtag-rtdp-ready',
      `Vimtag RTDP talkback ready: endpoint=${this.host}:${this.port} ctrl=${this.remoteCtrlLinkId} stream=${this.remoteStreamLinkId} clock=${this.sampleRate} codec=aac/adts`,
    );
  }

  /** Sends a single complete AAC-ADTS frame over the established `istream` link. */
  sendAdtsFrame(adtsFrame: Buffer): boolean {
    if (this.closed || !this.ready || !this.remoteStreamLinkId) return false;
    if (adtsFrame.length < 7 || adtsFrame[0] !== 0xff || (adtsFrame[1]! & 0xf0) !== 0xf0) return false;

    // Use monotonic presentation timestamp based on frame count (1024 samples per frame)
    // to prevent hardware audio decoder buffer underruns/jitter on the camera.
    const frameMs = (1024 / this.sampleRate) * 1000;
    const tsMs = Math.round(this.sampleId * frameMs);
    const now = Date.now();
    const hdr = buildRtdpSampleHeader({
      id: ++this.sampleId,
      timestamp: tsMs,
      arrivalTime: BigInt(now),
      flag0: 1,
      flag1: 0,
    });
    // The urgent P2PEX lane is the one that produced audible speech on the F300.
    const ok = this.sendLinkData(this.remoteStreamLinkId, Buffer.concat([hdr, adtsFrame]), true);
    if (ok) {
      this.packetsSent += 1;
      this.bytesSent += adtsFrame.length;
      if (this.packetsSent === 1) {
        this.options.onDiagnostic?.(
          'vimtag-rtdp-first-packet',
          `Sent first Vimtag RTDP AAC-ADTS sample: bytes=${adtsFrame.length} link=${this.remoteStreamLinkId} tsMs=${tsMs}`,
        );
      }
    }
    return ok;
  }

  /** Accepts an RFC 3640 `AAC-hbr` cleartext RTP packet, wraps it with ADTS, and streams via RTDP. */
  sendRtpPacket(clearRtpPacket: Buffer): boolean {
    const adts = extractAdtsFromAacHbrRtp(clearRtpPacket, this.sampleRate);
    if (!adts) return false;
    return this.sendAdtsFrame(adts);
  }

  /** Releases the RTDP links, tears down the p2pex tunnel, and closes the UDP socket cleanly. */
  stop(): Promise<void> {
    this.stopping ??= this.release();
    return this.stopping;
  }

  private async release(): Promise<void> {
    this.ready = false;
    if (this.connectRetryTimer) {
      clearInterval(this.connectRetryTimer);
      this.connectRetryTimer = undefined;
    }
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = undefined;
    }
    this.failReady(new Error('Vimtag RTDP talkback stopped'));

    if (this.socket) {
      try {
        if (this.remoteStreamLinkId) this.sendLinkRelease(this.remoteStreamLinkId);
        if (this.remoteCtrlLinkId) this.sendLinkRelease(this.remoteCtrlLinkId);
        this.sendTunnelRelease();
        // Allow 120 ms for UDP datagrams to clear the network buffer before closing the socket.
        await new Promise<void>(resolve => {
          const timer = setTimeout(resolve, 120);
          timer.unref?.();
        });
      } catch {
        // Ignore link release errors on shutdown
      }
      this.closed = true;
      const sock = this.socket;
      this.socket = undefined;
      try {
        await new Promise<void>(resolve => sock.close(() => resolve()));
      } catch {
        // Ignore socket close errors on shutdown.
      }
      this.options.onDiagnostic?.(
        'vimtag-rtdp-stopped',
        `Vimtag RTDP talkback closed: samples=${this.packetsSent} bytes=${this.bytesSent} acks=${this.acksReceived} urgentTx=${this.urgentFragSeq} urgentAck=${this.acksReceived ? this.lastUrgentAck : 'none'} normalAck=${this.lastNormalAck ?? 'none'} retries=${this.retransmissions}`,
      );
    } else {
      this.closed = true;
    }
  }

  private handleIncomingDatagram(raw: Buffer): void {
    if (this.closed || raw.length < 8) return;
    const dec = confusionDecode(raw);
    const frameType = dec[0]! & 0x0f;
    const seq = dec.readUInt16LE(4);
    const savedCsum = dec.readUInt16LE(6);
    const checkCopy = Buffer.from(dec);
    checkCopy.writeUInt16LE(0, 6);
    if (savedCsum !== p2pexChecksum(checkCopy)) return;

    if (frameType === 11) {
      this.receiveAck(dec, 8);
      return;
    }
    if (this.stopping) return;
    if (frameType === 2 && this.tunnelConnected) {
      this.onPeerRelease('tunnel');
      return;
    }

    if (frameType === 1) {
      if (dec.length < 60) return;
      const fromLen = dec.readUInt32LE(12);
      const attemptSeq = dec.readUInt16LE(10);
      if (60 + fromLen > dec.length) return;
      this.serverId = dec.subarray(60, 60 + fromLen).toString('utf8');
      if (!this.tunnelConnected) {
        this.tunnelConnected = true;
        if (this.connectRetryTimer) {
          clearInterval(this.connectRetryTimer);
          this.connectRetryTimer = undefined;
        }
        this.peerReliableAck = attemptSeq | P2PEX_URGENT_FLAG;
        this.peerUnreliableAck = attemptSeq;

        this.sendRaw(
          buildTunnelConnectPacket({
            localId: this.localId,
            remoteId: this.serverId,
            sessionId: this.sessionId,
            attemptSeq: 0,
            connectedFlag: 1,
            localIp: this.options.localIp ?? '127.0.0.1',
            localPort: this.localPort,
          }),
        );

        const ctrlParams = encodeMediaParams([
          ['rtdp.type', 'channel'],
          ['rtdp.src', this.publisherUrl],
          ['rtdp.channel.class.from', 'rtdp_send'],
        ]);
        this.sendData(buildLinkConnectPayload(CTRL_LOCAL_LINK_ID, ctrlParams), true);
      }
      return;
    }

    if (frameType === 10 && dec.length >= 12) {
      this.peerAckSeq16 = seq;
      const fragId = dec.readUInt16LE(8);
      const payloadLen = dec.readUInt16LE(10);
      const payloadEnd = 12 + payloadLen;
      if (payloadEnd > dec.length) return;
      if (payloadEnd < dec.length) this.receiveAck(dec, payloadEnd);
      if (fragId & P2PEX_URGENT_FLAG) this.peerReliableAck = fragId;
      else this.peerUnreliableAck = fragId;
      this.sendAck();

      const userData = dec.subarray(12, payloadEnd);
      if (userData.length >= 16 && userData.readUInt32LE(0) === 0 && userData.readUInt32LE(4) === 2) {
        const inviterId = userData.readUInt32LE(8);
        const invitedId = userData.readUInt32LE(12);
        if (inviterId === CTRL_LOCAL_LINK_ID && !this.remoteCtrlLinkId) {
          this.remoteCtrlLinkId = invitedId;
          const formatBuf = buildAacFormat28(this.sampleRate);
          const istreamParams = encodeMediaParams([
            ['rtdp.type', 'istream'],
            ['major', 'audio'],
            ['sub', 'aac/adts'],
            ['format', formatBuf],
            ['format_valid_len', String(formatBuf.length)],
            ['rtdp.ctrl_link_id', String(this.remoteCtrlLinkId)],
          ]);
          this.sendData(buildLinkConnectPayload(STREAM_LOCAL_LINK_ID, istreamParams), true);
        } else if (inviterId === STREAM_LOCAL_LINK_ID && !this.remoteStreamLinkId) {
          this.remoteStreamLinkId = invitedId;
          this.sendNotifyFormat();
          this.ready = true;
          this.resolveReady();
        }
      } else if (userData.length >= 12 && userData.readUInt32LE(0) === 0 && userData.readUInt32LE(4) === 3) {
        const releasedId = userData.readUInt32LE(8);
        if (releasedId === STREAM_LOCAL_LINK_ID || releasedId === CTRL_LOCAL_LINK_ID) {
          this.onPeerRelease(`link 0x${releasedId.toString(16)}`);
        }
      }
    }
  }

  private receiveAck(frame: Buffer, offset: number): void {
    const bitmapBytes = frame[1]! & 0x3f;
    if (offset + 4 + bitmapBytes > frame.length) return;
    const urgentAck = frame.readUInt16LE(offset) & 0x7fff;
    if (urgentAck >= P2PEX_SEQUENCE_MODULUS) return;
    const advance = (urgentAck - this.lastUrgentAck + P2PEX_SEQUENCE_MODULUS) % P2PEX_SEQUENCE_MODULUS;
    const outstanding = (this.urgentFragSeq - this.lastUrgentAck + P2PEX_SEQUENCE_MODULUS) % P2PEX_SEQUENCE_MODULUS;
    if (advance > outstanding) return;
    this.acksReceived += 1;
    this.lastUrgentAck = urgentAck;
    this.lastNormalAck = frame.readUInt16LE(offset + 2) & 0x7fff;

    // A set bit confirms receipt of the fragment at urgentAck + 1 + bit.
    let highestReceived = 0;
    for (let bit = 0; bit < bitmapBytes * 8; bit += 1) {
      if (!(frame[offset + 4 + (bit >> 3)]! & (0x80 >> (bit & 7)))) continue;
      highestReceived = bit + 1;
      this.urgentPending.delete((urgentAck + highestReceived) % P2PEX_SEQUENCE_MODULUS);
    }
    const now = performance.now();
    for (const [seq, pending] of this.urgentPending) {
      const distance = (seq - urgentAck + P2PEX_SEQUENCE_MODULUS) % P2PEX_SEQUENCE_MODULUS;
      if (distance === 0 || distance > P2PEX_SEQUENCE_MODULUS - P2PEX_URGENT_HISTORY) {
        this.urgentPending.delete(seq);
      } else if (!this.stopping && distance < highestReceived && pending.retries < 2 && now - pending.sentAt >= 80) {
        pending.sentAt = now;
        pending.retries += 1;
        pending.frame.writeUInt16LE(this.nextTxSeq(), 4);
        if (this.sendRaw(encodeP2pexFrame(pending.frame))) this.retransmissions += 1;
      }
    }
  }

  private onPeerRelease(resource: string): void {
    const message = `Vimtag RTDP peer released ${resource} after ${this.packetsSent} samples`;
    this.failReady(new Error(message));
    this.options.onDiagnostic?.('vimtag-rtdp-peer-release', message);
    void this.stop();
  }

  private sendNotifyFormat(): void {
    if (this.notifySent || !this.remoteCtrlLinkId || !this.remoteStreamLinkId) return;
    this.notifySent = true;
    const formatBuf = buildAacFormat28(this.sampleRate);
    const notifyParams = encodeMediaParams([
      ['notify.format.data', formatBuf],
      ['rtdp.event.type', 'ctrl'],
      ['rtdp.event.sub', 'notify.format'],
      ['rtdp.event.target.link_id', String(this.remoteStreamLinkId)],
    ]);
    this.sendLinkData(this.remoteCtrlLinkId, notifyParams, true);
  }

  private sendLinkKeepalive(remoteLinkId: number): void {
    const buf = Buffer.alloc(12);
    buf.writeUInt32LE(0, 0);
    buf.writeUInt32LE(4, 4);
    buf.writeUInt32LE(remoteLinkId >>> 0, 8);
    this.sendData(buf, false);
  }

  private sendLinkRelease(remoteLinkId: number): void {
    const buf = Buffer.alloc(12);
    buf.writeUInt32LE(0, 0);
    buf.writeUInt32LE(3, 4);
    buf.writeUInt32LE(remoteLinkId >>> 0, 8);
    this.sendData(buf, true);
  }

  private sendTunnelRelease(): boolean {
    const frame = Buffer.alloc(16);
    frame[0] = 0x12; // version 1, type 2 (tunnel release / disconnect)
    frame[1] = 0;
    frame.writeUInt16LE(this.peerAckSeq16 & 0xffff, 2);
    frame.writeUInt16LE(this.txSeq & 0xffff, 4);
    return this.sendRaw(encodeP2pexFrame(frame));
  }

  private sendLinkData(remoteLinkId: number, payload: Buffer, reliable: boolean): boolean {
    const pkt = Buffer.allocUnsafe(4 + payload.length);
    pkt.writeUInt32LE(remoteLinkId >>> 0, 0);
    payload.copy(pkt, 4);
    return this.sendData(pkt, reliable);
  }

  private sendData(userPayload: Buffer, reliable: boolean): boolean {
    // Urgent and normal fragments advance independently in libjni_mmec's send_fragment.
    if (reliable) this.urgentFragSeq = (this.urgentFragSeq + 1) % P2PEX_SEQUENCE_MODULUS;
    else this.normalFragSeq = (this.normalFragSeq + 1) % P2PEX_SEQUENCE_MODULUS;
    const fragSeq = reliable ? this.urgentFragSeq | P2PEX_URGENT_FLAG : this.normalFragSeq;
    const frame = Buffer.allocUnsafe(12 + userPayload.length);
    frame[0] = 0x1a;
    frame[1] = 0xc0;
    frame.writeUInt16LE(this.peerAckSeq16 & 0xffff, 2);
    frame.writeUInt16LE(this.nextTxSeq(), 4);
    frame.writeUInt16LE(fragSeq, 8);
    frame.writeUInt16LE(userPayload.length, 10);
    userPayload.copy(frame, 12);
    const sent = this.sendRaw(encodeP2pexFrame(frame));
    if (sent && reliable && !this.stopping) {
      this.urgentPending.set(this.urgentFragSeq, { frame, sentAt: performance.now(), retries: 0 });
      this.urgentPending.delete((this.urgentFragSeq - P2PEX_URGENT_HISTORY + P2PEX_SEQUENCE_MODULUS) % P2PEX_SEQUENCE_MODULUS);
    }
    return sent;
  }

  private nextTxSeq(): number {
    this.txSeq = (this.txSeq + 1) % P2PEX_SEQUENCE_MODULUS;
    return this.txSeq;
  }

  private sendAck(): void {
    const frame = Buffer.alloc(12);
    frame[0] = 0x1b;
    frame[1] = 0;
    frame.writeUInt16LE(this.peerAckSeq16 & 0xffff, 2);
    frame.writeUInt16LE(this.nextTxSeq(), 4);
    frame.writeUInt16LE(this.peerReliableAck & 0xffff, 8);
    frame.writeUInt16LE(this.peerUnreliableAck & 0xffff, 10);
    this.sendRaw(encodeP2pexFrame(frame));
  }

  private sendRaw(packet: Buffer): boolean {
    if (!this.socket || this.closed) return false;
    try {
      this.socket.send(packet, this.port, this.host);
      return true;
    } catch {
      return false;
    }
  }

  private resolveReady(): void {
    const pending = this.pendingReady;
    if (!pending) return;
    this.pendingReady = undefined;
    clearTimeout(pending.timer);
    pending.resolve();
  }

  private failReady(error: Error): void {
    const pending = this.pendingReady;
    if (!pending) return;
    this.pendingReady = undefined;
    clearTimeout(pending.timer);
    pending.reject(error);
  }
}
