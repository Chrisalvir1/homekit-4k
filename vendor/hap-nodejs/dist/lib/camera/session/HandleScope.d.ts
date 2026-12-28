import type { CameraReporter, FailureFields } from '../diagnostics/CameraReporter.js';
import type { ResourceScope } from '../StreamingOptions.js';
/**
 * The list of what a plugin registered on one handle the library gives it, and its release, which the handle's owner calls where the handle's life ends.
 * The release calls every cleanup in its one call, newest first, each through the reporter's guard and none awaited: a cleanup's throw or rejection is
 * a plugin-failure problem under the handle's sentence and every other cleanup is still called, and whatever the owner does after the release comes after
 * every cleanup has been called. A registration made once the release has begun is released in a microtask of its own. A resource a plugin makes after
 * the handle's end is still released, and the line after its registration runs first.
 */
export declare class HandleScope implements ResourceScope {
    private readonly failure;
    private readonly reporter;
    private readonly fields;
    private cleanups?;
    /**
     * Makes an open scope, which holds nothing until its first registration.
     * @param failure - The sentence a cleanup's throw or rejection is reported under.
     * @param reporter - The camera's reporter, which reports a cleanup's failure as the plugin's.
     * @param fields - What the handle concerns, which each failure of its cleanups carries.
     */
    constructor(failure: string, reporter: CameraReporter, fields: FailureFields);
    /**
     * Registers a disposable, its shape read first: null and undefined pass through, and the value's `[Symbol.asyncDispose]`, or its `[Symbol.dispose]`
     * where that member is null or undefined, is read as the value is registered and called on the value at the release, which means a method the value
     * takes later changes nothing. The member is chosen as the platform's own stacks choose it: a value whose chosen member is no function throws a
     * `TypeError`, open or released alike, and registers nothing.
     * @param value - The disposable, or null or undefined.
     * @returns The value, unchanged.
     */
    use<T extends AsyncDisposable | Disposable | null | undefined>(value: T): T;
    /**
     * Registers a function, called with no argument at the release. A value that is no function throws a `TypeError`, open or released alike, and registers
     * nothing.
     * @param release - The function.
     */
    defer(release: () => unknown): void;
    /**
     * Releases every registration, newest first, in this one call, and closes the scope before the first cleanup is called: a cleanup that registers
     * again is released in a microtask and a second release calls nothing.
     */
    release(): void;
    private register;
    private guard;
}
