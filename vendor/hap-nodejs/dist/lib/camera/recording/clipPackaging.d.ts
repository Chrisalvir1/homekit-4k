import type { Mp4SampleEntry } from '../mp4/mp4Boxes.js';
import { CameraVideoQuality } from '../capabilities/streamTiers.js';
/**
 * The name of each track a clip sends, which names the track's folder, its media playlist's path and its initialization segments: each video track by its
 * tier's quality, as {@link VIDEO_TRACK_OF_QUALITY} maps it, and the audio track of a clip with sound.
 */
export declare const ClipTrack: {
    readonly audio: "audio1";
    readonly high: "high";
    readonly highest: "highest";
    readonly low: "low";
    readonly mid: "mid";
};
/**
 * A track a clip sends, by its name.
 */
export type ClipTrack = (typeof ClipTrack)[keyof typeof ClipTrack];
/**
 * The name of the video track of a tier of each quality: Highest names `highest`, High `high`, Medium `mid` and Low `low`. A camera records no two tiers
 * of one quality, which is why no two video tracks of a clip share a name, and no quality names the audio track.
 */
export declare const VIDEO_TRACK_OF_QUALITY: Readonly<Record<CameraVideoQuality, Exclude<ClipTrack, typeof ClipTrack.audio>>>;
/**
 * The number of a track's first segment.
 */
export declare const FIRST_SEGMENT = 1001;
/**
 * The content type of each kind of object a clip uploads.
 */
export declare const CONTENT_TYPES: Readonly<{
    initialization: "video/mp4";
    playlist: "application/vnd.apple.mpegurl";
    segment: "video/iso.segment";
}>;
/**
 * The multivariant playlist's path within a session folder.
 */
export declare const MULTIVARIANT_PLAYLIST = "index.m3u8";
/**
 * The header carrying a segment's duration.
 */
export declare const EXTINF_DURATION_HEADER = "x-extinf-duration";
/**
 * One segment as a track's closing media playlist lists it, one the clip sent or a gap where the track lost one.
 */
export interface PlaylistSegment {
    /**
     * The segment's duration in seconds.
     */
    seconds: number;
    /**
     * The order in its track of the initialization segment the segment follows, from 1.
     */
    initialization: number;
    /**
     * Marks a gap: a segment of the track let go before it was sent, listed in its place under `#EXT-X-GAP` with nothing sent for it.
     */
    gap?: true;
}
/**
 * A video track as the multivariant playlist names it on its stream line.
 */
export interface PlaylistVideoTrack {
    /**
     * The track's average bit rate in bits per second, its tier's as the camera states it.
     */
    readonly average: number;
    /**
     * The track's codecs, left out when absent.
     */
    readonly codecs?: string;
    /**
     * The track's peak bit rate in bits per second, its tier's as the camera states it.
     */
    readonly peak: number;
    /**
     * The track's picture size, left out when absent.
     */
    readonly resolution?: {
        height: number;
        width: number;
    };
    /**
     * The track.
     */
    readonly track: ClipTrack;
}
/**
 * The audio track as the multivariant playlist names it on its media line, its bit rates added to each stream line's and its codecs named on the first.
 */
export interface PlaylistAudioTrack {
    /**
     * The track's average bit rate in bits per second, its sound's as the camera states it.
     */
    readonly average: number;
    /**
     * The sound's channel count, left out when absent.
     */
    readonly channels?: number;
    /**
     * The track's codecs, absent when unknown.
     */
    readonly codecs?: string;
    /**
     * The track's peak bit rate in bits per second, its sound's as the camera states it.
     */
    readonly peak: number;
    /**
     * The track.
     */
    readonly track: ClipTrack;
}
/**
 * A clip's session folder beneath the publishing point.
 * @param clip - The clip's number.
 * @returns The folder, ending in a slash.
 */
export declare function sessionFolder(clip: bigint): string;
/**
 * A track's media playlist's path within a session folder.
 * @param track - The track.
 * @returns `<track>/index.m3u8`.
 */
export declare function mediaPlaylistPath(track: ClipTrack): string;
/**
 * An initialization segment's name within its track's folder, as the track's media playlist names it.
 * @param track - The track.
 * @param order - The segment's order in its track, from 1.
 * @returns `<track>.init` for the first, `<track>_<k>.init` for the k-th from the second.
 */
export declare function initializationName(track: ClipTrack, order: number): string;
/**
 * An initialization segment's path within a session folder.
 * @param track - The track.
 * @param order - The segment's order in its track, from 1.
 * @returns The path.
 */
