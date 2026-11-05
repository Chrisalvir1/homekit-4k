import { createCipheriv, createHmac } from 'node:crypto';

const RTP_HEADER_BYTES = 12;
const AUTH_TAG_BYTES = 10;
const MAX_PACKET_INDEX = 0xffffffffffffn;

function aesCtr(key: Buffer, iv: Buffer, input: Buffer): Buffer {
  const cipher = createCipheriv('aes-128-ctr', key, iv);
  return Buffer.concat([cipher.update(input), cipher.final()]);
}

/** RFC 3711 AES-CM PRF key derivation for the default KDR=0 profile. */
export function deriveSrtpSessionKeys(masterKey: Buffer, masterSalt: Buffer): {
  encryptionKey: Buffer; authenticationKey: Buffer; sessionSalt: Buffer;
  srtcpEncryptionKey: Buffer; srtcpAuthenticationKey: Buffer; srtcpSessionSalt: Buffer;
} {
  if (masterKey.length !== 16 || masterSalt.length !== 14) throw new RangeError('SRTP AES-128 requires a 16-byte master key and 14-byte master salt');
  const derive = (label: number, bytes: number): Buffer => {
    // KDR=0: key_id is label || six zero bytes, right-aligned against the
    // 112-bit master salt; AES-CM input appends the mandatory 16 zero bits.
    const iv = Buffer.alloc(16);
    masterSalt.copy(iv, 0);
    iv[7] = iv[7]! ^ label;
    return aesCtr(masterKey, iv, Buffer.alloc(bytes));
  };
  return {
    encryptionKey: derive(0x00, 16), authenticationKey: derive(0x01, 20), sessionSalt: derive(0x02, 14),
    srtcpEncryptionKey: derive(0x03, 16), srtcpAuthenticationKey: derive(0x04, 20), srtcpSessionSalt: derive(0x05, 14),
  };
}

/** Outbound SRTP/SRTCP AES_CM_128_HMAC_SHA1_80 (RFC 3711, KDR=0). */
export class SrtpContext {
  private readonly encryptionKey: Buffer;
  private readonly authenticationKey: Buffer;
  private readonly sessionSalt: Buffer;
  private readonly srtcpEncryptionKey: Buffer;
  private readonly srtcpAuthenticationKey: Buffer;
  private readonly srtcpSessionSalt: Buffer;
  private roc = 0;
  private highestSequence?: number;
  private srtcpIndex = 0;
  private receiveRoc = 0;
  private receiveHighestSequence?: number;
  private receiveHighestIndex?: bigint;
  private receiveReplayWindow = 0n;

  constructor(masterKey: Buffer, masterSalt: Buffer) {
    if (masterKey.length !== 16 || masterSalt.length !== 14) throw new RangeError('SRTP AES-128 requires a 16-byte master key and 14-byte master salt');
    const keys = deriveSrtpSessionKeys(masterKey, masterSalt);
    this.encryptionKey = keys.encryptionKey;
    this.authenticationKey = keys.authenticationKey;
    this.sessionSalt = keys.sessionSalt;
    this.srtcpEncryptionKey = keys.srtcpEncryptionKey;
    this.srtcpAuthenticationKey = keys.srtcpAuthenticationKey;
    this.srtcpSessionSalt = keys.srtcpSessionSalt;
  }

  protect(rtpPacket: Buffer): Buffer {
    const payloadOffset = this.payloadOffset(rtpPacket);
    const sequence = rtpPacket.readUInt16BE(2);
    const ssrc = rtpPacket.readUInt32BE(8);
    const roc = this.packetRoc(sequence);
    const packetIndex = (BigInt(roc) << 16n) | BigInt(sequence);
    if (packetIndex > MAX_PACKET_INDEX) throw new RangeError('SRTP packet index exhausted');

    const protectedPacket = Buffer.from(rtpPacket);
    const payload = rtpPacket.subarray(payloadOffset);
    const encryptedPayload = aesCtr(this.encryptionKey, this.packetIv(this.sessionSalt, ssrc, packetIndex), payload);
    encryptedPayload.copy(protectedPacket, payloadOffset);
    const rocBytes = Buffer.alloc(4);
    rocBytes.writeUInt32BE(roc);
    const tag = createHmac('sha1', this.authenticationKey).update(protectedPacket).update(rocBytes).digest().subarray(0, AUTH_TAG_BYTES);
    return Buffer.concat([protectedPacket, tag]);
  }

