import type { Flight } from './RecordStore.js';
import { RecordStore } from './RecordStore.js';
/**
 * Init options supported by {@link HAPFileStorage.initSync}.
 *
 * This is the subset of node-persist's init options which was ever functional for HAP-NodeJS's storage.
 * Passing any other node-persist option throws instead of being silently ignored.
 *
 * @group Model
 */
export interface HAPFileStorageInitOptions {
    /**
     * Path of the storage directory. If provided, it must be an absolute path.
     * If omitted, storage defaults to the directory `persist` inside the current working directory.
     */
    dir?: string;
}
/**
 * Minimal file storage, a drop-in replacement for the subset of `node-persist@0.0.12` which HAP-NodeJS used: `initSync`, `getItem`, `setItemSync` and
 * `removeItemSync`, beside the background methods `setItem`, `removeItem`, `idle` and `settled`.
 *
 * The on-disk layout is kept byte-for-byte compatible with node-persist 0.0.12:
 * one file per key inside the storage directory, named after the raw key (no hashing or escaping),
 * containing the bare `JSON.stringify` representation of the value. Values are read once
 * at {@link initSync} and served from memory afterwards, each read a fresh copy of what the store holds.
 *
 * Keys must therefore be plain filenames: one which names a subdirectory, escapes the storage directory
 * or starts with a dot is rejected rather than written somewhere it could never be read back from.
 *
 * A save through {@link setItem} or {@link removeItem} changes memory at once and returns without touching the disk on the calling thread. One
 * background writer puts each record on disk, one write at a time for the whole store and the records in the order their wanted states first arose,
 * through a new temporary file readable by its owner alone, its bytes synced before it is renamed over the record's file and the directory synced after.
 * A burst of saves to one record is written once, and a state the disk already holds is not written at all. The promise a save answers settles once the
 * disk holds that state or a later one of the same record, and rejects where the write that would have covered it failed. Every promise the store hands
 * out is marked handled, which means a save nobody waits on never ends the process. A failed write is warned of once for its record until a write of it
 * succeeds, and is tried again at the record's next save. The process's exit writes, synchronously, every record whose state is not yet on disk.
 *
 * Writes are atomic, which node-persist's were not: see {@link setItemSync}.
 *
 * The library keeps its records in one of these, which {@link HAPStorage.storage} answers, unless the application gave it a store of its own through
 * {@link HAPStorage.setStore}.
 *
 * @group Model
 */
