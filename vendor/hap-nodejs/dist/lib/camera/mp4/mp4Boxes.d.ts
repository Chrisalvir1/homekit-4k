import type { Buffer } from 'node:buffer';
export declare const LARGE_HEADER_SIZE = 16;
/**
 * One box of a buffer, read in place: its type and where it starts, where its payload starts and where it ends, each an offset into that buffer.
 */
export interface Mp4Box {
    /**
     * The box's four-character type.
     */
    type: string;
    /**
     * The offset of the box's first byte.
     */
    start: number;
    /**
     * The offset of the box's payload, past its header.
     */
    payload: number;
    /**
     * The offset just past the box's last byte.
     */
    end: number;
}
/**
 * A box's header, as its first octets give it before the rest of the box is read.
 */
export interface Mp4BoxHeader {
    /**
     * The box's four-character type.
     */
    type: string;
    /**
     * The octets the header takes: 16 when a 64-bit size follows the type, else 8.
     */
    length: number;
    /**
     * The size the header declares, its own octets included, absent for a box whose 32-bit size of 0 runs it to the end of what holds it. A 64-bit size reads
     * exactly below 2^53 and, above it, still past any buffer's length. Every comparison with a length reads as the 64-bit size would.
     */
    size?: number;
}
/**
 * The boxes one walk read in order, and whether they span every byte the walk was given.
 */
export interface Mp4BoxWalk {
    /**
     * Each box read before the walk ended.
     */
    boxes: Mp4Box[];
    /**
     * Whether every byte was read as a box. A size under its header's, a box running past the end, or a trailing fragment of a header ends the walk short.
     */
    complete: boolean;
}
/**
 * A track of an initialization segment, as its `trak` box describes it.
 */
export interface Mp4Track {
    /**
     * The track's identifier, from its `tkhd` box.
     */
    id: number;
    /**
     * The track's timescale in units per second, from its `mdhd` box.
     */
    timescale: number;
    /**
     * The track's handler type from its `hdlr` box, `vide` for video and `soun` for audio.
     */
    handler: string;
}
/**
 * A track of an initialization segment beside the `trak` box it was read from, which its sample entry and parameter sets are read from.
 */
export interface Mp4TrackBox {
    /**
     * The track, as its `trak` box describes it.
     */
    track: Mp4Track;
    /**
     * The `trak` box the track was read from.
     */
    trak: Mp4Box;
}
/**
 * A track's run of a media fragment, as its `traf` box describes it.
 */
export interface Mp4TrackFragment {
    /**
     * The identifier of the track the run belongs to, from its `tfhd` box.
     */
    trackId: number;
    /**
     * The decode time of the run's first sample in the track's timescale, from its `tfdt` box, when it has one.
     */
    baseMediaDecodeTime?: bigint;
    /**
     * The run's duration in the track's timescale, the sum of its samples' durations across its `trun` boxes, read whenever every sample's duration has a
     * source: the sample's own, else the run's default from `tfhd`, else the track's default from `trex` when the caller passes the initialization
     * segment's track defaults.
     */
    duration?: bigint;
}
/**
 * A producer reference time box, `prft`, as the box reader reads it: the NTP time that stands at a media time of one track.
 */
export interface Mp4ProducerReferenceTime {
    /**
     * The identifier of the track whose timescale the media time counts in.
     */
    readonly trackId: number;
    /**
     * The NTP time, a 64-bit value in 32.32 fixed point.
     */
    readonly ntpTime: bigint;
    /**
     * The media time the NTP time stands at, in the track's timescale: 32 bits in version 0 and 64 bits in version 1.
     */
    readonly mediaTime: bigint;
    /**
     * The box's version, which decides the width of its media time.
     */
    readonly version: 0 | 1;
}
/**
 * A track's first sample entry, as its `stsd` box describes it.
 */
export interface Mp4SampleEntry {
    /**
     * The entry's four-character type, like `avc1` or `mp4a`.
     */
    type: string;
    /**
     * A video entry's width in pixels.
     */
    width?: number;
    /**
     * A video entry's height in pixels.
     */
    height?: number;
    /**
     * The entry's codec as an RFC 6381 codecs parameter names it: an `avc1` entry's profile, compatibility and level from its `avcC` box, an `hvc1` or
     * `hev1` entry's profile, compatibility, tier, level and constraints from its `hvcC` box as ISO/IEC 14496-15 writes them, an `mp4a` entry's MPEG-4
     * audio object type from its `esds` box, or an `Opus` entry's own type, which carries no parameters. Any other entry has none.
     */
    codec?: string;
    /**
     * An `Opus` entry's output channel count, from its `dOps` box, absent for an entry holding none.
     */
    channels?: number;
}
/**
 * A sample's defaults, as a `trex` box gives them for every sample of its track or a `tfhd` box for every sample of its run, each absent where the box
 * names none.
 */
