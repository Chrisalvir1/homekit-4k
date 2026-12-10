import { Buffer } from 'node:buffer';
export type Binary = Buffer | NodeJS.TypedArray | DataView;
export type BinaryLike = string | Binary;
export declare const BASE_UUID = "-0000-1000-8000-0026BB765291";
export declare function generate(data: BinaryLike): string;
export declare function isValid(UUID: string): boolean;
/**
 * Parses the uuid as a string from the given Buffer.
 * The parser will use the first 16 bytes.
 *
 * Throws a RangeError if the buffer holds fewer than 16 bytes.
 *
 * @param buf - The buffer to read from.
 */
export declare function unparse(buf: Buffer): string;
/**
 * Parses the uuid as a string from the 16 bytes of the given Buffer starting at the specified offset.
 * Throws a RangeError if the buffer holds fewer than 16 bytes from the offset on.
 *
 * @param buf - The buffer to read from.
 * @param offset - The offset in the buffer to start reading from.
 */
export declare function unparse(buf: Buffer, offset: number): string;
export declare function write(uuid: string): Buffer;
export declare function write(uuid: string, buf: Buffer, offset: number): Buffer;
export declare function toShortForm(uuid: string, base?: string): string;
export declare function toLongForm(uuid: string, base?: string): string;
