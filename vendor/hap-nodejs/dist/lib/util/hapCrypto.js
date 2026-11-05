/* global NodeJS */
import assert from 'node:assert';
import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import process from 'node:process';
import hkdf from 'futoin-hkdf';
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
function privateKeyObject(prefix, key) {
    return crypto.createPrivateKey({
        key: Buffer.concat([prefix, key]),
        format: 'der',
        type: 'pkcs8',
    });
}
function publicKeyObject(prefix, key) {
    return crypto.createPublicKey({
        key: Buffer.concat([prefix, key]),
        format: 'der',
        type: 'spki',
    });
}
function rawKey(key) {
    return key.export({
        format: 'der',
        type: key.type === 'private'
            ? 'pkcs8'
            : 'spki',
    }).subarray(-32);
}
/**
 * @group Cryptography
 */
export function generateCurve25519KeyPair() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
    return {
        publicKey: rawKey(publicKey),
        secretKey: rawKey(privateKey),
    };
}
/**
 * @group Cryptography
 */
export function generateCurve25519SharedSecKey(priKey, pubKey) {
    assert(priKey.length === 32, 'bad private key size');
    assert(pubKey.length === 32, 'bad public key size');
    try {
        return crypto.diffieHellman({
            privateKey: privateKeyObject(X25519_PKCS8_PREFIX, priKey),
            publicKey: publicKeyObject(X25519_SPKI_PREFIX, pubKey),
        });
    }
    catch (error) {
        // OpenSSL refuses a public key of small order, whose shared secret is all zeros; tweetnacl returned the zeros.
        // A paired peer can still complete pair verify by signing with its long-term key, but the resulting
        // session keys are derived from a publicly known zero secret; authentication does not preserve secrecy here.
        if (error.code === 'ERR_OSSL_FAILED_DURING_DERIVATION') {
            return Buffer.alloc(32);
        }
        throw error;
    }
}
/**
 * @group Cryptography
 */
export function generateEd25519KeyPair() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const rawPublicKey = rawKey(publicKey);
    return {
        publicKey: rawPublicKey,
        secretKey: Buffer.concat([
            rawKey(privateKey),
            rawPublicKey,
        ]),
    };
}
/**
 * Signs with the 64-byte secret key of an {@link Ed25519KeyPair}.
 *
 * @group Cryptography
 */
export function ed25519Sign(message, secretKey) {
    assert(secretKey.length === 64, 'bad secret key size');
    return crypto.sign(null, message, privateKeyObject(ED25519_PKCS8_PREFIX, secretKey.subarray(0, 32)));
}
/**
 * False also for a signature or public key of the wrong size, and for a public key that is no point on the curve.
 *
 * @group Cryptography
 */
export function ed25519Verify(message, signature, publicKey) {
    if (signature.length !== 64 || publicKey.length !== 32) {
        return false;
    }
    try {
        return crypto.verify(null, message, publicKeyObject(ED25519_SPKI_PREFIX, publicKey), signature);
    }
    catch (error) {
        return false;
    }
}
/**
 * @group Cryptography
 */
export function HKDF(hashAlg, salt, ikm, info, size) {
    return hkdf(ikm, size, { hash: hashAlg, salt, info });
}
const MAX_UINT32 = 0x00000000FFFFFFFF;
const MAX_INT53 = 0x001FFFFFFFFFFFFF;
function uintHighLow(number) {
    assert(number > -1 && number <= MAX_INT53, 'number out of range');
    assert(Math.floor(number) === number, 'number must be an integer');
    let high = 0;
    const signbit = number & 0xFFFFFFFF;
    const low = signbit < 0
        ? (number & 0x7FFFFFFF) + 0x80000000
        : signbit;
    if (number > MAX_UINT32) {
        high = (number - low) / (MAX_UINT32 + 1);
    }
    return [high, low];
}
/**
 * @group Utils
 */
