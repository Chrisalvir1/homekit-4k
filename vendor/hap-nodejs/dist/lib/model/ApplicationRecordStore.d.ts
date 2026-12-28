import type { HAPStore } from './HAPStorage.js';
import type { Flight } from './RecordStore.js';
import { RecordStore } from './RecordStore.js';
/**
 * The library's store over a store an application gave it through `HAPStorage.setStore`: the memory, the background writer, the retry and the handled
 * promises every store of the library shares, with the application's store's methods as the place each record is kept. The application's store has no
 * listing, which is why a record is asked of it at the first read of its key alone, and memory holds the record from then on. A save or a removal asks
 * it for nothing: a record saved or removed before any read of it is in a state this store does not know, which the save or the removal reaches, and
 * memory holds it from then on as well. A key the library's own records use goes to the application's store as it is.
 */
export declare class ApplicationRecordStore extends RecordStore {
    private readonly store;
    private readonly held;
    private readonly damaged;
    protected readonly retried: string;
    constructor(store: HAPStore);
    getItem(key: string): unknown;
    setItem(key: string, value: unknown): Promise<void>;
    removeItem(key: string): Promise<void>;
    markUnreadable(key: string): void;
    protected write(flight: Flight): Promise<void>;
    protected flushNow(): void;
    protected describe(key: string): string;
    private load;
    private holdUnread;
    private setAside;
}
