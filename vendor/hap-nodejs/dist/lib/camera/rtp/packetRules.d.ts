/**
 * The length of RFC 3550 5.1's fixed RTP header, which every RTP packet carries before any CSRC list or header extension.
 */
export declare const RTP_HEADER_LENGTH = 12;
/**
 * The range of an RTP sequence number, a 16-bit field, which a stream's first sequence number is drawn from and every later one wraps within.
 */
export declare const SEQUENCE_RANGE = 65536;
/**
 * A stream's first sequence number, drawn at random from the range, as RFC 3550 5.1 asks of a stream's start.
 * @returns The sequence number.
 */
export declare function firstSequence(): number;
/**
 * The sequence number of the packet after one, which wraps from the range's last to zero.
 * @param sequence - The packet's sequence number.
 * @returns The next packet's.
 */
export declare function nextSequence(sequence: number): number;
/**
 * A timestamp as the wire writes it: kept whole by its caller and written modulo 2^32.
 * @param timestamp - The timestamp, whole.
 * @returns The timestamp modulo 2^32.
 */
export declare function wireTimestamp(timestamp: number): number;
/**
 * Whether a packet carries the marker: a picture's last packet alone (RFC 7798 4.1), and a sound's one packet when its frame opens a run of times (RFC 7587
 * 4.1).
 * @param video - Whether the packet carries a picture.
 * @param last - Whether the packet is its frame's last, as a sound's one packet is.
 * @param opensRun - Whether the packet's frame opens a run of times.
 * @returns Whether the packet is marked.
 */
export declare function marksPacket(video: boolean, last: boolean, opensRun: boolean): boolean;
