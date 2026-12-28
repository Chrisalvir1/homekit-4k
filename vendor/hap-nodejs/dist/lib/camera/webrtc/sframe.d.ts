import { Buffer } from 'node:buffer';
export declare const FIRST_PAYLOAD = 128;
export declare const LAST_PAYLOAD = 64;
/**
 * A suite of HomeKit's streams: its identifier, which the key and salt derivations carry, and the length of its tag in octets.
 */
export interface SFrameSuite {
    readonly identifier: number;
    readonly tagLength: number;
}
/**
 * The suite a video stream is sealed under, identifier 6 with a ten-octet tag, outside RFC 9605's registry.
 */
export declare const SFRAME_VIDEO_SUITE: SFrameSuite;
/**
 * The suite an audio stream is sealed under, identifier 8 with a four-octet tag, outside RFC 9605's registry.
 */
export declare const SFRAME_AUDIO_SUITE: SFrameSuite;
/**
 * What one stream seals and opens under for one key ID: the stream's secret, the keys and the salt derived from it, the key ID its headers carry and its
 * suite.
 */
export interface SFrameStreamKeys {
    readonly authenticationKey: Buffer;
    readonly encryptionKey: Buffer;
    readonly keyId: bigint;
    readonly salt: Buffer;
    readonly secret: Buffer;
    readonly suite: SFrameSuite;
}
/**
 * An SFrame header as a ciphertext carries it: the key ID, the counter and the octets the header takes, the config byte among them.
 */
export interface SFrameHeader {
    readonly counter: bigint;
    readonly keyId: bigint;
    readonly length: number;
}
/**
 * Derives what one stream seals and opens under, each value once for the stream and its key ID.
 * @param stream - The stream's key ID, the session key, the SSRC that keys the stream and the stream's suite.
 * @param stream.keyId - The key ID the stream's headers carry, a 64-bit value.
 * @param stream.sessionKey - The session's key.
 * @param stream.ssrc - The SSRC that keys the stream: for a stream the camera sends, the SSRC the stream was set up with, which its section names, whatever
 * a packet's own SSRC reads; for a viewer's voice, which no section names, the voice stream's own SSRC.
 * @param stream.suite - The stream's suite.
 * @returns The stream's secret, keys and salt, with its key ID and suite.
 */
export declare function deriveStreamKeys(stream: {
    keyId: bigint;
    sessionKey: Buffer;
    ssrc: number;
    suite: SFrameSuite;
}): SFrameStreamKeys;
/**
 * Zeroes what a stream seals and opens under: its secret, both keys and its salt, every value its derivation made.
 * @param keys - The stream's keys.
 */
export declare function zeroStreamKeys(keys: SFrameStreamKeys): void;
/**
 * Writes the SFrame header RFC 9605 defines for a key ID and a counter, each in its config byte's bits while under 8 and otherwise after it.
 * @param keyId - The key ID.
 * @param counter - The counter.
 * @returns The header.
 */
export declare function sframeHeader(keyId: bigint, counter: bigint): Buffer;
/**
 * Reads the SFrame header RFC 9605 writes at a ciphertext's start: the key ID and the counter, each from its config byte's bits or from the octets after
 * it that the bits give the length of, and the octets the header takes.
 * @param ciphertext - The ciphertext.
 * @returns The header, or `undefined` for a ciphertext shorter than the header its config byte states, an empty one among them.
 */
export declare function readSFrameHeader(ciphertext: Buffer): SFrameHeader | undefined;
/**
 * The nonce a frame is sealed under: the stream's salt with the counter in eight octets laid over its last eight by XOR.
 * @param salt - The stream's salt.
 * @param counter - The frame's counter.
 * @returns The twelve-octet nonce.
 */
export declare function sframeNonce(salt: Buffer, counter: bigint): Buffer;
/**
 * Seals one whole frame under a stream's keys at a counter: the header, the frame encrypted under AES-256 in counter mode, and the tag, HMAC-SHA-512 over
 * the header's and the encrypted frame's lengths, the tag's length, the nonce, the header and the encrypted frame, cut to the suite's tag length.
 * @param keys - The stream's keys.
 * @param counter - The frame's counter, used once under the stream's key.
 * @param frame - The frame.
 * @returns The ciphertext, its header first and its tag last.
 * @throws RangeError for a counter past the widest a header carries.
 */
export declare function sealSFrame(keys: SFrameStreamKeys, counter: bigint, frame: Buffer): Buffer;
/**
 * Opens one ciphertext under a stream's keys: the tag is computed as the sealer computes it and compared with the ciphertext's own in constant time, and
 * the encrypted frame is decrypted, under the counter block the sealer builds from the header's counter, only once the tag holds. Nothing is decrypted
 * for a ciphertext that does not open.
 * @param keys - The stream's keys for the key ID the header names.
 * @param header - The ciphertext's header, as {@link readSFrameHeader} reads it.
 * @param ciphertext - The ciphertext, its header first and its tag last.
 * @returns The frame, in a buffer of its own, or `undefined` for a ciphertext shorter than its header and the suite's tag or one whose tag does not hold.
 */
export declare function openSFrame(keys: SFrameStreamKeys, header: SFrameHeader, ciphertext: Buffer): Buffer | undefined;
/**
 * Cuts a ciphertext into RTP payloads of at most a size, each a buffer of its own: the octet that marks the payload's place first, `0x80` on the first,
 * `0x00` on one in the middle, `0x40` on the last and `0xC0` on one that holds the ciphertext whole, then the ciphertext's octets.
 * @param ciphertext - The ciphertext.
 * @param payloadSize - The most octets a payload takes, its octet in front among them.
 * @returns The payloads, in order.
 */
export declare function sframePayloads(ciphertext: Buffer, payloadSize: number): Buffer[];
/**
 * The sealer of one stream: its keys, held from their derivation to its disposal, and its count, from zero, which every seal steps once. No count is
 * sealed twice under the stream's key whatever the stream's source or its viewer does.
 */
export declare class SFrameSealer implements Disposable {
    private readonly keys;
    private count;
    /**
     * Takes a stream's keys, which the sealer zeroes at its disposal.
     * @param keys - The stream's keys.
     */
    constructor(keys: SFrameStreamKeys);
    /**
     * Seals one whole frame at the stream's next count.
     * @param frame - The frame.
     * @returns The ciphertext.
     * @throws RangeError once the stream has sealed its widest count.
     */
    seal(frame: Buffer): Buffer;
    [Symbol.dispose](): void;
}
