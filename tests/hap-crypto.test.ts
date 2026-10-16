import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

interface Sealed { ciphertext: Buffer; authTag: Buffer }
interface Provider { readonly name: 'NATIVE' | 'PORTABLE'; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, data: Buffer): Sealed;
  open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, tag: Buffer): Buffer }
interface EncryptionState { accessoryToControllerCount: number; controllerToAccessoryCount: number;
  accessoryToControllerKey: Buffer; controllerToAccessoryKey: Buffer; incompleteFrame?: Buffer }
interface HapCryptoModule {
  NativeChaCha20Poly1305Provider: new () => Provider;
  PortableChaCha20Poly1305Provider: new () => Provider;
  chacha20_poly1305_encryptAndSeal(key: Buffer, nonce: Buffer, aad: Buffer | null, data: Buffer): Sealed;
  chacha20_poly1305_decryptAndVerify(key: Buffer, nonce: Buffer, aad: Buffer | null, data: Buffer, tag: Buffer): Buffer;
  layerEncryptWithProvider(data: Buffer, state: EncryptionState, provider: Provider): Buffer;
  layerDecryptWithProvider(packet: Buffer, state: EncryptionState, provider: Provider): Buffer;
}
const require = createRequire(import.meta.url);
const hap = require('@homebridge/hap-nodejs/dist/lib/util/hapCrypto.js') as HapCryptoModule;
const portable = new hap.PortableChaCha20Poly1305Provider();
const nativeAvailable = (await import('node:crypto')).getCiphers().includes('chacha20-poly1305');
const native = nativeAvailable ? new hap.NativeChaCha20Poly1305Provider() : undefined;

test('RFC 8439 section 2.8.2 AEAD vector matches ciphertext and tag', () => {
  const key = Buffer.from('808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f', 'hex');
  const nonce = Buffer.from('070000004041424344454647', 'hex');
  const aad = Buffer.from('50515253c0c1c2c3c4c5c6c7', 'hex');
  const plaintext = Buffer.from("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.");
  const ciphertext = Buffer.from('d31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d63dbea45e8ca9671282fafb69da92728b1a71de0a9e060b2905d6a5b67ecd3b3692ddbd7f2d778b8c9803aee328091b58fab324e4fad675945585808b4831d7bc3ff4def08e4b7a9de576d26586cec64b6116', 'hex');
  const tag = Buffer.from('1ae10b594f09e26a7e902ecbd0600691', 'hex');
  for (const provider of [portable, ...(native ? [native] : [])]) {
    const sealed = provider.seal(key, nonce, aad, plaintext);
    assert.deepEqual(sealed.ciphertext, ciphertext);
    assert.deepEqual(sealed.authTag, tag);
    assert.deepEqual(provider.open(key, nonce, aad, ciphertext, tag), plaintext);
  }
});

test('native and portable seal/open are byte-identical across AAD and payload sizes', { skip: !native }, () => {
  for (const length of [0, 1, 31, 1024, 1025, 65_537]) {
    for (const aad of [null, Buffer.alloc(0), randomBytes(19)]) {
      const key = randomBytes(32); const nonce = randomBytes(12); const plaintext = randomBytes(length);
      const a = native!.seal(key, nonce, aad, plaintext); const b = portable.seal(key, nonce, aad, plaintext);
      assert.deepEqual(b.ciphertext, a.ciphertext); assert.deepEqual(b.authTag, a.authTag);
      assert.deepEqual(portable.open(key, nonce, aad, a.ciphertext, a.authTag), plaintext);
      assert.deepEqual(native!.open(key, nonce, aad, b.ciphertext, b.authTag), plaintext);
    }
  }
});

test('HAP short nonce is zero-left-padded identically for both providers', { skip: !native }, () => {
  const key = randomBytes(32); const nonce = Buffer.from('0807060504030201', 'hex');
  const padded = Buffer.concat([Buffer.alloc(4), nonce]); const aad = Buffer.from([4, 0]); const data = randomBytes(1025);
  assert.deepEqual(portable.seal(key, nonce, aad, data), native!.seal(key, padded, aad, data));
});