export interface Mp4SampleDefaults {
    /**
     * The sample's duration in the track's timescale.
     */
    duration?: number;
    /**
     * The sample's size in octets.
     */
    size?: number;
    /**
     * The sample's flags, whose non-sync bit marks a sample that is no sync sample.
     */
    flags?: number;
}
/**
 * An HEVC sample entry's parameter sets, as its `hvcC` decoder configuration record holds them, and the octets each NAL unit's length takes in its samples.
 */
export interface Mp4ParameterSets {
    /**
     * The octets each NAL unit's length takes before the unit in a sample, from the record's length size field.
     */
    nalLengthSize: number;
    /**
     * The parameter sets in the record's order, each a view of the buffer holding the box: each array's units of an `hvcC` box.
     */
    units: Buffer[];
}
/**
 * One sample of a track's run, as a fragment's `trun` box and the defaults behind it describe it.
 */
export interface Mp4Sample {
    /**
     * The offset of the sample's first octet from the first octet of the `moof` box describing it.
     */
    offset: number;
    /**
     * The sample's size in octets.
     */
    size: number;
    /**
     * The sample's decode time in the track's timescale.
     */
    decodeTime: bigint;
    /**
     * The sample's duration in the track's timescale, its own in its `trun`, else its run's default in `tfhd`, else its track's in `trex`, absent when none
     * of them states one.
     */
    duration?: number;
    /**
     * The time from the sample's decode time to its presentation in the track's timescale, unsigned in a version 0 `trun` and signed in version 1.
     */
    compositionOffset: number;
    /**
     * Whether the sample is a sync sample, one decoded with nothing before it: its flags' non-sync bit is clear.
     */
    sync: boolean;
}
/**
 * What the sample reader takes beside a `moof` box: the track whose samples it reads, the defaults its initialization segment gives, the decode time its
 * fragments so far end at, and the most of the track's samples one fragment may hold.
 */
export interface Mp4SampleOptions {
    /**
     * The identifier of the track whose samples are read.
     */
    trackId: number;
    /**
     * Each track's defaults, as {@link readSampleDefaults} reads them, the last source of a sample's size, duration and flags, after the sample's own and the
     * run's `tfhd` default. Another track's sizes place a run that follows its data.
     */
    defaults?: ReadonlyMap<number, Mp4SampleDefaults>;
    /**
     * The decode time the track's last run ended at, which a `traf` with no `tfdt` continues from.
     */
    decodeTime?: bigint;
    /**
     * Reads a version 0 `tfdt`'s decode time, a 32-bit counter, on the track's own timeline, for a caller that carries the counter on across its wrap. A
     * version 1 `tfdt`'s 64 bits are read as they stand, and without this a version 0 one's are too.
     */
    counter?: (value: bigint) => bigint;
    /**
     * The most samples of the track one fragment may hold, counted across every `traf` and `trun` of the track in the box. A run that would take the
     * track's samples past it is refused before any of its samples is read.
     */
    limit: number;
}
/**
 * What the parameter set reader takes beside a track's `trak` box: the octets its caller puts before each set and the most octets the sets may take with their lengths,
 * the bound the caller puts on what it copies the sets into.
 */
export interface Mp4ParameterSetOptions {
    /**
     * The octets of the length the caller puts before each set.
     */
    lengthSize: number;
    /**
     * The most octets the sets may take, each behind its length. A record whose sets pass it is refused as the set that passes it is read, before any set
     * after it is.
     */
    limit: number;
}
/**
 * A track's samples in one `moof` box, and the decode time they end at.
 */
export interface Mp4TrackSamples {
    /**
     * The track's samples in the box's order.
     */
    samples: Mp4Sample[];
    /**
     * The decode time the track's last sample ends at, which the next fragment's runs continue from: the decode time handed in for a box holding none of
     * the track's samples, and absent when the last sample's duration has no source.
     */
    decodeTime?: bigint;
}
/**
 * Walks the boxes laid end to end in a buffer, or in one stretch of it.
 * @param data - The buffer.
 * @param start - The offset the walk starts at.
 * @param end - The offset the walk ends at.
 * @returns The boxes read, and whether they span the stretch.
 */
export declare function walkBoxes(data: Buffer, start?: number, end?: number): Mp4BoxWalk;
/**
 * Reads the header of the box at an offset, before the rest of the box is read: a 32-bit size and a four-character type, then, when the size reads 1, the
 * size as 64 bits.
 * @param data - The buffer.
 * @param start - The offset of the box's first octet.
 * @param end - The offset past the last octet the buffer holds of it.
 * @returns The header, or `undefined` when the stretch ends inside it.
 */
