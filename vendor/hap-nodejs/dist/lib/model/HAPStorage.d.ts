import type { RecordStore } from './RecordStore.js';
import { HAPFileStorage } from './HAPFileStorage.js';
/**
 * A store an application keeps the library's records in, in place of the library's own files, given to the library through
 * {@link HAPStorage.setStore} before the library first uses its store.
 *
 * The library keeps its own copy of each record in memory, in front of the store. It asks {@link getItem} for a record the first time it reads it,
 * which for every record stored under an accessory's username is when the accessory is published, and answers every later read from that copy, which
 * is why the store is loaded before it is given and why a change made to the store directly afterwards is not seen. A record the library saves or
 * removes before it has read it is not asked for: the save or the removal reaches the store, and the library's copy holds the record from then on.
 *
 * A save changes the library's copy at once and reaches the store in the background through {@link setItem} or {@link removeItem}, one call at a time.
 * Each promise the store answers must settle: the library makes its next call only once the last has settled, and a promise that never settles holds
 * back every later save. Saves of one record reach the store in the order they were made, and a burst of them reaches it as its newest state alone. A
 * save that rejects is warned of once, and tried again at the record's next save and when its accessory is unpublished.
 *
 * Keys are opaque strings the library chooses. A value is a JSON value, which the store may keep as given, since the library keeps nothing of it.
 * Where the value the store holds for an accessory's pairing record or its identifier cache is no record of its kind, or a value the library reads has
 * no JSON form, the library starts the record anew and, before it saves over it, saves a copy under one more key, a dot, the record's key, `.corrupt-`
 * and the time in milliseconds, which it never reads. The copy is the value's JSON form, or the value itself where it has none.
 *
 * Nothing can be saved at the process's exit, which is why an application that gives the library a store awaits the `unpublish()` of each accessory it
 * published before it exits. The library warns at the exit of every record still waiting to be saved.
 *
 * @group Model
 */
export interface HAPStore {
    /**
     * Answers at once the value last saved under the key, or `undefined` where none is. A promise is refused, because the library reads a record within
     * the call that reads it first. A store that cannot read a value throws rather than answering `undefined`, which would read as no record and be saved
     * over: the throw fails that call, an accessory's publish rejecting with it, and the key is asked for again at its next read.
     *
     * @param key - The record's key.
     */
    getItem(key: string): unknown;
    /**
     * Saves a value under the key.
     *
     * @param key - The record's key.
     * @param value - A JSON value, which the store may keep as given. Under the key of a damaged record's copy it is that record's JSON form, or the
     * value the store itself answered where it has none.
     * @returns A promise which settles once the value is saved and rejects where it could not be saved.
     */
    setItem(key: string, value: unknown): Promise<void>;
    /**
     * Removes the value saved under the key, where one is.
     *
     * @param key - The record's key.
     * @returns A promise which settles once no value is saved under the key and rejects where it could not be removed.
     */
    removeItem(key: string): Promise<void>;
}
/**
 * @group Model
 */
export declare class HAPStorage {
    private static readonly INSTANCE;
    private localStore?;
    private customStoragePath?;
    private applicationStore?;
    /**
     * The library's file store, which keeps its records in the folder {@link setCustomStoragePath} set, or in `persist` in the working directory. It is
     * built at the first call and kept once it has read its files. A process that gave the library a store of its own through {@link setStore} has no file
     * store, and the call throws.
     */
    static storage(): HAPFileStorage;
    /**
     * Sets the folder the library keeps its records in, an absolute path, in place of `persist` in the working directory. The process chooses once,
     * before the library first uses its store: a path is refused once the library's store is in use and in a process that gave the library a store of its
     * own through {@link setStore}, and a path set again before then replaces the one before it.
     *
     * @param path - The folder's absolute path.
     */
    static setCustomStoragePath(path: string): void;
    /**
     * Gives the library a store of its own to keep its records in, in place of the library's files. The process chooses once, before the library first
     * uses its store: a store is refused in a process that set a path through {@link setCustomStoragePath}, a second store is refused, and a store is
     * refused once the library's store is in use. An application that gives a store awaits each published accessory's `unpublish()` before it exits.
     *
     * @param store - The application's store.
     * @throws TypeError for a store whose `getItem`, `setItem` or `removeItem` is not a function.
     */
    static setStore(store: HAPStore): void;
    /**
     * The store every record of the library reads and saves through: the application's where one was given, and the library's file store otherwise.
     *
     * @private
     */
    static records(): RecordStore;
    storage(): HAPFileStorage;
    /**
     * The store every record of the library reads and saves through: the application's where one was given, and the library's file store otherwise.
     *
     * @private
     */
    records(): RecordStore;
    /**
     * Warn early if the persist directory cannot be written to.
     *
     * Without this the first sign of trouble is a publish failing with an
     * unrelated-looking error, which is what happens when a container that
     * previously ran as root is switched to a non-root user and the existing
     * AccessoryInfo/IdentifierCache files stay owned by root.
     *
     * Only warns — an unwritable directory is not necessarily fatal at this
     * point, and throwing here would break consumers that never write.
     */
    private checkStorageIsWritable;
    setCustomStoragePath(path: string): void;
    /**
     * Gives this HAPStorage a store, as the static `setStore` gives the process's one. The library reads the process's one alone.
     *
     * @private
     */
    setStore(store: HAPStore): void;
}
