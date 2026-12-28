import type { Buffer } from 'node:buffer';
import type { CameraReporter } from '../diagnostics/CameraReporter.js';
import type { Mp4StreamSample, Mp4StreamTrack, Mp4StreamTracks } from '../mp4/Mp4StreamReader.js';
/**
 * One sample a tier's buffer keeps, with its times as the stream states them in its track's timescale.
 */
export interface BufferedSample {
    /**
     * The track the sample belongs to, as the initialization segment it follows describes it.
     */
    readonly track: Mp4StreamTrack;
    /**
     * The sample's octets as the stream reader handed them over: a view of the plugin's chunk, or the reader's own joined copy for a sample that spanned
     * chunks.
     */
    readonly data: Buffer;
    /**
     * The sample's decode time.
     */
    readonly decodeTime: bigint;
    /**
     * The sample's duration: the distance to its track's next decode time in its run once that sample has arrived, whatever the stream states, since a
     * stream's stated durations need not follow its decode times. While the sample is unsettled, its run's newest, it is a stand-in: the stream's own, or
     * for a sample that states 0 or none the duration of the sample before it, and absent for a run's first sample that states 0 or none. A recording
     * writes a picture's stand-in, and for an unsettled sound the duration its own packet states wherever the packet says one.
     */
    readonly duration?: number;
    /**
     * Whether the sample's duration is settled, its track's next decode time in its run having arrived.
     */
    readonly settled: boolean;
    /**
     * The time from the sample's decode time to its presentation.
     */
    readonly compositionOffset: number;
    /**
     * Whether the sample is a sync sample, a picture's keyframe.
     */
    readonly sync: boolean;
    /**
     * The moment the sample arrived, in milliseconds of the steady clock.
     */
    readonly arrival: number;
    /**
     * The wall clock the sample was taken at, in whole milliseconds since the Unix epoch, as its stream states it: present only where the stream reader
     * handed the sample one.
     */
    readonly wallClock?: number;
    /**
     * Whether the sample is a recording's lead-up, video or sound its stream states as taken before an on-demand recording's start, or a sound that states
     * no time handed over on such a stream ahead of its first live picture, whether or not any lead-up video comes with it, which the recorder reads and no
     * viewer is sent: present, as `true`, only on such a sample.
     */
    readonly leadUp?: true;
    /**
     * The sample's decode time in whole microseconds, which the buffer compares its tracks on.
     */
    readonly time: number;
    /**
     * The sample's presentation time in whole microseconds, its decode time plus its composition offset, which the live path places it by and its run's
     * clock dates it by.
     */
    readonly presentation: number;
    /**
     * The fragment the sample arrived in, counted by the buffer's fragment ends. The sample's fragment has ended once the buffer's count passes it.
     */
    readonly fragment: number;
    /**
     * The sample's place in the order the stream delivered its samples, counted over every sample the buffer read since its making, kept or passed over,
     * and a sample delivered earlier than another has the lower.
     */
    readonly order: number;
}
/**
 * What a tier's buffer dates a sample by: the moment it arrived, its presentation time, and the wall clock its stream states for it, where it states one.
 */
export type DatedSample = Pick<BufferedSample, 'arrival' | 'presentation' | 'wallClock'>;
/**
 * The samples a walk of a tier's buffer from a keyframe on reads: the pictures from the keyframe on in the order the stream delivered them, and every sound
 * the buffer keeps timed at or after the keyframe, in that order too.
 */
export interface BufferWalk {
    readonly pictures: readonly BufferedSample[];
    readonly sounds: readonly BufferedSample[];
}
/**
 * A reader's place in a tier's buffer: the keyframe it stands at, which the span rule never moves the head past, where the pictures it holds back from its
 * readers begin, which the buffer asks at a fragment's end, and what the reader is told of the buffer's steps, each call
 * made inside the step, but for a displacement, told once the step has finished. A reader hears only the calls it implements.
 */
