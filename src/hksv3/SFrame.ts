import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

const MAX_U64 = 0xffff_ffff_ffff_ffffn;
const SFRAME_AES_128_GCM_SHA256_128 = 0x0004;
const SFRAME_KEY_BYTES = 16;
const SFRAME_NONCE_BYTES = 12;
const SFRAME_TAG_BYTES = 16;
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const MAX_METADATA_BYTES = 1024;

export interface SFrameKey {
  kid: bigint;
  /** RFC 9605 base_key, provisioned by the negotiated HomeKit SFrame key exchange. */
  baseKey: Buffer;
}

export interface ParsedSFrameHeader {
  kid: bigint;
  counter: bigint;
  headerBytes: number;
}

function assertUint64(value: bigint, label: string): void {
  if (value < 0n || value > MAX_U64) throw new RangeError(`${label} must be an unsigned 64-bit integer`);
}

function compactBytes(value: bigint): number {
  if (value <= 0xffn) return 1;
  if (value <= 0xffffn) return 2;
  if (value <= 0xff_ffffn) return 3;
  if (value <= 0xffff_ffffn) return 4;
  if (value <= 0xff_ffff_ffffn) return 5;
  if (value <= 0xffff_ffff_ffffn) return 6;
  if (value <= 0xff_ffff_ffff_ffffn) return 7;
  return 8;
}

