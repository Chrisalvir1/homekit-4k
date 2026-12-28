/**
 * The form a noun takes beside a count: the singular at one and the plural at every other count, zero among them.
 * @param count - The count the noun stands beside.
 * @param singular - The noun's singular.
 * @param plural - The noun's plural, the singular with "s" unless stated.
 * @returns The noun in the form its count takes.
 */
export declare function nounFor(count: number, singular: string, plural?: string): string;
/**
 * A count, a space and its noun in the form the count takes, as "1 segment" and "3 segments".
 * @param count - The count.
 * @param singular - The noun's singular.
 * @param plural - The noun's plural, the singular with "s" unless stated.
 * @returns The count and its noun.
 */
export declare function counted(count: number, singular: string, plural?: string): string;
