import type { Buffer } from 'node:buffer';
import type { WebRTCReceiveKeysUpdate } from '../../WebRTCStreamManagement.js';
/**
 * The most keys a session's store holds, several times what a hub writes in one session. A store's memory stays bounded whatever a hub writes.
 */
export declare const RECEIVE_KEY_LIMIT = 64;
/**
 * The receive keys of one session: the SFrame keys a hub writes for what a viewer sends, each held by its key ID as the very buffer it was handed, and the
 * store is the one holder of a key's bytes. A key leaves the store zeroed, whichever way it leaves: removed, replaced by a key written under its ID,
 * dropped past the store's bound as the key written longest ago, or held at the store's disposal, which the session's teardown runs.
 */
export declare class ReceiveKeys implements Disposable {
    private readonly keys;
    /**
     * How many keys the store holds.
     */
    get size(): number;
    /**
     * The key held under a key ID.
     * @param keyId - The key ID.
     * @returns The key, or `undefined` for a key ID the store does not hold.
     */
    get(keyId: bigint): Buffer | undefined;
    /**
     * Applies an update's removals and then its additions, each addition held as the buffer it carries and none copied. Each key a removal names, each key
     * an addition replaces under its ID, and the key written longest ago once an addition takes the store past its bound, is zeroed and dropped.
     * @param update - The keys to add and the key IDs to remove.
     * @returns The key IDs whose keys the update zeroed, in the order zeroed.
     */
    update(update: WebRTCReceiveKeysUpdate): bigint[];
    /**
     * Zeroes and drops every key the store holds.
     */
    [Symbol.dispose](): void;
    private drop;
}
