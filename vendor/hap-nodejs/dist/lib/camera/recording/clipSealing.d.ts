import type { CameraKeyPayload } from '../capabilities/provisioning.js';
import { Buffer } from 'node:buffer';
/**
 * The key a clip's segments, initialization and media alike, and its stated start are sealed under, and the identifier its playlists name it by.
 */
export interface ContentKey {
    /**
     * The AES-256-GCM key, thirty-two bytes.
     */
    readonly key: Buffer;
    /**
     * The key's identifier: the Camera Key's number shifted above 16 bits with the content key's tag set.
     */
    readonly identifier: bigint;
}
/**
 * Derives a clip's content key from the Camera Key a hub wrote: HKDF-SHA256 over the key with an empty salt and the content info, thirty-two bytes.
 * @param cameraKey - The Camera Key and its number.
 * @returns The content key and its identifier.
 * @throws RangeError for a key that is not thirty-two bytes long or a key number of 48 bits or more.
 */
export declare function contentKeyOf(cameraKey: CameraKeyPayload): ContentKey;
/**
 * The attributes of the key lines a clip's playlists carry, naming the key its segments are sealed under.
 * @param contentKey - The clip's content key.
 * @returns The method and the key's address, its identifier in lowercase hexadecimal.
 */
export declare function keyAttributes(contentKey: ContentKey): string;
/**
 * Seals one segment whole under a clip's content key, an initialization segment as a media segment is. A segment may be handed in parts, which are read
 * as they stand, in order, and never joined: the cipher reads each in turn, and the sealed buffer is the one copy of the segment's bytes.
 * @param contentKey - The clip's content key.
 * @param parts - The segment, whole or in parts, in order.
 * @returns A fresh random 16-byte IV, the AES-256-GCM ciphertext of the segment with no additional data, and the 16-byte tag.
 */
export declare function seal(contentKey: ContentKey, ...parts: readonly Uint8Array[]): Buffer;
/**
 * Seals a clip's start under its content key as the value of the date line its multivariant playlist carries: the start's ISO 8601 text in UTC, sealed as
 * {@link seal} seals a segment, its IV, ciphertext and tag each in standard base64 inside a JSON object that names the method and the key.
 * @param contentKey - The clip's content key.
 * @param start - The clip's start, in whole milliseconds since the Unix epoch.
 * @returns The standard base64 of the object as UTF-8, its members `method`, `iv`, `ciphertext`, `tag` and `kid` in that order, `kid` the key's
 * identifier as {@link keyAttributes} writes it in the key's address.
 */
export declare function sealStart(contentKey: ContentKey, start: number): string;
