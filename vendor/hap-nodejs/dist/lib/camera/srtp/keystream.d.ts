import type { Cipheriv } from 'node:crypto';
import { Buffer } from 'node:buffer';
/**
 * Creates the long-lived cipher that turns counter blocks into keystream under one key.
 * @param key - The AES-128 key.
 * @returns The cipher, padding off: every update returns exactly the blocks it was given.
 */
export declare function createKeystreamCipher(key: Buffer): Cipheriv;
/**
 * XORs into `data`, in place, the AES-CM keystream of the counter blocks that count up from `iv`: block `j` is `iv` with `j` in its last two octets,
 * big-endian. The blocks are encrypted as many at a time as `counters` holds, looping until `data` is covered, and a payload of any length takes the same
 * path a feed packet takes in one update.
 * @param cipher - The keystream cipher, from {@link createKeystreamCipher}.
 * @param iv - The packet's IV, its last two octets zero.
 * @param data - The octets to encrypt or decrypt.
 * @param counters - The work buffer the counter blocks are written to, a whole number of blocks long.
 */
export declare function applyKeystream(cipher: Cipheriv, iv: Buffer, data: Buffer, counters: Buffer): void;
/**
 * Derives one session value from the master key and salt, RFC 3711 4.3.1 at a key derivation rate of zero: the master salt with `label` XORed into its
 * eighth octet and two zero octets appended is the IV of the keystream the master key generates, and the value is the first `length` octets of it.
 * @param masterKey - The 16-octet master key.
 * @param masterSalt - The 14-octet master salt.
 * @param label - The value's label: 0, 1 and 2 for the RTP encryption key, authentication key and salt, 3, 4 and 5 for SRTCP's.
 * @param length - The value's length in octets.
 * @returns The session value.
 */
export declare function deriveSessionKey(masterKey: Buffer, masterSalt: Buffer, label: number, length: number): Buffer;
