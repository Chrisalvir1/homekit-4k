import type { TierFrame } from '../StreamingOptions.js';
import { Buffer } from 'node:buffer';
/**
 * What an initialization segment says of a track the stream reader reads.
 */
interface Mp4StreamTrackFields {
    /**
     * The track's identifier, which its fragments' runs name.
     */
    readonly id: number;
    /**
     * The track's timescale in units per second, never 0.
     */
    readonly timescale: number;
    /**
     * The track's first sample entry whole, its header, its fields and the boxes it holds, as a view of the initialization segment.
     */
    readonly sampleEntry: Buffer;
}
/**
 * The stream's picture: its first video track, HEVC under an `hev1` or `hvc1` sample entry whose samples write each NAL unit's length in four octets.
 */
export interface Mp4StreamVideoTrack extends Mp4StreamTrackFields {
    readonly medium: 'video';
    /**
     * The picture's width in pixels, from the sample entry.
     */
    readonly width: number;
    /**
     * The picture's height in pixels, from the sample entry.
     */
    readonly height: number;
    /**
     * The parameter sets of the entry's `hvcC`, in the record's order, each behind its four-octet length as a keyframe carries them, and no octets when the
     * record holds none.
     */
    readonly parameterSets: Buffer;
}
/**
 * The stream's sound: its first track whose sample entry is `Opus`.
 */
export interface Mp4StreamAudioTrack extends Mp4StreamTrackFields {
    readonly medium: 'audio';
}
/**
 * A track the stream reader reads, tagged by its medium.
 */
export type Mp4StreamTrack = Mp4StreamVideoTrack | Mp4StreamAudioTrack;
/**
 * The tracks an initialization segment holds of those the stream reader reads, each absent when the segment holds none.
 */
export interface Mp4StreamTracks {
    readonly video?: Mp4StreamVideoTrack;
    readonly audio?: Mp4StreamAudioTrack;
}
/**
 * One sample of a track the stream reader reads, with its times as the stream states them in its track's timescale.
 */
export interface Mp4StreamSample {
    /**
     * The track the sample belongs to, as the initialization segment the sample follows describes it.
     */
    readonly track: Mp4StreamTrack;
    /**
     * The sample's octets: a view of the one chunk holding them all, or the reader's own copy when they span chunks.
     */
    readonly data: Buffer;
    /**
     * The sample's decode time.
     */
    readonly decodeTime: bigint;
    /**
     * The sample's duration, absent when the stream states none.
     */
    readonly duration?: number;
    /**
     * The time from the sample's decode time to its presentation.
     */
    readonly compositionOffset: number;
    /**
     * Whether the sample is a sync sample, one decoded with nothing before it.
     */
    readonly sync: boolean;
    /**
     * The wall clock the sample was taken at, in whole milliseconds since the Unix epoch, as the `prft` box in front of its fragment states it: present only
     * where that box states its fragment's clock.
     */
    readonly wallClock?: number;
}
/**
 * What the stream reader hands what it reads to, each call in the stream's order, outside the reading.
 */
export interface Mp4StreamConsumer {
    /**
     * Takes the tracks an initialization segment holds, before any sample of the fragments after it.
     * @param tracks - The tracks.
     */
    tracks(tracks: Mp4StreamTracks): void;
    /**
     * Takes one sample whose octets have arrived with those of every sample the stream places before it.
     * @param sample - The sample.
     */
    sample(sample: Mp4StreamSample): void;
    /**
     * Marks the end of a fragment, once its `mdat` box is whole and each of its samples is handed on.
     */
    fragmentEnd(): void;
    /**
     * Takes the reason the stream failed, once, after which nothing more is handed on.
     * @param reason - Why the stream failed.
     */
    fail(reason: string): void;
}
/**
 * What a stream reader reads of its stream beside its picture.
 */