function encodeCompact(value: bigint, bytes: number): Buffer {
  const out = Buffer.alloc(bytes);
  let remaining = value;
  for (let index = bytes - 1; index >= 0; index--) {
    out[index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  if (remaining !== 0n) throw new RangeError('Compact SFrame field overflow');
  return out;
}

function decodeCompact(value: Buffer): bigint {
  let result = 0n;
  for (const byte of value) result = (result << 8n) | BigInt(byte);
  return result;
}

/** RFC 9605 compact header; supports the full uint64 KID/counter space. */
export function encodeSFrameHeader(kid: bigint, counter: bigint): Buffer {
  assertUint64(kid, 'SFrame KID');
  assertUint64(counter, 'SFrame counter');
  const kidLength = kid <= 7n ? 0 : compactBytes(kid);
  const counterLength = counter <= 7n ? 0 : compactBytes(counter);
  const config = (kidLength ? 0x80 | ((kidLength - 1) << 4) : Number(kid) << 4) |
    (counterLength ? 0x08 | (counterLength - 1) : Number(counter));
  return Buffer.concat([Buffer.from([config]), ...(kidLength ? [encodeCompact(kid, kidLength)] : []),
    ...(counterLength ? [encodeCompact(counter, counterLength)] : [])]);
}

export function decodeSFrameHeader(data: Buffer): ParsedSFrameHeader {
  if (!data.length) throw new Error('SFrame ciphertext is missing its header');
  const config = data[0]!;
  let cursor = 1;
  let kid: bigint;
  if (config & 0x80) {
    const length = ((config >> 4) & 0x07) + 1;
    if (cursor + length > data.length) throw new Error('Truncated extended SFrame KID');
    const bytes = data.subarray(cursor, cursor + length); cursor += length;
    if (bytes[0] === 0) throw new Error('SFrame KID is not minimally encoded');
    kid = decodeCompact(bytes);
    if (kid <= 7n) throw new Error('SFrame KID must use inline encoding when its value is at most 7');
  } else kid = BigInt((config >> 4) & 0x07);

  let counter: bigint;
  if (config & 0x08) {
    const length = (config & 0x07) + 1;
    if (cursor + length > data.length) throw new Error('Truncated extended SFrame counter');
    const bytes = data.subarray(cursor, cursor + length); cursor += length;
    if (bytes[0] === 0) throw new Error('SFrame counter is not minimally encoded');
    counter = decodeCompact(bytes);
    if (counter <= 7n) throw new Error('SFrame counter must use inline encoding when its value is at most 7');
  } else counter = BigInt(config & 0x07);
  return { kid, counter, headerBytes: cursor };
}

function deriveKeyAndSalt(baseKey: Buffer, kid: bigint): { key: Buffer; salt: Buffer } {
  if (baseKey.length !== SFRAME_KEY_BYTES) throw new RangeError('HKSV SFrame AES-128 base key must be 16 bytes');
  assertUint64(kid, 'SFrame KID');
  const keyInfo = Buffer.concat([Buffer.from('SFrame 1.0 Secret key ', 'ascii'), encodeCompact(kid, 8), Buffer.from([0, SFRAME_AES_128_GCM_SHA256_128])]);
  const saltInfo = Buffer.concat([Buffer.from('SFrame 1.0 Secret salt ', 'ascii'), encodeCompact(kid, 8), Buffer.from([0, SFRAME_AES_128_GCM_SHA256_128])]);
  const key = Buffer.from(hkdfSync('sha256', baseKey, Buffer.alloc(0), keyInfo, SFRAME_KEY_BYTES));
  const salt = Buffer.from(hkdfSync('sha256', baseKey, Buffer.alloc(0), saltInfo, SFRAME_NONCE_BYTES));
  return { key, salt };
}

function counterNonce(salt: Buffer, counter: bigint): Buffer {
  const counterBytes = Buffer.alloc(SFRAME_NONCE_BYTES);
  counterBytes.writeBigUInt64BE(counter, SFRAME_NONCE_BYTES - 8);
  for (let index = 0; index < SFRAME_NONCE_BYTES; index++) counterBytes[index] = counterBytes[index]! ^ salt[index]!;
  return counterBytes;
}

/**
 * RFC 9605 AES_128_GCM_SHA256_128 frame cipher. Use one encryptor per unique
 * negotiated sending key; counters are monotonic and never reset on reoffer.
 * This encrypts one complete encoded frame, before its WebRTC packetization.
 */
export class SFrameFrameCipher {
  private readonly baseKey: Buffer;
  private readonly key: Buffer;
  private readonly salt: Buffer;
  private nextCounter: bigint;
  private closed = false;

  constructor(readonly kid: bigint, baseKey: Buffer, counterStart = 0n) {
    assertUint64(kid, 'SFrame KID'); assertUint64(counterStart, 'SFrame counter');
    const material = deriveKeyAndSalt(baseKey, kid);
    this.baseKey = Buffer.from(baseKey); this.key = material.key; this.salt = material.salt; this.nextCounter = counterStart;
  }

  encrypt(frame: Buffer, metadata = Buffer.alloc(0)): Buffer {
    this.assertOpen();
    this.validateInput(frame, metadata);
    if (this.nextCounter > MAX_U64) throw new RangeError('SFrame counter exhausted; negotiate a fresh key');
    const counter = this.nextCounter;
    const header = encodeSFrameHeader(this.kid, counter);
    const cipher = createCipheriv('aes-128-gcm', this.key, counterNonce(this.salt, counter), { authTagLength: SFRAME_TAG_BYTES });
    cipher.setAAD(metadata.length ? Buffer.concat([header, metadata]) : header, { plaintextLength: frame.length });
    const ciphertext = Buffer.concat([cipher.update(frame), cipher.final(), cipher.getAuthTag()]);
    this.nextCounter++;
    return Buffer.concat([header, ciphertext]);
  }

  decrypt(ciphertext: Buffer, metadata = Buffer.alloc(0)): Buffer {
    this.assertOpen();
    this.validateInput(ciphertext, metadata);
    const parsed = decodeSFrameHeader(ciphertext);
    if (parsed.kid !== this.kid) throw new Error('SFrame KID does not match the negotiated receive key');
    if (ciphertext.length < parsed.headerBytes + SFRAME_TAG_BYTES) throw new Error('SFrame ciphertext is shorter than its authentication tag');
    const header = ciphertext.subarray(0, parsed.headerBytes);
    const body = ciphertext.subarray(parsed.headerBytes, ciphertext.length - SFRAME_TAG_BYTES);
    const tag = ciphertext.subarray(ciphertext.length - SFRAME_TAG_BYTES);
    const decipher = createDecipheriv('aes-128-gcm', this.key, counterNonce(this.salt, parsed.counter), { authTagLength: SFRAME_TAG_BYTES });
    decipher.setAAD(metadata.length ? Buffer.concat([header, metadata]) : header, { plaintextLength: body.length });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true; this.baseKey.fill(0); this.key.fill(0); this.salt.fill(0); this.nextCounter = 0n;
  }

  private validateInput(frame: Buffer, metadata: Buffer): void {
    if (frame.length > MAX_FRAME_BYTES) throw new RangeError('SFrame frame exceeds the 16 MiB bound');
    if (metadata.length > MAX_METADATA_BYTES) throw new RangeError('SFrame authenticated metadata exceeds the 1 KiB bound');
  }

  private assertOpen(): void { if (this.closed) throw new Error('SFrame frame cipher is closed'); }
}

/** Cipher suites used by Apple's HKSV3 remote video path. These suite IDs are
 * registered by the SFrame IANA draft and are distinct from the RFC's GCM
 * default suite. */
export enum HomeKitSFrameSuite {
  AES_256_CTR_HMAC_SHA512_80 = 0x0006,
  AES_256_CTR_HMAC_SHA512_32 = 0x0008,
}

interface HomeKitSuiteParameters { tagLength: number; keyLength: number; hash: 'sha512' }
const HOMEKIT_SUITE_PARAMETERS: Record<HomeKitSFrameSuite, HomeKitSuiteParameters> = {
  [HomeKitSFrameSuite.AES_256_CTR_HMAC_SHA512_80]: { tagLength: 10, keyLength: 96, hash: 'sha512' },
  [HomeKitSFrameSuite.AES_256_CTR_HMAC_SHA512_32]: { tagLength: 4, keyLength: 96, hash: 'sha512' },
};
const RTP_STREAM_LABEL = Buffer.from('SFrame 1.0 RTP Stream', 'ascii');

function encodeFixed(value: bigint, length: number): Buffer {
  const result = Buffer.alloc(length);
  for (let index = length - 1; index >= 0; index--) { result[index] = Number(value & 0xffn); value >>= 8n; }
  if (value !== 0n) throw new RangeError('SFrame integer does not fit its fixed-width field');
  return result;
}

/** Apple derives an independent SFrame base key for every negotiated RTP SSRC. */
export function deriveHomeKitSFrameStreamBaseKey(groupKey: Buffer, ssrc: number): Buffer {
  if (!Number.isInteger(ssrc) || ssrc < 0 || ssrc > 0xffff_ffff) throw new RangeError('RTP SSRC must be uint32');
  if (groupKey.length !== 32) throw new RangeError('HKSV3 SFrame group key must be 32 bytes');
  const ssrcSalt = Buffer.alloc(4); ssrcSalt.writeUInt32BE(ssrc);
  return Buffer.from(hkdfSync('sha512', groupKey, ssrcSalt, RTP_STREAM_LABEL, 64));
}

function deriveHomeKitKeys(baseKey: Buffer, kid: bigint, suite: HomeKitSFrameSuite): { key: Buffer; nonceSalt: Buffer } {
  const parameters = HOMEKIT_SUITE_PARAMETERS[suite];
  if (!parameters) throw new Error(`Unsupported HKSV3 SFrame cipher suite ${suite}`);
  if (baseKey.length !== 64) throw new RangeError('SFrame RTP-stream base key must be 64 bytes');
  assertUint64(kid, 'SFrame KID');
  const suffix = Buffer.concat([encodeFixed(kid, 8), encodeFixed(BigInt(suite), 2)]);
  const keyInfo = Buffer.concat([Buffer.from('SFrame 1.0 Secret key ', 'ascii'), suffix]);
  const saltInfo = Buffer.concat([Buffer.from('SFrame 1.0 Secret salt ', 'ascii'), suffix]);
  return {
    key: Buffer.from(hkdfSync(parameters.hash, baseKey, Buffer.alloc(0), keyInfo, parameters.keyLength)),
    nonceSalt: Buffer.from(hkdfSync(parameters.hash, baseKey, Buffer.alloc(0), saltInfo, 12)),
  };
}

function homeKitNonce(salt: Buffer, counter: bigint): Buffer {
  const counterBytes = Buffer.alloc(salt.length); counterBytes.writeBigUInt64BE(counter, salt.length - 8);
  for (let i = 0; i < salt.length; i++) counterBytes[i] = counterBytes[i]! ^ salt[i]!;
  return counterBytes;
}

function ctrHmacTag(authKey: Buffer, aad: Buffer, encrypted: Buffer, nonce: Buffer, length: number): Buffer {
  const lengths = Buffer.alloc(24);
  lengths.writeBigUInt64BE(BigInt(aad.length), 0);
  lengths.writeBigUInt64BE(BigInt(encrypted.length), 8);
  lengths.writeBigUInt64BE(BigInt(length), 16);
  return createHmac('sha512', authKey).update(lengths).update(nonce).update(aad).update(encrypted).digest().subarray(0, length);
}

/** RFC 9605 AES-256-CTR/HMAC-SHA512 frame protection with HomeKit's
 * per-SSRC key derivation. Instantiate independently for each media SSRC. */
export class HomeKitSFrameCipher {
  private readonly key: Buffer;
  private readonly nonceSalt: Buffer;
  private counter = 0n;
  private closed = false;

  constructor(readonly kid: bigint, streamBaseKey: Buffer, readonly suite: HomeKitSFrameSuite) {
    const material = deriveHomeKitKeys(streamBaseKey, kid, suite);
    this.key = material.key; this.nonceSalt = material.nonceSalt;
  }

  encrypt(frame: Buffer): Buffer {
    this.assertOpen();
    if (frame.length > MAX_FRAME_BYTES) throw new RangeError('SFrame frame exceeds the 16 MiB bound');
    if (this.counter > MAX_U64) throw new RangeError('SFrame counter exhausted; negotiate a fresh key');
    const counter = this.counter++;
    const header = encodeSFrameHeader(this.kid, counter);
    const nonce = homeKitNonce(this.nonceSalt, counter);
    const encryptionKey = this.key.subarray(0, 32);
    const authenticationKey = this.key.subarray(32);
    const iv = Buffer.concat([nonce, Buffer.alloc(4)]);
    const cipher = createCipheriv('aes-256-ctr', encryptionKey, iv);
    const encrypted = Buffer.concat([cipher.update(frame), cipher.final()]);
    const tagLength = HOMEKIT_SUITE_PARAMETERS[this.suite].tagLength;
    const tag = ctrHmacTag(authenticationKey, header, encrypted, nonce, tagLength);
    return Buffer.concat([header, encrypted, tag]);
  }

  decrypt(protectedFrame: Buffer): Buffer {
    this.assertOpen();
    const parsed = decodeSFrameHeader(protectedFrame);
    if (parsed.kid !== this.kid) throw new Error('SFrame KID does not match negotiated key');
    const tagLength = HOMEKIT_SUITE_PARAMETERS[this.suite].tagLength;
    if (protectedFrame.length < parsed.headerBytes + tagLength) throw new Error('SFrame protected frame is truncated');
    const header = protectedFrame.subarray(0, parsed.headerBytes);
    const encrypted = protectedFrame.subarray(parsed.headerBytes, protectedFrame.length - tagLength);
    const tag = protectedFrame.subarray(protectedFrame.length - tagLength);
    const nonce = homeKitNonce(this.nonceSalt, parsed.counter);
    const expected = ctrHmacTag(this.key.subarray(32), header, encrypted, nonce, tagLength);
    if (tag.length !== expected.length || !tag.equals(expected)) throw new Error('SFrame authentication tag mismatch');
    const decipher = createDecipheriv('aes-256-ctr', this.key.subarray(0, 32), Buffer.concat([nonce, Buffer.alloc(4)]));
    return Buffer.concat([decipher.update(encrypted), decipher.final()]);
  }

  close(): void { if (this.closed) return; this.closed = true; this.key.fill(0); this.nonceSalt.fill(0); this.counter = 0n; }
  private assertOpen(): void { if (this.closed) throw new Error('SFrame cipher is closed'); }
}

/** Per-session HKSV3 key exchange material and independent video/audio ciphers. */
export class HomeKitSFrameSession {
  readonly kid = 0x100n;
  readonly groupKey = randomBytes(32);
  private readonly ciphers = new Set<HomeKitSFrameCipher>();
  private closed = false;

  createVideoCipher(ssrc: number): HomeKitSFrameCipher { return this.createCipher(ssrc, HomeKitSFrameSuite.AES_256_CTR_HMAC_SHA512_80); }
  createAudioCipher(ssrc: number): HomeKitSFrameCipher { return this.createCipher(ssrc, HomeKitSFrameSuite.AES_256_CTR_HMAC_SHA512_32); }
  exportKeyData(): { kid: bigint; key: Buffer } { if (this.closed) throw new Error('SFrame session is closed'); return { kid: this.kid, key: Buffer.from(this.groupKey) }; }
  close(): void { if (this.closed) return; this.closed = true; for (const cipher of this.ciphers) cipher.close(); this.ciphers.clear(); this.groupKey.fill(0); }

  private createCipher(ssrc: number, suite: HomeKitSFrameSuite): HomeKitSFrameCipher {
    if (this.closed) throw new Error('SFrame session is closed');
    const baseKey = deriveHomeKitSFrameStreamBaseKey(this.groupKey, ssrc);
    try { const cipher = new HomeKitSFrameCipher(this.kid, baseKey, suite); this.ciphers.add(cipher); return cipher; }
    finally { baseKey.fill(0); }
  }
}