  /** Authenticate and decrypt one inbound SRTP RTP packet (RFC 3711, 80-bit tag). */
  unprotect(rtpPacket: Buffer): Buffer {
    const payloadOffset = this.payloadOffset(rtpPacket);
    if (rtpPacket.length < payloadOffset + AUTH_TAG_BYTES) throw new RangeError('SRTP packet is shorter than its authentication tag');
    const body = rtpPacket.subarray(0, rtpPacket.length - AUTH_TAG_BYTES);
    const sequence = body.readUInt16BE(2);
    const ssrc = body.readUInt32BE(8);
    const highest = this.receiveHighestSequence;
    let roc = this.receiveRoc;
    if (highest !== undefined) {
      if (highest > 0x8000 && sequence < 0x8000 && highest - sequence > 0x8000) roc++;
      else if (highest < 0x8000 && sequence > 0x8000 && sequence - highest > 0x8000) roc = Math.max(0, roc - 1);
    }
    const rocBytes = Buffer.alloc(4); rocBytes.writeUInt32BE(roc);
    const expected = createHmac('sha1', this.authenticationKey).update(body).update(rocBytes).digest().subarray(0, AUTH_TAG_BYTES);
    if (!expected.equals(rtpPacket.subarray(rtpPacket.length - AUTH_TAG_BYTES))) throw new Error('SRTP authentication failed');
    const packetIndex = (BigInt(roc) << 16n) | BigInt(sequence);
    if (packetIndex > MAX_PACKET_INDEX) throw new RangeError('SRTP packet index exhausted');
    const highestIndex = this.receiveHighestIndex;
    const replayDistance = highestIndex === undefined || packetIndex > highestIndex ? undefined : highestIndex - packetIndex;
    if (replayDistance !== undefined && (replayDistance >= 64n || (this.receiveReplayWindow & (1n << replayDistance)) !== 0n)) {
      throw new Error('SRTP replayed or stale packet rejected');
    }
    const result = Buffer.from(body);
    aesCtr(this.encryptionKey, this.packetIv(this.sessionSalt, ssrc, packetIndex), body.subarray(payloadOffset)).copy(result, payloadOffset);
    if (highestIndex === undefined) { this.receiveHighestIndex = packetIndex; this.receiveReplayWindow = 1n; }
    else if (packetIndex > highestIndex) {
      const distance = packetIndex - highestIndex;
      this.receiveReplayWindow = distance >= 64n ? 1n : ((this.receiveReplayWindow << distance) | 1n) & ((1n << 64n) - 1n);
      this.receiveHighestIndex = packetIndex;
    } else this.receiveReplayWindow |= 1n << replayDistance!;
    if (highest === undefined || roc > this.receiveRoc || (roc === this.receiveRoc && sequence > highest)) {
      this.receiveRoc = roc; this.receiveHighestSequence = sequence;
    }
    return result;
  }

  protectRtcp(rtcpPacket: Buffer): Buffer {
    if (rtcpPacket.length < 8 || rtcpPacket[0]! >> 6 !== 2) throw new RangeError('Invalid RTCP v2 packet');
    const ssrc = rtcpPacket.readUInt32BE(4);
    const index = ++this.srtcpIndex & 0x7fffffff;
    const encryptedPayload = aesCtr(this.srtcpEncryptionKey, this.packetIv(this.srtcpSessionSalt, ssrc, BigInt(index)), rtcpPacket.subarray(8));
    const indexWord = Buffer.alloc(4);
    indexWord.writeUInt32BE((0x80000000 | index) >>> 0, 0);
    const body = Buffer.concat([rtcpPacket.subarray(0, 8), encryptedPayload, indexWord]);
    const tag = createHmac('sha1', this.srtcpAuthenticationKey).update(body).digest().subarray(0, AUTH_TAG_BYTES);
    return Buffer.concat([body, tag]);
  }

  close(): void {
    this.encryptionKey.fill(0);
    this.authenticationKey.fill(0);
    this.sessionSalt.fill(0);
    this.srtcpEncryptionKey.fill(0);
    this.srtcpAuthenticationKey.fill(0);
    this.srtcpSessionSalt.fill(0);
    this.roc = 0;
    this.highestSequence = undefined;
    this.srtcpIndex = 0;
    this.receiveRoc = 0;
    this.receiveHighestSequence = undefined;
    this.receiveHighestIndex = undefined;
    this.receiveReplayWindow = 0n;
  }

  private packetIv(saltBytes: Buffer, ssrc: number, packetIndex: bigint): Buffer {
    const salt = BigInt(`0x${saltBytes.toString('hex')}`) << 16n;
    const value = salt ^ (BigInt(ssrc) << 64n) ^ (packetIndex << 16n);
    const iv = Buffer.alloc(16);
    iv.writeBigUInt64BE((value >> 64n) & 0xffffffffffffffffn, 0);
    iv.writeBigUInt64BE(value & 0xffffffffffffffffn, 8);
    return iv;
  }

  private packetRoc(sequence: number): number {
    const highest = this.highestSequence;
    let packetRoc = this.roc;
    if (highest !== undefined) {
      if (highest > 0x8000 && sequence < 0x8000 && highest - sequence > 0x8000) packetRoc = this.roc + 1;
      else if (highest < 0x8000 && sequence > 0x8000 && sequence - highest > 0x8000) packetRoc = Math.max(0, this.roc - 1);
    }
    if (packetRoc >= this.roc && (highest === undefined || packetRoc > this.roc || sequence > highest)) {
      this.roc = packetRoc;
      this.highestSequence = sequence;
    }
    return packetRoc;
  }

  private payloadOffset(packet: Buffer): number {
    if (packet.length < RTP_HEADER_BYTES || packet[0]! >> 6 !== 2) throw new RangeError('Invalid RTP v2 packet');
    const csrcCount = packet[0]! & 0x0f;
    let offset = RTP_HEADER_BYTES + csrcCount * 4;
    if (offset > packet.length) throw new RangeError('Truncated RTP CSRC list');
    if ((packet[0]! & 0x10) !== 0) {
      if (offset + 4 > packet.length) throw new RangeError('Truncated RTP extension header');
      const extensionWords = packet.readUInt16BE(offset + 2);
      offset += 4 + extensionWords * 4;
      if (offset > packet.length) throw new RangeError('Truncated RTP extension data');
    }
    return offset;
  }
}
