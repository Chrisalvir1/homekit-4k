/**
 * Runs a handler once a signal aborts, and at once where it has aborted already, answering a registration whose disposal removes the listener. This is
 * the one way the library listens for an abort: a listener added to a signal that has aborted already never runs, which means a hand-written listener
 * misses that case unless its place checks the signal first.
 *
 * A lifetime holds the registration and disposes it where the lifetime ends without the abort, and a scope holds it with `using`, which disposes it as
 * the scope exits however it exits. The handler runs at most once, and runs before the call answers where the signal has aborted already: a handler
 * that disposes its own registration reads a binding declared before the call. Disposing the registration is safe to repeat, and does nothing once the
 * handler has run or where the signal had aborted at the call.
 * @param signal - The signal to listen on.
 * @param handler - Called once, at the abort or at once.
 * @returns The registration, whose disposal removes the listener.
 */
export declare function onAbort(signal: AbortSignal, handler: () => void): Disposable;
