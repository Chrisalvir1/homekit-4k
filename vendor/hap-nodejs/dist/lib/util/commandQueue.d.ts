/**
 * Runs commands one at a time, in the order they arrive. A command that awaits holds the queue until it settles. A command's rejection reaches only its
 * own caller, and the next command runs as if it had resolved. The queue sets no timer and no capacity: a command that must be bounded bounds its own
 * awaits.
 */
export declare class CommandQueue {
    private tail;
    /**
     * Runs a command once every command queued before it has settled.
     * @param command - The command, started only when its turn comes.
     * @returns The command's own result, or its rejection.
     */
    run<T>(command: () => Promise<T>): Promise<T>;
}