test('portable open rejects tampered ciphertext, AAD, tag and nonce', () => {
  const key = randomBytes(32); const nonce = randomBytes(12); const aad = Buffer.from('frame header');
  const data = randomBytes(1024); const sealed = portable.seal(key, nonce, aad, data);
  const changedCiphertext = Buffer.from(sealed.ciphertext); changedCiphertext[0] = changedCiphertext[0]! ^ 1;
  const changedTag = Buffer.from(sealed.authTag); changedTag[15] = changedTag[15]! ^ 1;
  const changedNonce = Buffer.from(nonce); changedNonce[0] = changedNonce[0]! ^ 1;
  assert.throws(() => portable.open(key, nonce, Buffer.from('other header'), sealed.ciphertext, sealed.authTag));
  assert.throws(() => portable.open(key, nonce, aad, changedCiphertext, sealed.authTag));
  assert.throws(() => portable.open(key, nonce, aad, sealed.ciphertext, changedTag));
  assert.throws(() => portable.open(key, changedNonce, aad, sealed.ciphertext, sealed.authTag));
});

test('HAP layer framing matches across providers and authenticates fragmented multi-frame packets', { skip: !native }, () => {
  const key = randomBytes(32); const input = randomBytes(3 * 1024 + 117);
  const a = { accessoryToControllerCount: 0, controllerToAccessoryCount: 0,
    accessoryToControllerKey: key, controllerToAccessoryKey: key };
  const b = { ...a };
  const nativePacket = hap.layerEncryptWithProvider(input, a, native!);
  const portablePacket = hap.layerEncryptWithProvider(input, b, portable);
  assert.deepEqual(portablePacket, nativePacket);
  const nativeReceive = { accessoryToControllerCount: 0, controllerToAccessoryCount: 0,
    accessoryToControllerKey: key, controllerToAccessoryKey: key };
  const portableReceive = { ...nativeReceive };
  assert.deepEqual(hap.layerDecryptWithProvider(nativePacket, portableReceive, portable), input);
  assert.deepEqual(hap.layerDecryptWithProvider(portablePacket, nativeReceive, native!), input);
  const fragmentedReceive = { accessoryToControllerCount: 0, controllerToAccessoryCount: 0,
    accessoryToControllerKey: key, controllerToAccessoryKey: key };
  assert.deepEqual(hap.layerDecryptWithProvider(portablePacket.subarray(0, 9), fragmentedReceive, portable), Buffer.alloc(0));
  assert.deepEqual(hap.layerDecryptWithProvider(portablePacket.subarray(9), fragmentedReceive, portable), input);
});

test('HAP wrapper preserves native-compatible contract and authenticates before returning plaintext', { skip: !native }, () => {
  const key = randomBytes(32); const nonce = Buffer.alloc(8); const aad = Buffer.from([0, 4]); const data = randomBytes(4096);
  const sealed = hap.chacha20_poly1305_encryptAndSeal(key, nonce, aad, data);
  assert.deepEqual(sealed, native!.seal(key, nonce, aad, data));
  assert.deepEqual(hap.chacha20_poly1305_decryptAndVerify(key, nonce, aad, sealed.ciphertext, sealed.authTag), data);
  const invalid = Buffer.from(sealed.authTag); invalid[0] = invalid[0]! ^ 0x80;
  assert.throws(() => hap.chacha20_poly1305_decryptAndVerify(key, nonce, aad, sealed.ciphertext, invalid));
});

test('provider selection supports AUTO, explicit portable, native-only and fail-closed OFF', () => {
  const script = 'const h=require("@homebridge/hap-nodejs/dist/lib/util/hapCrypto.js"); process.stdout.write(h.getCryptoProviderName())';
  const run = (preference: string) => spawnSync(process.execPath, ['-e', script], {
    cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, HOMEKIT4K_HAP_CRYPTO_PROVIDER: preference },
  });
  const automatic = run('auto');
  assert.equal(automatic.status, 0); assert.equal(automatic.stdout, nativeAvailable ? 'NATIVE' : 'PORTABLE');
  const forcedPortable = run('portable');
  assert.equal(forcedPortable.status, 0); assert.equal(forcedPortable.stdout, 'PORTABLE');
  const disabled = run('off');
  assert.equal(disabled.status, 0); assert.equal(disabled.stdout, 'UNAVAILABLE');
  const nativeOnly = run('native');
  assert.equal(nativeOnly.status, 0); assert.equal(nativeOnly.stdout, nativeAvailable ? 'NATIVE' : 'UNAVAILABLE');
});
