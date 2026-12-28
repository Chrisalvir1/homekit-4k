import type { Mp4SampleEntry, Mp4Track, Mp4TrackFragment } from '../mp4/mp4Boxes.js';
import { Buffer } from 'node:buffer';
/**
 * What the writer read of an initialization segment in the walk that wrote it.
 */
export interface WrittenInitialization {
    /**
     * The segment's bytes in the written packet, every box up to and including its `moov`.
     */
    bytes: Buffer;
    /**
     * The video track the writer times.
     */
    video: Mp4Track;
    /**
     * Each track's default sample duration, by track identifier.
     */
    trackDefaults: ReadonlyMap<number, number>;
    /**
     * Each track's first sample entry, by track identifier, every track of the segment keyed and one whose entry is absent or does not read holding none.
     */
    sampleEntries: ReadonlyMap<number, Mp4SampleEntry | undefined>;
}
/**
 * What the writer read of a media fragment in the walk that wrote it.
 */
export interface WrittenFragment {
    /**
     * The fragment's bytes in the written packet, from the `prft` box written before it to the end of its `mdat`.
     */
    bytes: Buffer;
    /**
     * The NTP time the written `prft` box carries, reduced modulo 2^64.
     */
    ntpTime: bigint;
    /**
     * The fragment's runs, each with its duration when its samples give one.
     */
    runs: Mp4TrackFragment[];
}
/**
 * A packet as the writer wrote it, with what its one walk read.
 */
export interface WrittenPacket {
    /**
     * The bytes to send.
     */
    bytes: Buffer;
    /**
     * The initialization segment the packet holds, when it holds one.
     */
    initialization?: WrittenInitialization;
    /**
     * Each fragment the packet holds, in order, none for a packet passed as it came.
     */
    fragments: WrittenFragment[];
}
/**
 * Writes a producer reference time box before each media fragment of one recording stream, the box a hub reads the recording's clock from. The video
 * track and its timescale come from the latest initialization segment. The clock is one anchor plus each fragment's decode time: the anchor is the wall
 * clock handed with the stream's first stamped fragment, the one its first picture is stamped at, less that fragment's decode time, with the writer's
 * offset added, and every later box counts on from the first by the recording's own timeline. The wall clock is a whole millisecond, which means the
 * first box states a whole millisecond plus the offset, and a hub that steps from it by whole milliseconds keeps that offset in every time it names: a
 * camera that records more than one sensor gives each sensor's recordings an offset of its own below a millisecond, which tells their times apart.
 *
 * A packet holding no boxes, the one-byte end marker among them, or boxes holding neither an initialization segment nor a fragment, goes out as it came.
 * Every other packet the writer cannot place a box in, or time, is refused with an error naming the contract it breaks.
 *
 * The walk that writes a packet is the only walk of it on the stream, which is why it also answers what it read, for the served recording a camera keeps for its
 * clips: each initialization segment's tracks and each fragment's place in the written bytes, its time and its runs' durations.
 *
 * A camera that records several tiers writes each tier other than the served one as a video level beside the stream, never sent to a hub, and the writer
 * stamps a level's packets on the stream's one anchor through {@link writeLevel}: each level's tracks are read from its own initialization segment and
 * kept by its tier, since every writer names its picture track 1, and a level's fragment is timed by its own video track and read with its own track
 * defaults. A level never sets the anchor, which means a level's fragment before the stream's first stamped fragment is refused.
 */
export declare class ProducerReferenceTimeWriter {
    private readonly stream;
    private readonly levels;
    private anchor?;
    private readonly offset;
    /**
     * Makes the writer of one recording stream.
     * @param offset - What the anchor adds, in NTP units, below a millisecond: 0 for a recording of a camera's first recorded sensor.
     */
    constructor(offset?: bigint);
    /**
     * Answers the packet to send in place of one the recording yielded.
     * @param packet - The packet as the delegate yielded it.
     * @param wallClock - The wall clock the packet's first picture is stamped at, in whole milliseconds since the Unix epoch, which only the stream's first
     * stamped fragment uses.
     * @returns The packet with a `prft` box written immediately before each `moof` box, or the packet itself.
     * @throws Error naming the contract a packet breaks: a fragment before any initialization segment, one with no decode time for the video track, an
     * initialization segment with no video track, or boxes that cannot be read.
     */
    write(packet: Buffer, wallClock: number): Buffer;
    /**
     * Writes a packet as {@link write} does and answers what its walk read beside the bytes to send.
     * @param packet - The packet as the delegate yielded it.
     * @param wallClock - The wall clock the packet's first picture is stamped at, in whole milliseconds since the Unix epoch, which only the stream's first
     * stamped fragment uses.
     * @returns The bytes to send, and the initialization segment and fragments they hold; a packet passed as it came carries no reading.
     * @throws Error naming the contract a packet breaks, as {@link write} does.
     */
    writePacket(packet: Buffer, wallClock: number): WrittenPacket;
    /**
     * Writes a video level's packet as {@link writePacket} writes the stream's, on the stream's one anchor, with the level's own tracks: an initialization
     * segment is read as the level's, kept by its tier, and a fragment is timed and read by the level's tracks.
     * @param tierId - The level's tier.
     * @param packet - The packet as the recorder wrote it.
     * @returns The bytes the level keeps, and the initialization segment and fragments they hold; a packet passed as it came carries no reading.
     * @throws Error naming the contract a packet breaks, as {@link write} does, and for a fragment before the stream's first stamped fragment, which sets the
     * anchor.
     */
    writeLevel(tierId: number, packet: Buffer): WrittenPacket;
    private written;
    private stamp;
}
