import type { Mp4TrackFragment } from './mp4Boxes.js';
import { Buffer } from 'node:buffer';
/**
 * One track of a served run, with its initialization segment alone.
 */
export interface SplitTrack {
    /**
     * The track's identifier, the stream's own.
     */
    readonly id: number;
    /**
     * The track's initialization segment.
     */
    readonly initialization: Buffer;
    /**
     * The track's medium, from its handler: `vide` for video and `soun` for audio.
     */
    readonly medium: 'audio' | 'video';
    /**
     * The track's timescale in units per second.
     */
    readonly timescale: number;
}
/**
 * One track's segment of a served fragment.
 */
export interface SplitSegment {
    /**
     * The identifier of the track the segment holds.
     */
    readonly id: number;
    /**
     * The segment's octets, its parts' summed.
     */
    readonly length: number;
    /**
     * The segment's bytes in order, read as they stand.
     */
    readonly parts: readonly Buffer[];
}
/**
 * Splits a served run's initialization segment by track: each track of its `moov` in order, with the initialization segment of that track alone. A run of
 * one track answers that track with the very segment handed in. Otherwise a track's segment is the boxes before the `moov` as served, then a `moov` of every
 * child of the served one in order but the other tracks' `trak` boxes, its `mvex` holding every child but the other tracks' `trex` boxes: the track's own
 * `trak` is carried whole, its sample entry and its identifier the stream's.
 * @param initialization - The run's initialization segment as served.
 * @returns Each track, in the order of the `moov`.
 * @throws RangeError for a segment with no `moov`, a track whose handler is neither `vide` nor `soun`, a `moov` without exactly one video track, or a
 * malformed box.
 */
export declare function splitInitialization(initialization: Buffer): SplitTrack[];
/**
 * Splits one track's segment from a served fragment: the track's `traf` answers its segment, and a track with no run in the fragment answers none. A run of
 * one track answers a segment whose one part is the very fragment handed in. Otherwise the segment's parts are a head of a box, a `moof` of the served
 * `mfhd` and the track's `traf` copied with its `trun`'s data offset written again from the new `moof`'s first octet, and an `mdat` header of the run's
 * octets, then a view of the track's run in the served `mdat`, and no other track's part is built. The video's box is the served one as it stands. The
 * sound's names its own track and its run's decode time on the stream's one anchor, the served box's NTP time less the video run's decode time on the
 * video's timescale, which is the anchor the video's box was stamped from.
 * @param fragment - The fragment as served, from its `prft` box to the end of its `mdat`.
 * @param tracks - The run's tracks, as {@link splitInitialization} answers them.
 * @param runs - The fragment's runs, as the writer's walk read them.
 * @param id - The identifier of the track whose segment is asked for, one of the run's tracks.
 * @returns The track's segment, or `undefined` where the fragment holds no run of it.
 * @throws RangeError for a fragment not laid out as the recorder writes one, a run of a track the run's tracks do not hold, the asked track's run outside
 * the `mdat`, a run with no decode time, or a malformed box.
 */
export declare function splitFragment(fragment: Buffer, tracks: readonly SplitTrack[], runs: readonly Mp4TrackFragment[], id: number): SplitSegment | undefined;