export function writeUInt64LE(number, buffer, offset = 0) {
    const hl = uintHighLow(number);
    buffer.writeUInt32LE(hl[1], offset);
    buffer.writeUInt32LE(hl[0], offset + 4);
}
function normalizeNonce(nonce) {
    if (nonce.length < 12) {
        nonce = Buffer.concat([Buffer.alloc(12 - nonce.length, 0), nonce]);
    }
    if (nonce.length !== 12) {
        throw new RangeError('ChaCha20-Poly1305 requires a 12-byte nonce');
    }
    return nonce;
}
export class NativeChaCha20Poly1305Provider {
    name = 'NATIVE';
    seal(key, nonce, aad, plaintext) {
        const cipher = crypto.createCipheriv('chacha20-poly1305', key, normalizeNonce(nonce), { authTagLength: 16 });
        if (aad)
            cipher.setAAD(aad, { plaintextLength: plaintext.length });
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        return { ciphertext, authTag: cipher.getAuthTag() };
    }
    open(key, nonce, aad, ciphertext, authTag) {
        if (authTag.length !== 16)
            throw new RangeError('ChaCha20-Poly1305 requires a 16-byte authentication tag');
        const decipher = crypto.createDecipheriv('chacha20-poly1305', key, normalizeNonce(nonce), { authTagLength: 16 });
        if (aad)
            decipher.setAAD(aad, { plaintextLength: ciphertext.length });
        decipher.setAuthTag(authTag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    }
}
export class PortableChaCha20Poly1305Provider {
    name = 'PORTABLE';
    seal(key, nonce, aad, plaintext) {
        const sealed = chacha20poly1305(key, normalizeNonce(nonce), aad ?? undefined).encrypt(plaintext);
        return { ciphertext: Buffer.from(sealed.subarray(0, -16)), authTag: Buffer.from(sealed.subarray(-16)) };
    }
    open(key, nonce, aad, ciphertext, authTag) {
        if (authTag.length !== 16)
            throw new RangeError('ChaCha20-Poly1305 requires a 16-byte authentication tag');
        return Buffer.from(chacha20poly1305(key, normalizeNonce(nonce), aad ?? undefined).decrypt(Buffer.concat([ciphertext, authTag])));
    }
}
function selectCryptoProvider() {
    const preference = process.env.HOMEKIT4K_HAP_CRYPTO_PROVIDER ?? 'auto';
    if (!['auto', 'native', 'portable', 'off'].includes(preference)) {
        throw new Error('HOMEKIT4K_HAP_CRYPTO_PROVIDER must be auto, native, portable or off');
    }
    if (preference === 'off')
        return undefined;
    const nativeAvailable = crypto.getCiphers().includes('chacha20-poly1305');
    if (preference === 'native')
        return nativeAvailable ? new NativeChaCha20Poly1305Provider() : undefined;
    if (preference === 'portable')
        return new PortableChaCha20Poly1305Provider();
    return nativeAvailable ? new NativeChaCha20Poly1305Provider() : new PortableChaCha20Poly1305Provider();
}
const cryptoProvider = selectCryptoProvider();
export function getCryptoProviderName() { return cryptoProvider?.name ?? 'UNAVAILABLE'; }
function requireCryptoProvider() {
    if (!cryptoProvider)
        throw new Error('No permitted ChaCha20-Poly1305 provider is available in this runtime');
    return cryptoProvider;
}
// Security Layer Enc/Dec
/**
 * @group Cryptography
 */
export function chacha20_poly1305_decryptAndVerify(key, nonce, aad, ciphertext, authTag) {
    return requireCryptoProvider().open(key, nonce, aad, ciphertext, authTag);
}
/**
 * @group Cryptography
 */
export function chacha20_poly1305_encryptAndSeal(key, nonce, aad, plaintext) {
    return requireCryptoProvider().seal(key, nonce, aad, plaintext);
}
/**
 * @group Cryptography
 */
export function layerEncrypt(data, encryption) {
    return layerEncryptWithProvider(data, encryption, requireCryptoProvider());
}
export function layerEncryptWithProvider(data, encryption, provider) {
    const chunks = [];
    const total = data.length;
    for (let offset = 0; offset < total;) {
        const length = Math.min(total - offset, 0x400);
        const leLength = Buffer.alloc(2);
        leLength.writeUInt16LE(length, 0);
        const nonce = Buffer.alloc(8);
        writeUInt64LE(encryption.accessoryToControllerCount++, nonce, 0);
        const encrypted = provider.seal(encryption.accessoryToControllerKey, nonce, leLength, data.subarray(offset, offset + length));
        offset += length;
        chunks.push(leLength, encrypted.ciphertext, encrypted.authTag);
    }
    return Buffer.concat(chunks);
}
/**
 * @group Cryptography
 */
export function layerDecrypt(packet, encryption) {
    return layerDecryptWithProvider(packet, encryption, requireCryptoProvider());
}
export function layerDecryptWithProvider(packet, encryption, provider) {
    if (encryption.incompleteFrame) {
        packet = Buffer.concat([encryption.incompleteFrame, packet]);
        encryption.incompleteFrame = undefined;
    }
    const chunks = [];
    const total = packet.length;
    for (let offset = 0; offset < total;) {
        if (total - offset < 2) {
            encryption.incompleteFrame = packet.subarray(offset);
            break;
        }
        const realDataLength = packet.readUInt16LE(offset);
        const availableDataLength = total - offset - 2 - 16;
        if (realDataLength > availableDataLength) {
            encryption.incompleteFrame = packet.subarray(offset);
            break;
        }
        const nonce = Buffer.alloc(8);
        writeUInt64LE(encryption.controllerToAccessoryCount++, nonce, 0);
        const plaintext = provider.open(encryption.controllerToAccessoryKey, nonce, packet.subarray(offset, offset + 2), packet.subarray(offset + 2, offset + 2 + realDataLength), packet.subarray(offset + 2 + realDataLength, offset + 2 + realDataLength + 16));
        chunks.push(plaintext);
        offset += (18 + realDataLength);
    }
    return Buffer.concat(chunks);
}
//# sourceMappingURL=hapCrypto.js.map