export declare function initializationPath(track: ClipTrack, order: number): string;
/**
 * A segment's name within its track's folder, as the track's media playlist names it.
 * @param sequence - The segment's number, from {@link FIRST_SEGMENT}.
 * @returns The name.
 */
export declare function segmentName(sequence: number): string;
/**
 * A segment's path within a session folder.
 * @param track - The track.
 * @param sequence - The segment's number in its track, from {@link FIRST_SEGMENT}.
 * @returns The path.
 */
export declare function segmentPath(track: ClipTrack, sequence: number): string;
/**
 * A segment's `x-extinf-duration` value.
 * @param seconds - The segment's duration in seconds.
 * @returns The duration at five decimals.
 */
export declare function extinfDuration(seconds: number): string;
/**
 * A track's codecs as a stream line's `CODECS` attribute names them, read from the sample entries of its initialization segment.
 * @param entries - Each sample entry, or none for an entry that is absent or does not read.
 * @returns Every entry's codec, or `undefined` when an entry is absent or has no codec, which means the attribute is left out rather than naming the track
 * in part.
 */
export declare function codecsOf(entries: Iterable<Mp4SampleEntry | undefined>): string | undefined;
/**
 * The multivariant playlist, stating the clip's start, sealed, in its date line. Each video track is named on a stream line of its own in the order
 * handed, its media playlist's path after it, and a clip with sound names its audio track on a media line before them, in the audio group every stream
 * line names. A stream line's bit rates are its video track's with the sound's added, as RFC 8216 sums them for a variant that names an audio group, each
 * track's figures the ones its tier or its sound states, known before any byte is sent. Its codecs are its video track's, the first line naming the sound's
 * after them. An attribute whose value is absent is left out, and `CODECS` wherever a codec it would name is absent. A clip of a camera of more than one
 * video sensor names the sensor it was taken from on a line of its own directly after the date line, its UUID in capitals, because the Home app on iOS 27.3
 * shows "No Recording" for such a camera's clip that names none. A camera of one sensor names none, and its clip plays without the line.
 * @param options - The clip's tracks, its key, its start and its sensor.
 * @param options.audio - The clip's audio track, absent for a clip without sound.
 * @param options.keyAttributes - The key's attributes, which the session key line after `#EXT-X-INDEPENDENT-SEGMENTS` carries.
 * @param options.sealedStart - The clip's start sealed under its content key, which the date line after the session key line carries.
 * @param options.sensorUUID - The UUID of the video sensor the clip was taken from, which the line after the date line names, absent for a clip of a
 * camera of one sensor.
 * @param options.video - The clip's video tracks, in the order their stream lines are written.
 * @returns The playlist, every line ending in a newline.
 */
export declare function multivariantPlaylist({ audio, keyAttributes, sealedStart, sensorUUID, video }: {
    audio?: PlaylistAudioTrack;
    keyAttributes: string;
    sealedStart: string;
    sensorUUID?: string;
    video: readonly PlaylistVideoTrack[];
}): string;
/**
 * A track's media playlist in its opening form, sent before any segment: its header and its first initialization segment's key line and map.
 * @param options - The playlist's attributes.
 * @param options.keyAttributes - The key's attributes, which the key line before the map carries.
 * @param options.targetDuration - The longest segment the camera's recording can cut, in whole seconds, which every media playlist of the clip states in
 * each form.
 * @param options.track - The track.
 * @returns The playlist, every line ending in a newline.
 */
export declare function openingMediaPlaylist({ keyAttributes, targetDuration, track }: {
    keyAttributes: string;
    targetDuration: number;
    track: ClipTrack;
}): string;
/**
 * A track's media playlist in its closing form, listing every segment of the track in its place and ending the playlist: each the clip sent, and each it
 * lost as a gap, its `#EXTINF` line, then `#EXT-X-GAP`, then the name its segment would have gone under, which keeps every later segment's number. An
 * entry, a segment or a gap, whose order differs from the one before it opens a discontinuity with the key line and its order's map, and a gap opens none
 * for being a gap.
 * @param options - The playlist's attributes.
 * @param options.keyAttributes - The key's attributes, which the key line before each map carries.
 * @param options.segments - Each segment of the track in order, the clip's gaps among them.
 * @param options.targetDuration - The longest segment the camera's recording can cut, in whole seconds, which every media playlist of the clip states in
 * each form.
 * @param options.track - The track.
 * @returns The playlist, every line ending in a newline.
 */
export declare function closingMediaPlaylist({ keyAttributes, segments, targetDuration, track }: {
    keyAttributes: string;
    segments: readonly PlaylistSegment[];
    targetDuration: number;
    track: ClipTrack;
}): string;
