import { Buffer } from 'node:buffer';
export { writeUInt16, writeUInt32 } from '../../util/tlv.js';
/**
 * The fields of one decoded TLV8 value by tag, a field that a delimiter repeats holding every entry.
 */
export type TLVFields = Record<number, Buffer | Buffer[]>;
/**
 * One field of a decoded TLV8 value, carried with its spec name so every error a reader throws names it.
 */
export interface TLVField {
    /**
     * The field's name in its spec table.
     */
    readonly name: string;
    /**
     * The field's value bytes.
     */
    readonly value: Buffer;
}
/**
 * Decodes a TLV8 buffer into its fields, a repeated field's entries kept apart rather than joined.
 * @param buffer - The TLV8 bytes.
 * @returns The fields by tag.
 */
export declare function decodeFields(buffer: Buffer): TLVFields;
/**
 * Decodes a base64 characteristic value into its TLV8 fields. A value that is not canonical base64, one that does not encode back to itself, is refused
 * with a `TypeError` whose message quotes none of the value, because a control point's value can carry a key and a refusal's message reaches a debug line.
 * @param value - The characteristic value.
 * @returns The fields by tag.
 */
export declare function decodeBase64Fields(value: string): TLVFields;
/**
 * Reads a field that may be absent.
 * @param fields - The decoded fields.
 * @param tag - The field's tag.
 * @param name - The field's spec name.
 * @returns The field, or undefined when it is absent.
 */
export declare function optionalField(fields: TLVFields, tag: number, name: string): TLVField | undefined;
/**
 * Reads a field the spec requires.
 * @param fields - The decoded fields.
 * @param tag - The field's tag.
 * @param name - The field's spec name.
 * @returns The field.
 */
export declare function requiredField(fields: TLVFields, tag: number, name: string): TLVField;
/**
 * Reads a repeated field's entries.
 * @param fields - The decoded fields.
 * @param tag - The field's tag.
 * @returns Each entry's bytes, none when the field is absent.
 */
export declare function listField(fields: TLVFields, tag: number): Buffer[];
/**
 * Reads a uint8 field.
 * @param field - The field.
 * @returns The integer.
 */
export declare function readUInt8(field: TLVField): number;
/**
 * Reads a little-endian uint16 field.
 * @param field - The field.
 * @returns The integer.
 */
export declare function readUInt16(field: TLVField): number;
/**
 * Reads a little-endian uint32 field.
 * @param field - The field.
 * @returns The integer.
 */
export declare function readUInt32(field: TLVField): number;
/**
 * Reads a little-endian uint64 field as a bigint, exact across the whole range.
 * @param field - The field.
 * @returns The integer.
 */
export declare function readUInt64(field: TLVField): bigint;
/**
 * Reads a boolean field, one byte holding 0 or 1.
 * @param field - The field.
 * @returns The boolean.
 */
export declare function readBoolean(field: TLVField): boolean;
/**
 * Reads a sixteen-byte UUID data field.
 * @param field - The field.
 * @returns The UUID in its lowercase canonical form.
 */
export declare function readUUID(field: TLVField): string;
/**
 * Reads a UTF-8 string field.
 * @param field - The field.
 * @returns The string.
 */
export declare function readString(field: TLVField): string;
/**
 * Reads a one-byte enumerated field, refusing a value outside its set.
 * @param field - The field.
 * @param values - The set's values.
 * @returns The value read.
 */
export declare function readEnum<T extends number>(field: TLVField, values: ReadonlySet<number>): T;
/**
 * Writes a uint8, a value outside the range throwing the RangeError of the underlying `Buffer` write.
 * @param value - The integer.
 * @returns A new one-byte buffer.
 */
export declare function writeUInt8(value: number): Buffer;
/**
 * Writes a little-endian uint64 from a bigint, exact across the whole range.
 * @param value - The integer.
 * @returns A new eight-byte buffer.
 */
export declare function writeUInt64(value: bigint): Buffer;
/**
 * Writes a boolean as one byte holding 0 or 1.
 * @param value - The boolean.
 * @returns A new one-byte buffer.
 */
export declare function writeBoolean(value: boolean): Buffer;
/**
 * Writes a UUID as its sixteen bytes.
 * @param value - The UUID.
 * @param name - The field's spec name.
 * @returns A new sixteen-byte buffer.
 */
export declare function writeUUID(value: string, name: string): Buffer;
/**
 * Writes a string as UTF-8.
 * @param value - The string.
 * @returns A new buffer.
 */
export declare function writeString(value: string): Buffer;
/**
 * Encodes a field that may be absent, writing nothing when it is.
 * @param tag - The field's tag.
 * @param value - The field's bytes, or undefined when it is absent.
 * @returns The encoded item, or an empty buffer.
 */
export declare function encodeOptional(tag: number, value: Buffer | undefined): Buffer;
