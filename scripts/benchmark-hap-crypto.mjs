import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const hapCrypto = require('@homebridge/hap-nodejs/dist/lib/util/hapCrypto.js');
const nativeAvailable = (await import('node:crypto')).getCiphers().includes('chacha20-poly1305');
const providers = [
  ...(nativeAvailable ? [['NATIVE', new hapCrypto.NativeChaCha20Poly1305Provider()]] : []),
  ['PORTABLE', new hapCrypto.PortableChaCha20Poly1305Provider()],
];
const cases = [[64, 1000], [1024, 500], [65_536, 80], [1_048_576, 10]];
const results = [];
for (const [providerName, provider] of providers) {
  for (const [size, repetitions] of cases) {
    const key = randomBytes(32); const payload = randomBytes(size); let counter = 0n;
    const roundTrip = () => {
      const nonce = Buffer.alloc(8); nonce.writeBigUInt64LE(counter++);
      const sealed = provider.seal(key, nonce, null, payload);
      return provider.open(key, nonce, null, sealed.ciphertext, sealed.authTag);
    };
    for (let i = 0; i < 8; i++) roundTrip();
    const start = performance.now();
    for (let i = 0; i < repetitions; i++) roundTrip();
    const elapsedMs = performance.now() - start;
    results.push({ provider: providerName, payloadBytes: size, repetitions,
      roundTripsPerSecond: Math.round(repetitions * 1000 / elapsedMs),
      payloadMiBPerSecond: Number((size * repetitions / elapsedMs * 1000 / 1024 / 1024).toFixed(2)) });
  }
}
console.log(JSON.stringify({ runtime: { node: process.version, electron: process.versions.electron ?? null,
  openssl: process.versions.openssl ?? null }, nativeCipherAvailable: nativeAvailable, results }, null, 2));
