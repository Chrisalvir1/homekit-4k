import { Buffer } from 'node:buffer';
/**
 * A SEQUENCE of the elements, in the order given.
 * @param elements - The whole elements the sequence holds.
 * @returns The SEQUENCE element.
 */
export declare function sequence(...elements: Uint8Array[]): Buffer;
/**
 * A SET OF the elements, sorted by their encodings as X.690 11.6 requires of DER.
 * @param elements - The whole elements the set holds.
 * @returns The SET element.
 */
export declare function set(...elements: Uint8Array[]): Buffer;
/**
 * A non-negative INTEGER in the fewest octets, a leading zero octet keeping it positive when its high bit is set.
 * @param value - The integer.
 * @returns The INTEGER element.
 */
export declare function integer(value: bigint): Buffer;
/**
 * A BIT STRING of whole octets: its unused-bits octet is zero.
 * @param bytes - The string's octets.
 * @returns The BIT STRING element.
 */
export declare function bitString(bytes: Uint8Array): Buffer;
/**
 * An OBJECT IDENTIFIER from its dotted form, its first two arcs combined as 40 times the first plus the second, X.690 8.19.4.
 * @param dotted - The identifier's arcs joined by dots.
 * @returns The OBJECT IDENTIFIER element.
 */
export declare function objectIdentifier(dotted: string): Buffer;
/**
 * A UTF8String.
 * @param text - The string.
 * @returns The UTF8String element.
 */
export declare function utf8String(text: string): Buffer;
/**
 * A constructed context-specific element, which an empty list of elements leaves empty.
 * @param tagNumber - The tag number, written in the identifier octet itself.
 * @param elements - The whole elements it holds.
 * @returns The context-specific element.
 */
export declare function context(tagNumber: number, ...elements: Uint8Array[]): Buffer;
