/**
 * @group Utils
 */
export function PromiseTimeout(timeout) {
    return new Promise((resolve) => {
        setTimeout(resolve, timeout);
    });
}
export function awaitEventOnce(element, event, timeout = 5000) {
    return new Promise((resolve, reject) => {
        let timeoutId;
        const resolveListener = (...args) => {
            clearTimeout(timeoutId);
            // the caller names the type of the event's payload: one argument resolves as itself, several as an array
            resolve(args.length
                ? (args.length === 1
                    ? args[0]
                    : args)
                : undefined);
        };
        timeoutId = setTimeout(() => {
            element.removeListener(event, resolveListener);
            reject(new Error(`awaitEventOnce for event ${event} timed out!`));
        }, timeout);
        element.once(event, resolveListener);
    });
}
//# sourceMappingURL=promise-utils.js.map