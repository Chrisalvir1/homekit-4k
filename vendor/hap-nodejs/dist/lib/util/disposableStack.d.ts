/**
 * The spec's `SuppressedError` constructor, which links a newer failure to the one it supersedes: a disposal that fails more than once loses none of its
 * failures. Both `new SuppressedError(error, suppressed)` and `SuppressedError(error, suppressed)` construct, and an instance is an `Error` named
 * `SuppressedError`. The one type assertion is a boundary the compiler cannot check: only a class carries a construct signature and a class refuses the bare
 * call. The construct half rests on the duality rows and the differential oracle against the platform global.
 */
export declare const SuppressedError: SuppressedErrorConstructor;
/**
 * Builds the `SuppressedError` that links a newer disposal failure to the one it supersedes, for this stack and the async stack, which owe their callers the
 * same aggregation.
 * @param error - The newest failure.
 * @param suppressed - The failure it supersedes.
 * @returns The chained error.
 */
export declare function createSuppressedError(error: unknown, suppressed: unknown): unknown;
/**
 * A container of disposable resources that disposes them last in, first out, when it is disposed itself. The `implements` clause binds the class to the
 * platform's `DisposableStack`, and the compiler holds it to the contract its name promises.
 */
export declare class DisposableStack implements InstanceType<typeof globalThis.DisposableStack> {
    #private;
    readonly [Symbol.toStringTag] = "DisposableStack";
    /**
     * Whether the stack has been disposed.
     */
    get disposed(): boolean;
    /**
     * Registers a resource whose `[Symbol.dispose]()` runs when the stack is disposed. Null and undefined pass through unregistered, and the dispose method is
     * captured now and called with the value as its receiver: a later change to the value's member cannot change what runs.
     * @param value - The resource, or null or undefined to register nothing.
     * @returns The value, unchanged.
     */
    use<T extends Disposable | null | undefined>(value: T): T;
    /**
     * Registers a value with the callback that disposes it, called with the value when the stack is disposed.
     * @param value - The value.
     * @param onDispose - The callback, given the value.
     * @returns The value, unchanged.
     */
    adopt<T>(value: T, onDispose: (value: T) => void): T;
    /**
     * Registers a callback to run when the stack is disposed.
     * @param onDispose - The callback.
     */
    defer(onDispose: () => void): void;
    /**
     * Moves every pending disposer, in registration order, into a new stack and marks this one disposed without running any of them. After an acquisition
     * succeeds, the move hands its resources to a stack that outlives the scope whose stack would otherwise release them.
     * @returns The new stack, which owns the moved disposers.
     */
    move(): DisposableStack;
    /**
     * Disposes every registered resource, last in, first out, and does nothing once the stack is disposed. Every disposer runs when an earlier one throws: one
     * failure is rethrown once the sweep ends, and several chain through a `SuppressedError`, the newest wrapping the rest.
     */
    dispose(): void;
    /**
     * Disposes the stack, which is what a `using` declaration calls.
     */
    [Symbol.dispose](): void;
}