export interface BufferPlace {
    /**
     * The keyframe the place stands at, absent for a place that holds no keyframe, which holds no head and which no trim displaces.
     */
    readonly keyframe?: BufferedSample;
    /**
     * The place in the delivery order of the first picture whose release has not fallen due, `Infinity` while every picture the place was told has fallen
     * due. The buffer keeps the pictures its span rule drops from the latest keyframe before that place on while the head's keyframe stands at or past it.
     * @returns The picture's order, or `Infinity`.
     */
    heldFrom?(): number;
    /**
     * Takes each sample the buffer read, once it kept or passed over it.
     * @param sample - The sample.
     */
    taken(sample: BufferedSample): void;
    /**
     * Marks the end of a fragment, once the buffer has every sample of it.
     */
    fragmentEnd?(): void;
    /**
     * Takes the tracks of a new initialization segment, before the run they end empties the buffer.
     * @param tracks - The tracks.
     */
    describing?(tracks: Mp4StreamTracks): void;
    /**
     * Marks the end of a run, while the buffer still holds its samples, each track's newest sample unsettled with its stand-in duration.
     */
    ending?(): void;
    /**
     * Takes the sentence of a ceiling's trim, told to each place once for each episode of trims.
     * @param sentence - The trim's sentence, naming the tier and the ceiling it passed.
     */
    trimmed?(sentence: string): void;
    /**
     * Marks the place taken off the buffer, by a ceiling's trim past its keyframe or by a throw from one of its own calls, told once the buffer's step has
     * finished.
     */
    displaced(): void;
}
/**
 * What a tier's buffer is made with: the tier it keeps, which its sentences name, and the camera's reporter.
 */
export interface TierBufferOptions {
    /**
     * The camera's reporter, through which a reader's failure inside the buffer's step is the library's.
     */
    readonly reporter: CameraReporter;
    /**
     * The video sensor whose tier the buffer keeps, in lowercase.
     */
    readonly sensorUUID: string;
    /**
     * The video tier the buffer keeps.
     */
    readonly tierId: number;
}
/**
 * One tier's buffer: its samples in delivery order, picture and sound, beside the tier's latest track descriptions.
 *
 * The span rule: the buffer reaches back to the latest picture keyframe whose time is at or before its newest picture's less its span, and holds no sound
 * timed before that keyframe, which means it always opens on a keyframe. It fills from a keyframe: a picture that arrives while it holds none is passed over,
 * and sound that arrives then is kept only until its fragment ends, for the keyframe that fragment may still hold.
 *
 * Its span is nothing until the tier's keeper sets one, and a tier only viewers hold keeps the samples since its latest keyframe, beside the pictures
 * before its head that the rule below keeps apart. Its ceilings bound a source that misbehaves: the buffer never reaches back further than
 * its span and the keyframe allowance, and never holds more octets than that reach at the segment rate, the pictures before its head counted. Past a
 * ceiling it lets those pictures go first, every one, which is no trim, and then drops from its head to its next keyframe, or drops everything when it
 * holds no later one, and tells each place of the trim once for the episode, which ends once the buffer holds its span again inside its ceilings with
 * nothing dropped, or as its tier's demand leaves.
 *
 * The buffer empties at a new initialization segment, at the end of a run, and as its tier's demand leaves the tier. A run ends at a restart its demand
 * marks, read at the next sample the buffer takes, of whichever track, while it holds a run of some track, and at a leap ahead in a track's times on a
 * track it holds a run of, the two read together on the runs as they stood before that sample, which is why one restart ends the run once. A run is held from a
 * track's first sample until the run ends, whatever a fragment's end or a ceiling drops. It is ready while it holds its span, a keyframe at or before its
 * newest picture's time less its span, and each of HEVC's video, sequence and picture parameter sets in the picture's description or in that keyframe.
 *
 * Each run keeps one clock, which dates its samples: the earliest any picture of the run has stood against its presentation time, by the wall clock its
 * stream states where it states one and by its arrival on the steady clock in a run that states none. A picture read earlier than the clock moves it there
 * at once, and one read later moves it later by no more than 2 milliseconds for each second of presentation time since the clock last read a picture,
 * never past that reading. The run's first picture that states a wall clock starts the clock again from its own reading, and after it a picture that
 * states none reads nothing. Sound reads nothing and is dated on the clock. The clock ends with the run, once each place has heard of the end.
 *
 * Each reader of its steps keeps a place in it, given up by the reader alone. An open recording's stands at its segment in progress: the span rule
 * moves the head no further than the earliest keyframe a place stands at and the buffer reaches back past its span while the segment grows, and a place
 * that holds no keyframe hears the buffer's steps and holds no head. The ceilings still trim past a place's keyframe, which takes the place off. A place
 * whose call throws is taken off too, and reported once as a library-failure problem. No reader's fault reaches the plugin's write. A place taken off
 * is told it is displaced once the buffer's step has finished, never inside it: a reader that acts on being told cannot re-enter the step. A place
 * given up lets the buffer fall back to its span at once.
 *
 * The pictures before the head are a rule of their own, kept apart from everything a recording reads, for a place that holds pictures back from its
 * readers, as a tier's pacer holds back what has not fallen due. As the span rule moves the head, the pictures it drops, from the keyframe it moved from
 * on, are kept apart in the order the stream delivered them, and none of the sound with them, while a ceiling's drop and the drop of sound before a first
 * keyframe keep nothing. At each fragment's end, the moment a place that holds pictures back schedules them, once every place has heard of that end
 * and before any place is told it is displaced, the buffer asks each place where the pictures it holds back begin and reads the lowest answer: every
 * picture before the head goes where the head's keyframe stands before that answer, and otherwise those before the latest keyframe
 * among them that stands before it go, all of them staying where none does. The question goes through the buffer's one guarded call of its places,
 * which means a place whose answer throws is taken off as any other throwing place is, and counts as holding nothing back. A fragment's end that finds
 * no picture before the head asks no place, and a sample taken, the span's setter and a place given up ask nothing: the next fragment's end reads what
 * their moves kept, one question a fragment and none on the path every sample takes. From the moment the release of a run's first keyframe falls due,
 * the buffer therefore keeps a keyframe whose release has fallen due until the run ends, its tier's demand leaves or a ceiling is passed, however long a
 * newer keyframe is held back, which means a view opens at once. The
 * head, the samples, their octets, the span, readiness, the reach and every trim read the buffer's own samples alone; the keyframe lookup reads the
 * pictures before the head after the buffer's own keyframes, the keep check reads them as the start of what the buffer keeps, a walk from a keyframe
 * among them reads on from it into the buffer's own pictures, and every emptying lets them go with the rest.
 *
 * The buffer offers one walk from a keyframe on, which a recording's segments read and a view's opening reads. A view's opening holds no place: it reads
 * the walk from its keyframe while the buffer keeps that keyframe, one before the head among them, and once the buffer lets it go reads the buffer's
 * keyframes again.
 *
 * A sample its tier's demand hands over as a recording's lead-up is kept with that mark, and the buffer treats it as any other sample in every rule
 * above. The recorder reads it, while its keyframe lookup answers no keyframe that is lead-up, which means no view opens on one.
 */
