/** Returns the message of a thrown value: its `message` when that is a string, otherwise the value as a string. */
export declare function errorMessage(error: unknown): string;
/** Returns the stack of a thrown value when it has one as a string, otherwise undefined. */
export declare function errorStack(error: unknown): string | undefined;
