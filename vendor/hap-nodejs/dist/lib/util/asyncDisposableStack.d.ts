/**
 * A container of async and sync disposable resources that disposes them last in, first out, awaiting each before the next, when it is disposed itself. The
 * `implements` clause binds the class to the platform's `AsyncDisposableStack`, and the compiler holds it to the contract its name promises.
 */
export declare class AsyncDisposableStack implements InstanceType<typeof globalThis.AsyncDisposableStack> {
    #private;
    readonly [Symbol.toStringTag] = "AsyncDisposableStack";
    /**
     * Whether the stack has been disposed.
     */
    get disposed(): boolean;
    /**
     * Registers a resource whose disposal method runs when the stack is disposed: `[Symbol.asyncDispose]` when it has one, as the platform prefers, and
     * `[Symbol.dispose]` where that member is null or undefined, its return not awaited. Null and undefined pass through unregistered, and the method is
     * captured now and called with the value as its receiver: a later change to either member cannot change what runs.
     * @param value - The resource, or null or undefined to register nothing.
     * @returns The value, unchanged.
     */
    use<T extends AsyncDisposable | Disposable | null | undefined>(value: T): T;
    /**
     * Registers a value with the callback that disposes it, called with the value and awaited when it returns a promise, when the stack is disposed.
     * @param value - The value.
     * @param onDisposeAsync - The callback, given the value.
     * @returns The value, unchanged.
     */
    adopt<T>(value: T, onDisposeAsync: (value: T) => PromiseLike<void> | void): T;
    /**
     * Registers a callback to run when the stack is disposed, awaited when it returns a promise.
     * @param onDisposeAsync - The callback.
     */
    defer(onDisposeAsync: () => PromiseLike<void> | void): void;
    /**
     * Moves every pending disposer, in registration order, into a new stack and marks this one disposed without running any of them. After an acquisition
     * succeeds, the move hands its resources to a stack that outlives the scope whose stack would otherwise release them.
     * @returns The new stack, which owns the moved disposers.
     */
    move(): AsyncDisposableStack;
    /**
     * Disposes every registered resource, last in, first out, awaiting each before the next begins, and does nothing once the stack is disposed. Every
     * disposer runs when an earlier one rejects: one failure is rethrown once the sweep ends, and several chain through a `SuppressedError`, the newest
     * wrapping the rest.
     */
    disposeAsync(): Promise<void>;
    /**
     * Disposes the stack, which is what an `await using` declaration calls.
     */
    [Symbol.asyncDispose](): Promise<void>;
}