export declare class TierBuffer {
    /**
     * The video sensor whose tier the buffer keeps, in lowercase.
     */
    readonly sensorUUID: string;
    /**
     * The video tier the buffer keeps.
     */
    readonly tierId: number;
    private readonly reporter;
    private readonly fields;
    private spanTime;
    private places;
    private displacing;
    private kept;
    private keyframes;
    private beforeHead;
    private beforeHeadOctets;
    private newest?;
    private octetCount;
    private described?;
    private runs;
    private clock?;
    private marked;
    private trimming;
    private fragmentCount;
    private sampleCount;
    /**
     * Makes a tier's buffer, which holds nothing until its first keyframe and reaches back no further than that keyframe until its span is set.
     * @param options - The buffer's options.
     */
    constructor(options: TierBufferOptions);
    /**
     * How far back the buffer reaches from its newest picture, in milliseconds: nothing until the tier's keeper sets its prebuffer. Setting it moves the
     * head at once as far as the new span allows.
     */
    get span(): number;
    set span(span: number);
    /**
     * The tier's latest track descriptions, absent until the buffer is handed its first.
     */
    get tracks(): Mp4StreamTracks | undefined;
    /**
     * The samples the buffer keeps from its head on, in the order the stream delivered them, none of the pictures it keeps before its head among them.
     */
    get samples(): readonly BufferedSample[];
    /**
     * The octets of every sample the buffer keeps from its head on, the pictures it keeps before its head left out.
     */
    get octets(): number;
    /**
     * The keyframe the buffer opens on, which its samples begin at, absent while it holds none. The pictures it keeps before its head stand outside what it
     * opens on.
     */
    get head(): BufferedSample | undefined;
    /**
     * How many fragments have ended since the buffer was made. A sample's fragment has ended once this count passes the sample's.
     */
    get fragments(): number;
    /**
     * Whether the buffer holds its span, a keyframe at or before its newest picture's time less its span, and the parameter sets a decoder needs for that
     * keyframe: the keyframe's own units and its track's description hold between them each of HEVC's video, sequence and picture parameter sets.
     */
    get ready(): boolean;
    /**
     * Takes the tracks of the stream's latest initialization segment, each place told of them first, which end the run before them and empty the buffer.
     * @param tracks - The tracks.
     */
    describe(tracks: Mp4StreamTracks): void;
    /**
     * Takes one sample of the picture or the sound, in the stream's order, and tells each place of it. The sample first reads the runs as they stand: a
     * restart marked since the buffer took its last sample ends the run while the buffer holds a run of some track, and a leap ahead in the sample's times
     * ends it on a track it holds a run of, a sample that brings a mark and a leap ending it once. The mark is spent at this sample whatever it ends. A
     * picture then reads into its run's clock, whether the buffer keeps it or passes it over, before any place is told of it.
     * @param sample - The sample, whose octets the buffer keeps as they are.
     * @param moment - The moment the sample arrived, in milliseconds of the steady clock.
     * @param leadUp - Whether the sample is a recording's lead-up, as the tier's demand reads it, which the kept sample is marked with.
     */
    take(sample: Mp4StreamSample, moment: number, leadUp?: boolean): void;
    /**
     * Marks the end of a fragment: sound kept while the buffer holds no keyframe is dropped, its fragment having brought none.
     */
    endFragment(): void;
    /**
     * Marks the stream's restart, as the tier's demand tells of it, which the buffer reads at the next sample it takes, of whichever track, and records
     * nothing more: that sample ends the run where the buffer holds a run of some track, and ends nothing where it holds a run of none.
     */
    mark(): void;
    /**
     * Ends the run and empties the buffer, which fills again from the next keyframe, as the tier's demand leaves the tier. Each place is told of the end while
     * the buffer still holds the run, each track's newest sample unsettled with its stand-in duration. The descriptions stay, and a trim episode ends, which means the
     * next demand's first trim is told.
     */
    empty(): void;
    /**
     * Takes a reader's place, which holds the buffer's head at or before its keyframe and is told of the buffer's steps until its reader gives it up, a
     * ceiling trims past its keyframe or one of its calls throws.
     * @param place - The place.
     */
    takePlace(place: BufferPlace): void;
    /**
     * Gives up a reader's place, and moves the buffer's head as far as its span and the places left allow at once.
     * @param place - The place.
     */
    givePlaceUp(place: BufferPlace): void;
    /**
     * Walks the buffer from a keyframe on, the one walk that a recording's segments read and a view's opening reads: the pictures from the keyframe on in the
     * order the stream delivered them, and every sound the buffer keeps timed at or after the keyframe, wherever it stands, since the buffer keeps such a
     * sound that arrived ahead of its keyframe. A walk from a keyframe before the head, which a view's opening alone reads, reads the pictures before the
     * head from it on and then every picture from the head on, and every sound the buffer keeps.
     * @param keyframe - The keyframe, one the buffer keeps.
     * @returns The walk's pictures and sounds.
     */
    walk(keyframe: BufferedSample): BufferWalk;
    /**
     * The latest keyframe the buffer keeps that the stream delivered before a place in its delivery order, read among its own keyframes and, with none
     * there, among the pictures it keeps before its head, and none where that keyframe is a recording's lead-up: a demand's lead-up video comes ahead of all
     * its live video, which means no live keyframe stands before the place then. Every view's opening, every answer to a viewer's keyframe request and every
     * snapshot reads its keyframe here.
     * @param before - The place, a sample's order, which the keyframe stands before.
     * @returns The keyframe, or `undefined` when the buffer keeps none before that place or the latest it keeps there is a recording's lead-up.
     */
    keyframeBefore(before: number): BufferedSample | undefined;
    /**
     * Whether the buffer still keeps a keyframe it kept, and with it everything a walk from that keyframe reads, since the buffer lets its pictures go only
     * from the oldest it keeps, those before its head first, or all at once.
     * @param keyframe - The keyframe.
     * @returns Whether the buffer keeps it.
     */
    keeps(keyframe: BufferedSample): boolean;
    /**
     * The wall clock a sample, or a keyframe's mark, was taken at, in whole milliseconds since the Unix epoch, read on the run's clock as it stands at the
     * call: in a run that states its wall clock, the clock plus the sample's presentation time, rounded to a whole millisecond, or the sample's own stated
     * wall clock where it stands within a millisecond of that; in a run that states none, the same sum on the steady clock, turned into a wall clock at the
     * call, which keeps the answer true across a step of the wall clock; and while the buffer's run has read no picture, the sample's stated wall clock, or
     * its arrival turned into a wall clock at the call.
     * @param sample - The sample.
     * @returns The wall clock.
     */
    takenAt(sample: DatedSample): number;
    private get tierName();
    private get holdsSpan();
    private get holdsRun();
    private get reach();
    private follow;
    private readClock;
    private keepPicture;
    private advance;
    private askHeldFrom;
    private letGoBeforeHead;
    private standsAt;
    private keepSound;
    private bound;
    private displaceAt;
    private tell;
    private takeOff;
    private displace;
    private dropBefore;
    private endRun;
    private clear;
}
/**
 * How far back a tier's buffer of a span may reach from its newest picture: its span and the keyframe allowance. A buffer reaching back further drops its
 * head keyframe, which means no stretch from a keyframe it keeps to its newest picture reaches back further.
 * @param span - The buffer's span, in milliseconds.
 * @returns The reach, in milliseconds.
 */
export declare function longestReach(span: number): number;
