/**
 * The bound an awaited delegate call is cut at. A service runs its commands one at a time: a call that never settles would hold every later write behind
 * it.
 */
export declare const DELEGATE_CALL_TIMEOUT: number;
/**
 * Awaits a delegate call until it settles or the signal aborts, answering its value, or undefined for a rejection or a cut. A late result is dropped.
 * @param pending - The delegate call's promise.
 * @param signal - The signal that cuts the wait.
 * @returns An object holding the call's value, or `undefined` when it rejected or the wait was cut.
 */
export declare function settleWithin<T>(pending: Promise<T>, signal: AbortSignal): Promise<{
    value: T;
} | undefined>;
/**
 * A delegate call's outcome within the delegate call bound, and whether the bound ended the wait.
 */
export interface BoundedSettlement<T> {
    /**
     * Whether the bound ended the wait, which holds only when neither the call nor the caller's signal ended it first.
     */
    readonly cutAtBound: boolean;
    /**
     * An object holding the call's value, or `undefined` when the call rejected or the wait was cut.
     */
    readonly outcome: {
        value: T;
    } | undefined;
}
/**
 * Awaits a delegate call until it settles, the caller's signal aborts or `DELEGATE_CALL_TIMEOUT` passes, the bound counted from this call. Time a command
 * spent queued before it takes nothing from its delegate's bound. A caller words its own warning on `cutAtBound`, because each sentence names its own service.
 * @param pending - The delegate call's promise.
 * @param signal - A signal that also cuts the wait, such as the session's or the service's own.
 * @returns The call's outcome and whether the bound cut the wait.
 */
export declare function settleWithinBound<T>(pending: Promise<T>, signal?: AbortSignal): Promise<BoundedSettlement<T>>;
