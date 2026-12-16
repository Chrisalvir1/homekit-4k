import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeSFrameHeader, deriveHomeKitSFrameStreamBaseKey, encodeSFrameHeader, HomeKitSFrameCipher, HomeKitSFrameSession, HomeKitSFrameSuite, SFrameFrameCipher } from '../src/hksv3/SFrame.ts';

test('SFrame AES-128-GCM encryption matches RFC 9605 test vector 4', () => {
  const baseKey = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
  const plaintext = Buffer.from('draft-ietf-sframe-enc', 'ascii');
  const metadata = Buffer.from('IETF SFrame WG', 'ascii');
  const cipher = new SFrameFrameCipher(0x123n, baseKey, 0x4567n);
  try {
    assert.equal(cipher.encrypt(plaintext, metadata).toString('hex'),
      '9901234567b7412c2513a1b66dbb48841bbaf17f598751176ad847681a69c6d0b091c07018ce4adb34eb');
  } finally { cipher.close(); }
});

test('SFrame header uses compact inline and minimal extended KID/counter encodings', () => {
  for (const [kid, counter, expected] of [
    [0n, 0n, '00'], [7n, 7n, '77'], [8n, 8n, '880808'], [0x123n, 0x4567n, '9901234567'],
    [0xffff_ffff_ffff_ffffn, 0xffff_ffff_ffff_ffffn, 'ff'.repeat(17)],
  ] as const) {
    const encoded = encodeSFrameHeader(kid, counter);
    assert.equal(encoded.toString('hex'), expected);
    const decoded = decodeSFrameHeader(encoded);
    assert.deepEqual({ kid: decoded.kid, counter: decoded.counter, headerBytes: decoded.headerBytes },
      { kid, counter, headerBytes: encoded.length });
  }
  assert.throws(() => decodeSFrameHeader(Buffer.from('8000', 'hex')), /minimally encoded|truncated/u);
});

test('SFrame frame cipher round-trips, increments unique counters and authenticates metadata', () => {
  const key = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
  const sender = new SFrameFrameCipher(5n, key);
  const receiver = new SFrameFrameCipher(5n, key);
  try {
    const plaintext = Buffer.from([0, 1, 2, 3, 254, 255]);
    const first = sender.encrypt(plaintext, Buffer.from('audio'));
    const second = sender.encrypt(plaintext, Buffer.from('audio'));
    assert.equal(decodeSFrameHeader(first).counter, 0n);
    assert.equal(decodeSFrameHeader(second).counter, 1n);
    assert.deepEqual(receiver.decrypt(first, Buffer.from('audio')), plaintext);
    assert.throws(() => receiver.decrypt(first, Buffer.from('video')), /authenticate|unsupported|operation|bad decrypt/u);
    const tampered = Buffer.from(second); tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0x01;
    assert.throws(() => receiver.decrypt(tampered, Buffer.from('audio')));
  } finally { sender.close(); receiver.close(); }
});

test('SFrame frame cipher rejects invalid key sizes, bounds and use after close', () => {
  assert.throws(() => new SFrameFrameCipher(0n, Buffer.alloc(15)), /16 bytes/u);
  assert.throws(() => new SFrameFrameCipher(-1n, Buffer.alloc(16)), /unsigned 64-bit/u);
  const cipher = new SFrameFrameCipher(0n, Buffer.alloc(16));
  assert.throws(() => cipher.encrypt(Buffer.alloc(16 * 1024 * 1024 + 1)), /16 MiB/u);
  cipher.close(); cipher.close();
  assert.throws(() => cipher.encrypt(Buffer.alloc(0)), /closed/u);
});

test('HKSV3 derives distinct SSRC keys and protects video/audio with negotiated Apple suites', () => {
  const session = new HomeKitSFrameSession();
  const keyData = session.exportKeyData();
  const video = session.createVideoCipher(0x10203040);
  const audio = session.createAudioCipher(0x50607080);
  const videoPeer = new HomeKitSFrameCipher(keyData.kid,
    deriveHomeKitSFrameStreamBaseKey(keyData.key, 0x10203040), HomeKitSFrameSuite.AES_256_CTR_HMAC_SHA512_80);
  const audioPeer = new HomeKitSFrameCipher(keyData.kid,
    deriveHomeKitSFrameStreamBaseKey(keyData.key, 0x50607080), HomeKitSFrameSuite.AES_256_CTR_HMAC_SHA512_32);
  try {
    const videoFrame = Buffer.from('hevc-access-unit-with-length-prefixed-nals');
    const audioFrame = Buffer.from('opus-20ms-payload');
    const encryptedVideo = video.encrypt(videoFrame);
    const encryptedAudio = audio.encrypt(audioFrame);
    assert.deepEqual(videoPeer.decrypt(encryptedVideo), videoFrame);
    assert.deepEqual(audioPeer.decrypt(encryptedAudio), audioFrame);
    assert.notDeepEqual(deriveHomeKitSFrameStreamBaseKey(keyData.key, 0x10203040),
      deriveHomeKitSFrameStreamBaseKey(keyData.key, 0x50607080));
    const tampered = Buffer.from(encryptedVideo); tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 1;
    assert.throws(() => videoPeer.decrypt(tampered), /authentication tag/u);
    assert.throws(() => audioPeer.decrypt(encryptedVideo), /authentication tag|truncated/u);
  } finally { videoPeer.close(); audioPeer.close(); session.close(); }
});
