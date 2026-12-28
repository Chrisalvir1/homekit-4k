export interface Waiter {
    readonly reject: (error: unknown) => void;
    readonly resolve: () => void;
}
export interface Flight {
    readonly abort: AbortController;
    readonly key: string;
    temporary?: string;
    readonly text: string | undefined;
    readonly waiters: Waiter[];
}
/**
 * The half of the library's store that holds for every place its records are kept. Each record's wanted state is kept in memory as its text, which a
 * read parses afresh and a save takes at the call. One background writer saves each record, one write at a time for the whole store and the records in
 * the order their wanted states first arose: a burst of saves to one record is written once, and a state the store knows is saved is not written at
 * all. Each save answers a promise that settles once that state or a later one of the record is saved and rejects where the write that would have
 * covered it failed, marked handled. A failed write is warned of once for its record until a write of it succeeds, and is tried again at the record's
 * next save and at its settlement. What the process's exit does with a record not yet saved is the subclass's.
 *
 * A subclass supplies the steps that touch where the records are kept: the write of one record, what the process's exit does with the records not yet
 * saved, how a warning names a record, and when a failed write is tried again, as its warning says.
 */
export declare abstract class RecordStore {
    protected readonly data: Map<string, string>;
    protected readonly saved: Map<string, string | null>;
    protected readonly unreadable: Map<string, string>;
    private readonly warned;
    protected readonly queued: Map<string, Waiter[]>;
    protected readonly failed: Set<string>;
    protected readonly failureWarned: Set<string>;
    protected flight?: Flight;
    private draining;
    private readonly flushAtExit;
    /**
     * Returns a fresh copy of the value the store holds for the given key, read from memory, or undefined where it holds none. The first read of a key
     * whose record could not be used warns of it once.
     */
    getItem(key: string): unknown;
    /**
     * Saves the given value in the background. Memory holds it from this call on, and nothing is written on the calling thread. The value is serialized
     * here, which leaves what is stored untouched by any later change to the caller's object.
     *
     * @returns A promise which settles once this state or a later one of the same record is saved, and rejects where the write that would have covered it
     * failed. It is marked handled: a save nobody waits on never ends the process.
     */
    setItem(key: string, value: unknown): Promise<void>;
    /**
     * Removes the value of the given key in the background. Memory drops it from this call on, and nothing is written on the calling thread.
     *
     * @returns A promise which settles once the record is removed, or a later state of it is saved, and rejects where the write that would have covered it
     * failed. It is marked handled: a removal nobody waits on never ends the process.
     */
    removeItem(key: string): Promise<void>;
    /**
     * Settles once each record's state that is waiting to be saved at this call is saved, or its write has failed. It retries nothing and never rejects.
     * It serves the library's destroy, and the suites, which await it before they remove a storage directory.
     */
    idle(): Promise<void>;
    /**
     * The record's pending settlement: settled at once with nothing pending, and otherwise the write that covers the record's present state. Asked of a
     * record whose last write failed, it wakes the writer for that record again and answers that write, which is how a caller's unchanged save tries a
     * failed write again. It is marked handled, as every promise the store hands out is.
     */
    settled(key: string): Promise<void>;
    /**
     * Treats the record of a key whose value parses but holds no record of its kind as one which could not be read: what it holds is dropped from memory,
     * which reads the key as missing, and the key takes the same mark, which sets the record aside under a new name before anything is saved in its place.
     * Its warning, printed here and naming the record alone, stands for it at every later read of the key.
     *
     * @private
     */
    markUnreadable(key: string): void;
    protected abstract write(flight: Flight): Promise<void>;
    protected abstract flushNow(): void;
    protected abstract describe(key: string): string;
    protected abstract readonly retried: string;
    protected static serialize(key: string, value: unknown): string;
    protected matchesSaved(key: string): boolean;
    private want;
    private enqueue;
    private join;
    private static wait;
    protected wake(): void;
    private drain;
    private writeRecord;
    protected wrote(key: string, text: string | undefined): void;
    private warnFailure;
    protected track(): void;
    private warnIgnored;
    protected warnKeptAside(key: string, unusable: string, aside: string): void;
    protected static resolve(waiters: Waiter[]): void;
    private static reject;
}
