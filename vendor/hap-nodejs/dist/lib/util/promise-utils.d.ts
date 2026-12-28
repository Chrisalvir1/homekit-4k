import type { EventEmitter } from 'node:events';
/**
 * @group Utils
 */
export declare function PromiseTimeout(timeout: number): Promise<void>;
/**
 * @group Utils
 */
export declare function awaitEventOnce<Obj extends EventEmitter, Event extends string, T>(element: Obj, event: Event, timeout?: number): Promise<T>;
/**
 * @group Utils
 */
export declare function awaitEventOnce<Obj extends EventEmitter, Event extends string>(element: Obj, event: Event, timeout?: number): Promise<void>;
/**
 * Renders a thrown value for a line, a string as itself and any other value as inspect renders it, because a plugin can throw or reject with something that
 * is not an Error. Inspect renders an error as its stack, followed by any properties of its own, and any other value as its contents. Its custom-inspect
 * hook stays off because that hook is code the value carries, and a value inspect still cannot render reads as a constant text...the failure reaches the
 * log whatever the delegate threw, rather than the renderer throwing in its place.
 *
 * @group Utils
 */
export declare function renderThrown(error: unknown): string;
/**
 * Logs a delegate's failure under the sentence its call site names, followed by the thrown value as {@link renderThrown} renders it. A call site that guards
 * plugin code itself, such as one that logs a first failure and counts the rest, logs through here too, and its line reads as every other delegate failure's.
 *
 * @group Utils
 */
export declare function logDelegateFailure(failure: string, error: unknown): void;
/**
 * Where a guard reports a delegate's failure: the sentence its call site names and the value the call threw or rejected with. A guard handed none logs
 * through {@link logDelegateFailure}, and a caller that reports elsewhere, such as a camera's reporter, hands its own. The guard's logic stands once for
 * every caller.
 *
 * @group Utils
 */
export type DelegateFailureReport = (failure: string, error: unknown) => void;
/**
 * Whether a value a delegate call returned is a promise or any other thenable, read as the promise protocol reads one: a value whose `then` is a function.
 * A plugin may implement a delegate method as async whatever the contract types it as returning, which is why a call site reads the answer through here before it
 * treats the answer as anything else.
 *
 * @group Utils
 */
export declare function isThenable(value: unknown): value is PromiseLike<unknown>;
/**
 * Logs the rejection of a promise a delegate call returned, under the sentence its call site names. A plugin may implement a delegate method as async though
 * the contract types it as returning nothing, and a rejection no handler takes ends the process, which is why a call site hands over whatever its call returned. A
 * synchronous throw stays the call site's, for a site whose own handler answers HomeKit for it. A call site that hands its delegate a cancel signal hands
 * it here too, and a rejection that settles while that signal reads aborted is not logged, since it follows the library's own abort rather than the
 * delegate's failure. A rejection is reported through `report`, which logs it where the call site hands none.
 *
 * @group Utils
 */
export declare function logDelegateRejection(result: unknown, failure: string, signal?: AbortSignal, report?: DelegateFailureReport): void;
/**
 * Runs one delegate call and logs a synchronous throw and a returned promise's rejection alike, under the sentence its call site names: a delegate's
 * failure stays the delegate's where nothing above the call answers for it. Each is reported through `report`, which logs it where the call site hands
 * none.
 *
 * @returns Whether the call threw synchronously, for a call site that answers for that failure besides reporting it. A rejection, which settles later,
 * answers false.
 * @group Utils
 */
export declare function callDelegate(call: () => unknown, failure: string, report?: DelegateFailureReport): boolean;
/**
 * Runs a controller's factory reset through {@link callDelegate} under one sentence naming its accessory: a throw from the reset, a plugin's listener
 * inside it among them, is logged once and the caller's own work runs on. Every factory reset the library calls goes through here, at a controller's
 * removal, at an unpairing and at a restore that cannot read a controller's stored data. It reads the reset alone, which is why it takes no controller
 * type.
 *
 * @param controller - The controller.
 * @param controller.handleFactoryReset - Its factory reset, which a controller may leave out.
 * @param name - The name of the controller's accessory, which the sentence opens with.
 * @group Utils
 */
export declare function callFactoryReset(controller: {
    handleFactoryReset?: () => void;
}, name: string): void;
/**
 * Calls each listener of an emitter's event in turn, in the order it was added, through {@link callDelegate}: nothing is awaited, a listener's throw or
 * the rejection of a promise it returns is reported under the sentence its call site names, and the next listener is still called. A listener added with
 * `once` is heard once, since its wrapper takes it off before it runs. Each failure is reported through `report`, which logs it where the call site hands
 * none.
 *
 * @returns Whether a listener threw synchronously.
 * @group Utils
 */
export declare function callListeners(emitter: EventEmitter, event: string, args: readonly unknown[], failure: string, report?: DelegateFailureReport): boolean;
