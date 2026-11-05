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
            resolve(args.length
                ? (args.length === 1
                    ? args[0]
                    : args)
                : undefined);
        };
        timeoutId = setTimeout(() => {
            element.removeListener(event, resolveListener);
            reject(new Error(`awaitEvent for event ${event} timed out!`));
        }, timeout);
        element.once(event, resolveListener);
    });
}
//# sourceMappingURL=promise-utils.js.map