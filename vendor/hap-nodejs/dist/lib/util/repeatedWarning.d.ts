/**
 * A warning that is due.
 */
export interface DueWarning {
    /**
     * How many occurrences the warning covers since the last warning, this one among them, absent on the first warning.
     */
    readonly since?: number;
}
/**
 * The rule every warning of something that repeats follows, held for one thing that repeats: the warning is due at the first occurrence, and after it only
 * once the interval has passed on the clock since the last warning, then counting every occurrence since that warning, this one among them. Whatever
 * repeats cannot flood the console or a camera's channel, and a warning of something that goes on repeating is never quiet for longer than the interval.
 * Each occurrence reads the clock itself and no timer is armed, and a clock set back reads as the interval passed.
 */
export declare class RepeatedWarning {
    private warnedAt?;
    private count;
    /**
     * Counts an occurrence and answers whether its warning is due.
     * @returns The warning that is due, or undefined while the interval since the last warning runs.
     */
    occur(): DueWarning | undefined;
    /**
     * Forgets the last warning, which makes the next occurrence's warning due at once, as the first one is.
     */
    reset(): void;
}