export declare function readBoxHeader(data: Buffer, start?: number, end?: number): Mp4BoxHeader | undefined;
/**
 * Reads each track of a `moov` box once, its identifier, timescale and handler type from `tkhd`, `mdia`/`mdhd` and `mdia`/`hdlr`, versions 0 and 1, beside
 * the `trak` box it came from: its sample entry and parameter sets are read from that box alone, a track whose identifier an earlier track carries among
 * them.
 * @param data - The buffer holding the box.
 * @param moov - The `moov` box.
 * @returns The tracks and their `trak` boxes in order.
 * @throws RangeError for a malformed box, a box missing or a version past 1.
 */
export declare function readTrackBoxes(data: Buffer, moov: Mp4Box): Mp4TrackBox[];
/**
 * Reads each track's default sample duration from a `moov` box's `mvex`/`trex` boxes, which a fragmented file's runs fall back on.
 * @param data - The buffer holding the box.
 * @param moov - The `moov` box.
 * @returns Each default sample duration by track identifier, none when the box holds no `mvex`.
 * @throws RangeError for a malformed box or a `trex` too short for its fields.
 */
export declare function readTrackDefaults(data: Buffer, moov: Mp4Box): Map<number, number>;
/**
 * Reads each track's sample defaults from a `moov` box's `mvex`/`trex` boxes, which a fragmented file's samples fall back on: the default duration, and
 * the default size and flags a `trex` long enough for them holds.
 * @param data - The buffer holding the box.
 * @param moov - The `moov` box.
 * @returns Each track's defaults by track identifier, none when the box holds no `mvex`.
 * @throws RangeError for a malformed box or a `trex` too short for its default duration.
 */
export declare function readSampleDefaults(data: Buffer, moov: Mp4Box): Map<number, Mp4SampleDefaults>;
/**
 * Reads one track's first sample entry from its own `trak` box's `mdia`/`minf`/`stbl`/`stsd`: its type, a video entry's size, an `avc1`, `hvc1`, `hev1`,
 * `mp4a` or `Opus` entry's codec, and an `Opus` entry's output channel count from its `dOps` box.
 * @param data - The buffer holding the box.
 * @param trackBox - The track and its `trak` box, as {@link readTrackBoxes} reads them.
 * @returns The entry, or `undefined` when the track holds no entry.
 * @throws RangeError for a malformed box, a box missing, a version past 1, or an entry or a box it holds too short for its fields.
 */
export declare function readTrackBoxEntry(data: Buffer, trackBox: Mp4TrackBox): Mp4SampleEntry | undefined;
/**
 * Reads one track's first sample entry whole from its own `trak` box's `mdia`/`minf`/`stbl`/`stsd`: the entry box's octets, its header, its fields and the
 * boxes it holds, as a view of the buffer holding the box.
 * @param data - The buffer holding the box.
 * @param trackBox - The track and its `trak` box, as {@link readTrackBoxes} reads them.
 * @returns The entry's octets, or `undefined` when the track holds no entry.
 * @throws RangeError for a malformed box, a box missing, a version past 1 or an entry too short for its fields.
 */
export declare function readTrackBoxEntryBytes(data: Buffer, trackBox: Mp4TrackBox): Buffer | undefined;
/**
 * The boxes a sample entry holds past its fields, a picture's `hvcC` or a sound's `dOps` among them, read from an entry {@link readTrackBoxEntryBytes}
 * answered, whose header and fields it has read whole.
 * @param entry - The sample entry whole, its header, its fields and the boxes it holds.
 * @param medium - The entry's medium, which sets its fields: a visual entry's for a picture and an audio entry's for a sound.
 * @returns The boxes the entry holds, each placed in the entry.
 */
export declare function readSampleEntryBoxes(entry: Buffer, medium: 'audio' | 'video'): Mp4Box[];
/**
 * Reads one HEVC video track's parameter sets and NAL length size from its own `trak` box's first sample entry, an `hvc1` or `hev1` entry's `hvcC`, each
 * array's units in the record's order, within the caller's bound on the octets they take behind its lengths.
 * @param data - The buffer holding the box.
 * @param trackBox - The track and its `trak` box, as {@link readTrackBoxes} reads them.
 * @param options - The length the caller puts before each set, and the most octets the sets may take behind it.
 * @returns The parameter sets, or `undefined` when the track holds no entry or an entry of any other type than `hvc1` and `hev1`, an `avc1` entry's
 * among them.
 * @throws RangeError for a malformed box, a box missing, a record of a version other than 1, a record too short for its fields or for the parameter sets
 * it announces, or a record whose sets pass the caller's bound.
 */