export interface Mp4StreamReaderOptions {
    /**
     * Whether the reader reads the stream's sound, its first Opus track, `true` by default. A reader made with `false` reads that track as none: none of
     * its samples is read, and a stream whose sound comes from another stream meets no fault of a track it never reads.
     */
    readonly sound?: boolean;
}
/**
 * Reads an fMP4 stream, the fragmented MP4 an encoder or a camera's controller delivers, from its bytes cut anywhere, with nothing decoded: its picture, the
 * first video track, and its sound, the first Opus track where the reader reads sound, read together in one pass. Each initialization segment's tracks are
 * handed on as it is read, and each sample as its octets complete, in the order the stream's `mdat` places them across the tracks, each track's samples in
 * its own order. No sample goes out ahead of one placed before it. A fragment's end is told once its `mdat` is whole.
 *
 * The bytes are the initialization segment first and then fragments in the `default_base_moof` layout, whose runs count their data from their own `moof`.
 * A later initialization segment replaces everything read from the one before it, and each track's first sample after it, or after a discontinuity, opens
 * a new run, inside which the track's decode times rise: a fragment holding a sample timed at or before the one before it in its track fails the stream
 * before any of its samples is handed on. A version 0 `tfdt` holds its decode time in a 32-bit counter, which wraps to zero past its last
 * value: one that falls from the counter's upper half to its lower by more than half its range is read as that wrap, and its track's decode times run on
 * past it. The reader refuses no stream for a track it lacks: it hands on the tracks it finds, and its consumer refuses a stream that lacks one it needs.
 * What the reader cannot read fails the stream once, through the consumer's `fail` with a reason saying what was wrong, after which every chunk is ignored.
 *
 * A `prft` box states the clock of the next `moof` in the stream's order, wherever it stands, and of no other fragment: a later box replaces it, a `moof`
 * that replaces a waiting one takes only the box read since that one, and a later initialization segment or a discontinuity drops a box waiting for its
 * fragment. The box's NTP time stands at its media time, a presentation time on the track it names, read at its distance from that track's first sample
 * in the fragment modulo 2^32, the short way round, which reads a 32-bit media time or decode time true past its wrap. Each sample of the fragment,
 * picture and sound alike, then states the wall clock at its own presentation time, each track on its own timescale, in the NTP era nearest the moment
 * the fragment's media started. A box naming a track the reader does not read, or one whose track has no sample in the fragment, states nothing, as no
 * box does, and a box of a version the reader does not know or too short for its fields states nothing and fails nothing.
 */
export declare class Mp4StreamReader {
    private readonly consumer;
    private readonly sound;
    private readonly header;
    private readonly events;
    private parts;
    private starts;
    private held;
    private size;
    private headerLength;
    private type;
    private movie?;
    private pending?;
    private stated?;
    private media?;
    private failed;
    /**
     * Makes a reader handing what it reads to a consumer.
     * @param consumer - The consumer.
     * @param options - What the reader reads beside the picture, its sound by default.
     * @param options.sound - Whether the reader reads the stream's first Opus track.
     */
    constructor(consumer: Mp4StreamConsumer, { sound }?: Mp4StreamReaderOptions);
    /**
     * Reads the stream's next bytes, which may end anywhere in a box, and hands the consumer what the chunk completes, in the stream's order. What the reader
     * cannot read fails the stream rather than throwing, and a chunk written after it failed is ignored. When the consumer throws, the reader hands it nothing
     * more in that call, reads the chunk to its end, keeping what it reads in order, and then lets that first throw reach the caller; what was kept goes out
     * first at the next call unless the stream fails before it, which drops it. Nothing is handed twice.
     * @param chunk - The bytes, which the reader leaves unchanged and its caller never changes or reuses once written, since a sample's octets may be a
     * view of them.
     */
    write(chunk: Buffer): void;
    /**
     * Marks the source's restart, at a reconnect: the octets of a box read so far, a fragment waiting for its media data and a `prft` box waiting for its
     * fragment are dropped, the tracks read stay, and each track's next sample opens a new run of decode times, a fragment with no decode time of its own
     * counting from zero. Inside a fragment's media data, the samples already handed on stand and the rest of the box is dropped, with no end told for it,
     * and the next chunk is read from a box's first octet.
     */
    discontinuity(): void;
    /**
     * Fails the stream once with a reason: everything held and not yet handed on is dropped, the consumer's `fail` is called, and every later chunk is
     * ignored. A consumer refuses a stream it cannot take this way, and the reader its own unreadable bytes. A no-op on repeat.
     * @param reason - Why the stream failed.
     */
    fail(reason: string): void;
    private handOn;
    private readHeader;
    private spanningHeader;
    private readBox;
    private readWhole;
    private readMovie;
    private startMedia;
    private readArrived;
    private octets;
    private keep;
    private release;
}
/**
 * The fields of a sample its time and its frame are read from, which a sample the reader hands on carries, as does one the camera buffer keeps. The
 * live path reads a kept sample as it stands.
 */
export type Mp4TimedSample = Pick<Mp4StreamSample, 'compositionOffset' | 'data' | 'decodeTime' | 'sync' | 'track'>;
/**
 * A sample's presentation time in whole microseconds, from its decode time and composition offset at its track's timescale, which the live path places it
 * by.
 * @param sample - The sample.
 * @returns The time.
 */
export declare function timeOf(sample: Mp4TimedSample): number;
/**
 * The frame the live path takes for one sample: its time in whole microseconds from its decode time and composition offset, and for a picture its keyframe
 * flag. A sync sample that holds fewer than all of HEVC's video, sequence and picture parameter sets, of a track that carries them, is handed as a copy
 * with the track's whole block of them put in, after its access unit delimiter or at its front, and every other sample is handed as the very octets it
 * holds: a keyframe that holds the sets itself, one of a track that carries none, whose stream puts them in its keyframes, a picture that is no keyframe
 * and a sound. The sets a keyframe holds are read through its units' headers once, which allocates nothing.
 * @param sample - The sample.
 * @param time - The sample's time, for a caller that has read it already.
 * @returns The frame.
 */
export declare function frameOf(sample: Mp4TimedSample, time?: number): TierFrame;
export {};