export declare class HAPFileStorage extends RecordStore {
    private dir;
    private readonly written;
    protected readonly retried: string;
    constructor();
    initSync(options?: HAPFileStorageInitOptions): void;
    /**
     * Returns a fresh copy of the value the store holds for the given key, read from memory.
     * node-persist's legacy `getItem(key, callback)` form throws, like every other removed API.
     *
     * The value is whatever was stored, or read from the file, under this key. Name the type you expect with `T`
     * and check it before relying on it; without `T` the value is typed as `any`, like node-persist did, so code
     * like `const info: MyInfo = storage.getItem(key)` keeps building.
     */
    getItem(key: string, ...legacyCallback: never[]): any;
    getItem<T>(key: string, ...legacyCallback: never[]): T | undefined;
    /**
     * Saves the given value in the background. Memory holds it from this call on, and nothing touches the disk on the calling thread. The value is
     * serialized here, which leaves what is stored untouched by any later change to the caller's object.
     * node-persist's legacy `setItem(key, value, callback)` form throws, like every other removed API, and so does a key which is not a plain filename.
     *
     * @returns A promise which settles once the disk holds this state or a later one of the same record, and rejects where the write that would have
     * covered it failed. It is marked handled: a save nobody waits on never ends the process.
     */
    setItem(key: string, value: any, ...legacyCallback: never[]): Promise<void>;
    /**
     * Removes the value of the given key in the background. Memory drops it from this call on, and nothing touches the disk on the calling thread.
     * node-persist's legacy `removeItem(key, callback)` form throws, like every other removed API, and so does a key which is not a plain filename.
     *
     * @returns A promise which settles once the disk holds no file for the key, or a later state of the same record, and rejects where the write that
     * would have covered it failed. It is marked handled: a removal nobody waits on never ends the process.
     */
    removeItem(key: string, ...legacyCallback: never[]): Promise<void>;
    /**
     * Persists the given value synchronously, and the value is safe on disk at the return: it is written to a new temporary file readable by its owner
     * alone, its bytes synced before the file is renamed over the target, and the storage directory synced after. An interrupted write or a power loss
     * leaves the previous contents intact instead of a truncated file, which matters because a truncated `AccessoryInfo` file reads back as an accessory
     * which lost its pairings.
     *
     * It throws where a step fails, and memory takes the new value only once it is on disk, which means a failed write never leaves an accessory that
     * reads as paired while the process runs and unpaired after a restart.
     *
     * A background write of the same key that is in flight is abandoned, its temporary file removed first, and a state of the key that is waiting for
     * the background writer is taken as this call's own: every save of the key that waits settles once this write returns. HAP-NodeJS itself calls
     * neither this nor {@link removeItemSync}: its saves go through {@link setItem} and {@link removeItem}, which wait for the drive off the calling thread.
     *
     * A step of that background write already on Node's file threads, the removal of the key's file or the set-aside of a file that did not parse,
     * cannot be stopped: the value is safe on disk at the return, can be lost to that step a moment later, and is written again once that write ends,
     * as is the value memory keeps where this call throws. A file being set aside at that moment may not be kept, as this call's value can be set aside
     * under the same name. At the process's exit the flush writes such a key, which a step still on the file threads can still take.
     */
    setItemSync(key: string, value: any): void;
    /**
     * Removes the file of this key and its in-memory value synchronously, and the removal is safe on disk at the return: the storage directory is synced
     * after the file goes. It throws where a step fails, and the in-memory value is only dropped once the file is gone.
     *
     * A background write of the same key that is in flight is abandoned, its temporary file removed first, and a state of the key that is waiting for
     * the background writer is taken as this call's own: every save of the key that waits settles once this removal returns. HAP-NodeJS itself calls
     * neither this nor {@link setItemSync}.
     *
     * A step of that background write already on Node's file threads, the removal of the key's file or the set-aside of a file that did not parse,
     * cannot be stopped, and changes nothing of the state this removal leaves. Where this call throws, the file of the value memory keeps can be lost to
     * that step a moment later, and is written again once that write ends; at the process's exit the flush writes it, which a step still on the file
     * threads can still take.
     */
    removeItemSync(key: string): void;
    protected describe(key: string): string;
    private static refuseCallback;
    /**
     * Rejects a key which is not a plain filename, before it reaches the filesystem.
     *
     * `path.join` would otherwise read a key as a path: `nested/key.json` writes into a subdirectory which
     * {@link initSync} skips, so the value comes back `undefined` after a restart, and `../escaped.json` writes
     * outside the storage directory altogether. node-persist 0.0.12 created such subdirectories too, but crashed
     * with `EISDIR` on the next load rather than losing the value quietly.
     *
     * A leading dot is rejected for the same reason: {@link initSync} skips dotfiles, so `.hidden` would be
     * written, served from memory while the process runs, and then be gone after a restart.
     */
    private static assertPlainKey;
    /**
     * Reads a storage file. A file which is not readable for this user gets an error which says how to fix it: the files are
     * readable by their owner only (they hold the pairing keys), so one start as another user, like root with sudo, leaves
     * files which the usual user cannot read anymore. A file which is gone by the time it is read reads as undefined.
     */
    private static read;
    /**
     * Whether the given path is a regular file, following symlinks.
     *
     * An entry which cannot be stat'ed at all, like a broken or circular symlink, is one to skip
     * rather than one to abort startup over.
     */
    private static isFile;
    protected write(flight: Flight): Promise<void>;
    private setAside;
    private removeLeftovers;
    private temporaryFile;
    private syncDirectory;
    private syncDirectoryNow;
    private writeNow;
    private setAsideNow;
    protected flushNow(): void;
    private takeOver;
    private covered;
    private giveBack;
    private queueBehindAbandoned;
    private static removeQuietly;
}