export declare function readTrackBoxParameterSets(data: Buffer, trackBox: Mp4TrackBox, options: Mp4ParameterSetOptions): Mp4ParameterSets | undefined;
/**
 * Picks the video track of a `moov` box's tracks: the first track whose handler is `vide`, read as no video track when its timescale is 0, which times
 * nothing.
 * @param trackBoxes - The tracks and their `trak` boxes, as {@link readTrackBoxes} reads them.
 * @returns The video track and its `trak` box, or `undefined` when the tracks hold none.
 */
export declare function readVideoTrackBox(trackBoxes: readonly Mp4TrackBox[]): Mp4TrackBox | undefined;
/**
 * Reads each track's run of a `moof` box: its track identifier from `tfhd`, its base decode time from `tfdt`, versions 0 and 1, and its duration from its
 * `trun` boxes wherever its samples' durations have a source.
 * @param data - The buffer holding the box.
 * @param moof - The `moof` box.
 * @param trackDefaults - Each track's default sample duration, as {@link readTrackDefaults} reads them, the last source of a sample's duration, after the
 * sample's own and the run's `tfhd` default; without them a run whose samples carry neither has no duration.
 * @returns The runs in order.
 * @throws RangeError for a malformed box, a `traf` without `tfhd`, a version past 1 or a box too short for its fields.
 */
export declare function readTrackFragments(data: Buffer, moof: Mp4Box, trackDefaults?: ReadonlyMap<number, number>): Mp4TrackFragment[];
/**
 * Reads where a track's run of a `moof` box lies, from the run's `traf` box alone: its one `trun`'s data offset from the `moof` box's first octet, and the
 * sum of its samples' sizes, each sample's own in the `trun` or else the default its `tfhd` names. It reads the layout the library's recorder writes, one
 * `trun` in each `traf` stating its data offset from the `moof`, and refuses any other rather than walk it: each refusal is parser hygiene no recording
 * the library writes can reach.
 * @param data - The buffer holding the box.
 * @param traf - The `traf` box.
 * @returns The offset of the run's first octet from the `moof` box's first octet, and the run's octets.
 * @throws RangeError for a malformed box, a `traf` without `tfhd`, with no `trun` or with more than one, a version past 1, a box too short for its
 * fields, a `tfhd` naming a base data offset of its own or not counting its data from the `moof`, a `trun` with no data offset, or a sample with no size.
 */
export declare function readTrackRunData(data: Buffer, traf: Mp4Box): {
    length: number;
    offset: number;
};
/**
 * Reads a `prft` box by its own version: a track identifier and a 64-bit NTP time, then a media time of 32 bits in version 0 and of 64 bits in version 1.
 * The reading answers and never throws, which is why a box the stream reader meets never fails the stream it reads.
 * @param data - The buffer holding the box.
 * @param prft - The `prft` box.
 * @returns The box's track, NTP time, media time and version, or `undefined` for a version past 1 or a box too short for its version's fields.
 */
export declare function readProducerReferenceTime(data: Buffer, prft: Mp4Box): Mp4ProducerReferenceTime | undefined;
/**
 * Reads one track's samples from a `moof` box: each sample's offset from the box's first octet, its size, decode time, duration where one has a source, and
 * composition offset, and whether it is a sync sample. A sample's size, duration and flags are its own in its `trun`, else the run's default in `tfhd`, else
 * the track's in `trex`, and a run's first sample takes its `trun`'s first sample flags when the run carries them. Flags with no source read as zero, and
 * a sample is a sync sample when their non-sync bit is clear.
 *
 * A `traf` counts its data from the `moof` box's first octet when its `tfhd` says so or it is the box's first, and otherwise from where the previous
 * `traf`'s data ends, which another track's sizes place. A `trun` starts its data at its data offset from that base, and one with no data offset follows
 * the `trun` before it, or starts at the base when it is the first. A `traf` with a `tfdt` starts its decode times there, a version 0 one's 32-bit counter
 * read on the caller's timeline where it gives one, and one with none continues from the track's previous run, in the box or before it.
 * @param data - The buffer holding the box.
 * @param moof - The `moof` box.
 * @param options - The track, its defaults, the decode time it continues from, the reading of a 32-bit decode time, and the most of its samples one
 * fragment may hold.
 * @returns The track's samples in order, and the decode time they end at.
 * @throws RangeError for a malformed box, a `traf` without `tfhd`, a version past 1, a box too short for its fields, a `tfhd` naming a base data offset of
 * its own, a sample with no size, a sample whose decode time has no source, or more samples of the track than the limit.
 */
export declare function readTrackSamples(data: Buffer, moof: Mp4Box, options: Mp4SampleOptions): Mp4TrackSamples;
