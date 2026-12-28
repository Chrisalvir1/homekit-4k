import type { StreamTierMedium } from '../StreamingOptions.js';
/**
 * The RTP clock rates of the tiers' codecs: 90 kHz for HEVC video (RFC 7798) and 48 kHz for Opus audio (RFC 7587).
 */
export declare const CLOCK_RATES: Readonly<Record<StreamTierMedium, number>>;
/**
 * The speed an opening replays a stretch at, as a multiple of the stream's own, from the stretch's rate: the opening speed for a stretch at or under the
 * specification's heaviest maximum, and for a heavier one the speed that holds its burst to the opening speed times that maximum. The replay of a
 * stream past the specification sends no faster than the heaviest stream within it does.
 * @param rate - The stretch's rate, in kilobits a second.
 * @returns The speed.
 */
export declare function openingSpeed(rate: number): number;
/**
 * One sensor's RTP clock: a moment's timestamp is the clock's offset plus the time from the clock's making to that moment, at the medium's rate.
 */
export declare class RTPClock {
    private readonly origin;
    private readonly offset;
    /**
     * Makes a clock.
     * @param origin - The moment the clock is made at, in milliseconds.
     * @param offset - The timestamp of that moment, drawn at random unless one is handed in.
     */
    constructor(origin: number, offset?: number);
    /**
     * A moment's timestamp at a medium's rate, whole.
     * @param medium - The medium.
     * @param moment - The moment, in milliseconds.
     * @returns The timestamp.
     */
    timestamp(medium: StreamTierMedium, moment: number): number;
    /**
     * The moment whose timestamp at a medium's rate is a given one, the inverse of {@link timestamp}.
     * @param medium - The medium.
     * @param timestamp - The timestamp, whole.
     * @returns The moment, in milliseconds.
     */
    momentOf(medium: StreamTierMedium, timestamp: number): number;
}
/**
 * One demand's run of times on its sensor's clock, picture and sound together. The run opens at its first sample, picture or sound: its origin is that
 * sample's decode time, which stands at the timestamp of the moment the run opens on each medium's rate, and each sample of the run is placed at that
 * timestamp plus its presentation time's distance from the origin, to the nearest tick. The placement never drifts the way added steps would and the
 * distance between a picture and a sound is the stream's own. A sound timed before the origin is not placed, and a picture timed before it, which only a
 * run a sound opened brings, is placed at the opening. The run ends where its demand reads an end, and the next sample opens a later run at its moment, or,
 * where a medium's timestamp there would not pass the highest placed for that medium, at the least later moment at which each medium's timestamp reaches
 * one tick past its highest: one moment for picture and sound, which is why the distance between them holds across the opening and no run starts behind a
 * timestamp a viewer already has.
 *
 * A view's opening from the camera buffer stands on the same highest picture timestamp. Its first picture stands the opening's step past it, at the
 * picture's rate, and each later picture at its presentation time's distance from its keyframe's presentation time divided by the opening's own speed,
 * which {@link openingSpeed} reads from its stretch's rate as it takes its start. The stretch replays faster than the stream runs, and a picture is
 * handed once the live edge has reached its timestamp, the highest picture placed standing at or above it. The rule is the picture's alone, since only the
 * picture opens.
 */
export declare class ClockRun {
    private readonly clock;
    private running;
    private origin;
    private readonly openings;
    private readonly highest;
    private readonly placedIn;
    private opening;
    /**
     * Makes a run, which opens at its first sample.
     * @param clock - The sensor's clock.
     */
    constructor(clock: RTPClock);
    /**
     * Whether the run is open: a sample opened it and no end has been read since.
     */
    get open(): boolean;
    /**
     * Whether the latest sample placed was its medium's first of the run, which carries the run's opening for that medium.
     */
    get opened(): boolean;
    /**
     * Opens the run at its first sample, at the moment of the release that sends it or the least later moment at which each medium's timestamp reaches one
     * tick past its highest.
     * @param origin - The sample's decode time, in microseconds on its stream's clock.
     * @param moment - The moment of the tier pacer's release that sends the sample, in milliseconds of a steady clock.
     */
    openAt(origin: number, moment: number): void;
    /**
     * Where an opening's timestamps start: the opening's step past the highest timestamp the run has placed a picture at, across every run its demand opened,
     * at the picture's rate. A tier's pacer reads it in its turn, after the turn's releases have placed the opening's keyframe: a picture stands placed.
     * @returns The timestamp the opening's keyframe stands at, whole.
     */
    openingStart(): number;
    /**
     * The timestamp a picture of an opening stands at: the opening's start plus the picture's presentation time's distance from its keyframe's, divided by
     * the opening's speed, at the picture's rate to the nearest tick. A picture presented before its keyframe stands at the start, never below it.
     * @param start - The opening's start, as {@link openingStart} read it as the opening took its keyframe.
     * @param distance - The picture's presentation time less its keyframe's, in microseconds on its stream's clock.
     * @param speed - The opening's speed, as {@link openingSpeed} read it from the opening's stretch as the opening took its start.
     * @returns The picture's timestamp, whole.
     */
    openingTimestamp(start: number, distance: number, speed: number): number;
    /**
     * Whether the live edge has reached a picture timestamp: the highest picture the run has placed stands at or above it, which means a picture of an opening
     * handed at it stands at or below every live picture sent from then on.
     * @param timestamp - The picture timestamp, whole.
     * @returns Whether the edge has reached it.
     */
    reached(timestamp: number): boolean;
    /**
     * Ends the run, and the next sample opens a later one.
     */
    end(): void;
    /**
     * Places a sample of the open run.
     * @param medium - The sample's medium.
     * @param time - The sample's presentation time, in microseconds on its stream's clock.
     * @returns The sample's timestamp, whole, or `undefined` for a sound timed before the run's origin, which is not placed.
     */
    place(medium: StreamTierMedium, time: number): number | undefined;
}
