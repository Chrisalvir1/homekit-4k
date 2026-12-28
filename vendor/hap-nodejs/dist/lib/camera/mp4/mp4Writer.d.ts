import type { Mp4StreamAudioTrack, Mp4StreamVideoTrack } from './Mp4StreamReader.js';
import { Buffer } from 'node:buffer';
/**
 * What an initialization segment is written from: the stream's picture and sound as the stream reader describes them, and the parameter sets a caller read
 * from the stream's video for a picture whose description holds none.
 */
export interface InitializationSegmentOptions {
    /**
     * The sound's description, absent for a segment of picture alone.
     */
    audio?: Mp4StreamAudioTrack;
    /**
     * Parameter sets for the picture's `hvcC`, each behind its four-octet length as a keyframe carries them, read only when the picture's description holds
     * none.
     */
    parameterSets?: Buffer;
    /**
     * The picture's description.
     */
    video: Mp4StreamVideoTrack;
}
/**
 * One sample a segment carries, with its times in its track's timescale.
 */
export interface SegmentSample {
    /**
     * The sample's octets, copied once into the segment.
     */
    readonly data: Buffer;
    /**
     * The sample's duration.
     */
    readonly duration: number;
    /**
     * The time from the sample's decode time to its presentation, which a version 1 `trun` writes signed.
     */
    readonly compositionOffset: number;
    /**
     * Whether a picture sample is a sync sample. Every sound sample is written as one.
     */
    readonly sync: boolean;
}
/**
 * One track's samples in a segment, in decode order, and the decode time of the first.
 */
export interface SegmentRun {
    /**
     * The first sample's decode time in the track's timescale.
     */
    readonly decodeTime: bigint;
    /**
     * The samples.
     */
    readonly samples: readonly SegmentSample[];
}
/**
 * What a segment is written from: its sequence number and each track's run.
 */
export interface SegmentOptions {
    /**
     * The sound's run, absent or of no samples for a segment without sound.
     */
    audio?: SegmentRun;
    /**
     * The segment's sequence number, written in its `mfhd`.
     */
    sequenceNumber: number;
    /**
     * The picture's run, absent or of no samples for a segment without picture.
     */
    video?: SegmentRun;
}
/**
 * Writes a box of a type holding the parts given in order.
 * @param type - The box's four-character type.
 * @param parts - The box's payload, in order.
 * @returns The box's octets, its 32-bit size counting its header and its parts.
 */
export declare function box(type: string, ...parts: readonly Uint8Array[]): Buffer;
/**
 * Writes an initialization segment of the stream's picture and, when given, its sound, holding the boxes ffmpeg writes for the same tracks under
 * `empty_moov+default_base_moof`: an `ftyp` of ffmpeg's brands and a `moov` of an `mvhd`, a `trak` for each track and an `mvex` of a `trex` for each. The
 * picture is track 1, its entry written as `hvc1` with the stream's own entry's fields and boxes, and the sound is track 2, its Opus entry the stream's own
 * whole, each track at its stream's timescale and holding no sample.
 * @param options - The tracks, and the parameter sets for a picture whose description holds none.
 * @returns The segment's octets.
 * @throws RangeError for a picture whose description holds no parameter sets when none are given, since an `hvc1` entry cannot be decoded without them.
 */
export declare function writeInitializationSegment(options: InitializationSegmentOptions): Buffer;
/**
 * Writes the initialization segment of a run that opens on a keyframe: the picture's parameter sets come from its description, or, for a stream that
 * carries them in its keyframes alone, from the keyframe's own units.
 * @param options - The tracks and the keyframe.
 * @param options.audio - The sound's description, absent for a segment of picture alone.
 * @param options.keyframe - The keyframe the run opens on, each of its NAL units behind its four-octet length.
 * @param options.video - The picture's description.
 * @returns The segment's octets.
 * @throws RangeError where neither the picture's description nor the keyframe holds parameter sets, as {@link writeInitializationSegment} throws.
 */
export declare function writeKeyframeInitializationSegment(options: {
    audio?: Mp4StreamAudioTrack;
    keyframe: Buffer;
    video: Mp4StreamVideoTrack;
}): Buffer;
/**
 * Writes a movie of one picture: the initialization segment {@link writeKeyframeInitializationSegment} writes for the picture alone, then one segment of
 * sequence number 1 holding the keyframe as its one sample, sync, at decode time 0 with a composition offset of 0 and the duration given.
 * @param options - The sample's duration, the keyframe and the picture's description.
 * @param options.duration - The duration of the movie's one sample, in the picture's timescale.
 * @param options.keyframe - The keyframe, each of its NAL units behind its four-octet length.
 * @param options.video - The picture's description.
 * @returns The movie's octets.
 * @throws RangeError where neither the picture's description nor the keyframe holds parameter sets.
 */
export declare function writeKeyframeMovie(options: {
    duration: number;
    keyframe: Buffer;
    video: Mp4StreamVideoTrack;
}): Buffer;
/**
 * A track's share of a segment: how many samples it carries and their octets.
 */
export interface SegmentTrackLength {
    /**
     * The track's samples in the segment.
     */
    readonly samples: number;
    /**
     * The octets of those samples.
     */
    readonly octets: number;
}
/**
 * The octets of the segment {@link writeSegment} writes for tracks of these lengths, its `moof` and its `mdat`, which is how a caller reads a segment's size before
 * it writes one. A track of no samples adds nothing, as it gets no `traf`.
 * @param tracks - Each track's samples and octets.
 * @returns The segment's octets.
 */
export declare function segmentLength(tracks: readonly SegmentTrackLength[]): number;
/**
 * Writes one segment: a `moof` of an `mfhd` and a `traf` for each track with samples, picture first, then one `mdat` holding their samples in that order.
 * Each `traf` holds a `tfhd` counting its data from the `moof`, a version 1 `tfdt` of its first sample's decode time, and a version 1 `trun` stating its
 * data offset and each sample's duration, size, flags and signed composition offset. A picture's sync samples are flagged sync and its other samples not,
 * and every sound sample is flagged sync. Each sample's octets are copied once, into the segment.
 * @param options - The sequence number and each track's run.
 * @returns The segment's octets.
 */
export declare function writeSegment(options: SegmentOptions): Buffer;
/**
 * Writes a producer reference time box, the one builder of the box: version 1 with flags 24, the track it times, and the NTP time that stands at a media
 * time on that track's timeline. Each 64-bit word is written modulo 2^64, because the NTP time wraps with its era.
 * @param trackId - The identifier of the track whose timescale the media time counts in.
 * @param ntpTime - The NTP time, in 32.32 fixed point.
 * @param mediaTime - The media time the NTP time stands at, in the track's timescale.
 * @returns The box's octets.
 */
export declare function writeProducerReferenceTime(trackId: number, ntpTime: bigint, mediaTime: bigint): Buffer;
