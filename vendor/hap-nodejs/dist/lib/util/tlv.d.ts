import { Buffer } from 'node:buffer';
/**
 * @group TLV8
 */
export type TLVEncodable = Buffer | number | string;
/**
 * @group TLV8
 */
export declare function encode(type: number, data: TLVEncodable | TLVEncodable[], ...args: (number | TLVEncodable | TLVEncodable[])[]): Buffer;
/**
 * This method is the legacy way of decoding tlv data.
 * It will not properly decode multiple lists of the same id.
 * Should the decoder encounter multiple instances of the same id, it will just concatenate the buffer data.
 *
 * @param buffer - TLV8 data
 *
 * Note: Please use {@link decodeWithLists} which properly decodes list elements.
 *
 * @group TLV8
 */
export declare function decode(buffer: Buffer): Record<number, Buffer>;
/**
 * Decode a buffer coding TLV8 encoded entries.
 *
 * This method decodes multiple entries split by a TLV delimiter properly into Buffer arrays.
 * It properly reassembles tlv entries if they were split across multiple entries due to exceeding the max tlv entry size of 255 bytes.
 * @param buffer - The Buffer containing TLV8 encoded data.
 *
 * @group TLV8
 */
export declare function decodeWithLists(buffer: Buffer): Record<number, Buffer | Buffer[]>;
/**
 * This method can be used to parse a TLV8 encoded list that was concatenated.
 *
 * If you are thinking about using this method, try to refactor the code to use {@link decodeWithLists} instead of {@link decode}.
 * The single reason of this method's existence are the shortcomings of {@link decode}, as it concatenates multiple tlv8 list entries
 * into a single Buffer.
 * This method can be used to undo that, by specifying the concatenated buffer and the tlv id of the element that should
 * mark the beginning of a new tlv8 list entry.
 *
 * @param data - The concatenated tlv8 list entries (probably output of {@link decode}).
 * @param entryStartId - The tlv id that marks the beginning of a new tlv8 entry.
 *
 * @group TLV8
 */
export declare function decodeList(data: Buffer, entryStartId: number): Record<number, Buffer>[];
/**
 * @group TLV8
 */
export declare function readUInt64LE(buffer: Buffer, offset?: number): number;
/**
 * Reads an unsigned 64-bit little-endian integer as a bigint, exact across the whole uint64 range.
 * New code reads 64-bit values through this rather than {@link readUInt64LE}, whose number result loses precision above 2^53.
 * @param buffer - The buffer to read from.
 * @param offset - The byte offset the integer starts at.
 * @returns The integer.
 * @group TLV8
 */
export declare function readBigUInt64LE(buffer: Buffer, offset?: number): bigint;
/**
 * Writes an unsigned 64-bit little-endian integer from a bigint, exact across the whole uint64 range.
 * A value outside the uint64 range throws the RangeError of the underlying `Buffer` write.
 * @param value - The integer to write.
 * @returns A new eight-byte buffer.
 * @group TLV8
 */
export declare function writeBigUInt64LE(value: bigint): Buffer;
/**
 * `writeUint32LE`
 * @group TLV8
 */
export declare function writeUInt32(value: number): Buffer;
/**
 * `readUInt32LE`
 * @group TLV8
 */
export declare function readUInt32(buffer: Buffer): number;
/**
 * @group TLV8
 */
export declare function writeFloat32LE(value: number): Buffer;
/**
 * `writeUInt16LE`
 * @group TLV8
 */
export declare function writeUInt16(value: number): Buffer;
/**
 * `readUInt16LE`
 * @group TLV8
 */
export declare function readUInt16(buffer: Buffer): number;
/**
 * Reads variable size unsigned integer {@link writeVariableUIntLE}.
 * @param buffer - The buffer to read from. It must have exactly the size of the given integer.
 * @group TLV8
 */
export declare function readVariableUIntLE(buffer: Buffer): number;
/**
 * Writes variable size unsigned integer.
 * Either:
 * - `UInt8`
 * - `UInt16LE`
 * - `UInt32LE`
 * - `UInt64LE`
 * @param number
 * @group TLV8
 */
export declare function writeVariableUIntLE(number: number): Buffer;
/**
 * Reads a variable size unsigned integer as a bigint, the counterpart of {@link writeVariableBigUIntLE}.
 * @param buffer - The buffer to read from. Its length is the integer's width, one of those {@link writeVariableBigUIntLE} writes.
 * @returns The integer.
 * @group TLV8
 */
export declare function readVariableBigUIntLE(buffer: Buffer): bigint;
/**
 * Writes a bigint as a variable size unsigned integer in the fewest bytes that hold it: 1, 2, 4 or 8.
 * @param value - The integer to write. A negative value fails an assertion, and a value past the uint64 range throws a RangeError.
 * @returns A new buffer of the chosen size.
 * @group TLV8
 */
export declare function writeVariableBigUIntLE(value: bigint): Buffer;
