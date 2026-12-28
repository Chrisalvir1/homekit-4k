import type { Buffer } from 'node:buffer';
import type { CameraReporter, DebugWriter } from '../diagnostics/CameraReporter.js';
import type { Mp4SampleEntry, Mp4Track, Mp4TrackFragment } from '../mp4/mp4Boxes.js';
import type { RecorderLevel } from './BufferRecorder.js';
import type { WrittenPacket } from './ProducerReferenceTimeWriter.js';
/**
 * How long a recording is kept once its stream has ended and no reader reads it, in milliseconds. The hubs close a recording a few milliseconds before they
 * write its last verdict: a Start that verdict draws arrives after the recording's end. A clip whose reader ends with no Stop finalizes the same span
 * after that end.
 */
export declare const SERVED_RECORDING_GRACE: number;
/**
 * The most octets a camera's served recordings hold across every recording, counted on each fragment's bytes, a video level's among them: 100 MB, read as
 * 100,000,000 octets.
 */
export declare const SERVED_RECORDINGS_CEILING: number;
/**
 * What a camera's served recordings are made with: the camera's reporter, and the sensors whose recordings they serve.
 */
export interface ServedRecordingsOptions {
    /**
     * The camera's reporter, through which the recordings raise the `store-full` problem on the camera's channel, once for each episode past the ceiling.
     */
    readonly reporter: CameraReporter;
    /**
     * The camera's recorded sensors, each in lowercase, in the sensors' order: each sensor its camera buffer records, which gives each its recordings'
     * offset by its place.
     */
    readonly sensors: readonly string[];
}
/**
 * The initialization segment of a served recording, which the fragments after it follow.
 */
export interface ServedRun {
    /**
     * The initialization segment's bytes as the stream sent them.
     */
    readonly initialization: Buffer;
    /**
     * The video track the run's fragments are placed by.
     */
    readonly video: Mp4Track;
    /**
     * Each track's first sample entry, by track identifier, every track of the segment keyed and one whose entry is absent or does not read holding none.
     */
    readonly sampleEntries: ReadonlyMap<number, Mp4SampleEntry | undefined>;
}
/**
 * One fragment of a served recording, placed on the hub's timeline.
 */
export interface ServedFragment {
    /**
     * The fragment's index in its recording, from 0.
     */
    readonly index: number;
    /**
     * Where the fragment starts on the hub's timeline, an NTP time reduced modulo 2^64.
     */
    readonly place: bigint;
    /**
     * The fragment's duration as an NTP time span.
     */
    readonly duration: bigint;
    /**
     * The fragment's duration in its video track's timescale.
     */
    readonly timescaleDuration: bigint;
    /**
     * Each track's run of the fragment as the writer's walk read it, which a clip reads each track's decode time and length from.
     */
    readonly runs: readonly Mp4TrackFragment[];
    /**
     * The fragment's bytes as the stream sent them, from its `prft` box to the end of its `mdat`, absent once they are released.
     */
    readonly bytes?: Buffer;
}
/**
 * One fragment of a video level, kept on the served fragment it hangs from.
 */
export interface ServedLevelFragment {
    /**
     * The index of the served fragment the level's fragment hangs from, the one whose video decode span holds its first decode time.
     */
    readonly hangsFrom: number;
    /**
     * The fragment's decode time in its run's video timescale.
     */
    readonly decodeTime: bigint;
    /**
     * The fragment's duration in its run's video timescale.
     */
    readonly timescaleDuration: bigint;
    /**
     * The fragment's bytes as the level's stamp wrote them, from its `prft` box to the end of its `mdat`, absent once they are released with the served
     * fragment it hangs from, and from the start for a fragment placed after the ceiling released that served fragment or its own bytes while it waited.
     */
    readonly bytes?: Buffer;
}
/**
 * One run of a video level beside a served recording: the level's video alone from one initialization segment, its fragments in order, each hung from a
 * served fragment, and how far it is settled.
 */
export interface ServedLevelRun {
    /**
     * The level's tier.
     */
    readonly tierId: number;
    /**
     * The run's initialization segment as the level's stamp wrote it.
     */
    readonly initialization: Buffer;
    /**
     * The run's video track.
     */
    readonly video: Mp4Track;
    /**
     * Each track's first sample entry, by track identifier, as {@link ServedRun} keys them.
     */
    readonly sampleEntries: ReadonlyMap<number, Mp4SampleEntry | undefined>;
    /**
     * The run's fragments in order as the recording places them, each with its bytes while the served fragment it hangs from holds its own, and with none
     * where the ceiling released that served fragment, or the fragment's own bytes while it waited, before it was placed.
     */
    readonly fragments: readonly ServedLevelFragment[];
    /**
     * How far the run is settled, which the store works out from how far the run reaches: every served fragment whose index stands below it ends at or
     * before the end of the newest fragment the run's packets brought, none before its first, and every served fragment is once the run has ended and none
     * of its fragments waits, its mark then `Infinity`.
     */
    readonly settled: number;
}
/**
 * One reader of a served recording: an async iterable of the recording's own record of each fragment from an index, as they arrive, which ends at the
 * recording's end or at the reader's end, and yields a record whose bytes are released as it yields any other. A clip holds what it reads as these
 * records, with no bytes of its own but those a segment in flight carries, which is why the ceiling's release frees a fragment's bytes whoever has read it.
 * Until its clip ends it, the reader keeps every fragment from its start it has not reported sent, through its clip's stop once the clip bounds it there.
 */
export declare class ServedReader implements AsyncIterable<ServedFragment>, Disposable {
    private readonly recording;
    private readonly from;
    private readonly signal?;
    private readonly registration?;
    private readonly reported;
    private through?;
    private ended;
    constructor(recording: ServedRecording, from: number, signal?: AbortSignal);
    /**
     * Whether the reader has ended.
     */
    get done(): boolean;
    /**
     * Whether the reader still needs a fragment's bytes.
     * @param index - The fragment's index.
     * @returns Whether the fragment is at or past the reader's start, not yet reported sent and at or before the last index its clip needs, while the reader
     * runs.
     */
    needs(index: number): boolean;
    /**
     * Reports a fragment sent: its clip's object carrying it was answered, and the reader stops keeping it.
     * @param index - The index the iterator yielded with the fragment.
     */
    sent(index: number): void;
    /**
     * Bounds the fragments the reader needs at the last its clip can still send, its stop, or lifts the bound where none is given, and reads the recording's
     * release rule again, as a fragment reported sent does. Does nothing once the reader has ended.
     * @param index - The last index the clip can still send, or none to lift the bound.
     */
    needThrough(index?: number): void;
    /**
     * Ends the reader: its iterator ends and it keeps no fragment. Safe to call more than once.
     */
    readonly end: () => void;
    [Symbol.dispose](): void;
    [Symbol.asyncIterator](): AsyncGenerator<ServedFragment>;
}
export declare class ServedRecording {
    /**
     * The recorded sensor whose stream the recording serves, in lowercase.
     */
    readonly sensorUUID: string;
    /**
     * What the recording's stamps add below a millisecond, in NTP units, which its sensor's place among the camera's recorded sensors gives.
     */
    readonly offset: bigint;
    private readonly feed;
    private servedRun?;
    private readonly fragments;
    private readonly levelRuns;
    private readonly hanging;
    private waiting;
    private readonly readers;
    private readonly waiters;
    private readonly cut;
    private next?;
    private lowestHeld;
    private latestJudged?;
    private latestRecorded?;
    private ended;
    private unusable;
    private dropped;
    private grace?;
    constructor(feed: ServedRecordings, sensorUUID: string, offset: bigint);
    /**
     * Whether the recording takes no more fragments: its stream ended, it turned unusable, or the feed dropped it.
     */
    get closed(): boolean;
    /**
     * The index of the latest fragment the hub has judged Should Record, which bounds what a clip on the recording may upload while no stop is set, a
     * clip's own hold at a Should Not Record verdict bounding it further.
     */
    get latestShouldRecord(): number | undefined;
    /**
     * The number of fragments the recording has placed.
     */
    get length(): number;
    /**
     * The recording's initialization segment, once its stream has sent it.
     */
    get run(): ServedRun | undefined;
    /**
     * Each video level's runs as they stand, by tier, in the order they began.
     */
    get levels(): ReadonlyMap<number, readonly ServedLevelRun[]>;
    /**
     * A fragment of the recording.
     * @param index - The fragment's index.
     * @returns The fragment, its bytes absent once released.
     */
    fragment(index: number): ServedFragment | undefined;
    /**
     * Records what the writer read of one packet. A packet with no reading is skipped, the end marker among them. A fragment before any initialization
     * segment, or one whose video run has no duration, marks the recording unusable, which takes no more fragments. Each served fragment placed places the
     * level fragments that wait on it, in order, before any reader wakes. A video level's packet goes to the level's runs, an end packet that carries no
     * bytes among them. Never throws.
     * @param written - The packet as the writer wrote it, or as its stamp wrote a level's.
     * @param level - What a level's packet carries beside its bytes, absent for the stream's own packets.
     */
    add(written: WrittenPacket, level?: RecorderLevel): void;
    /**
     * Marks the recording's stream ended, and it takes no more fragments, every waiting level fragment dropped and every level's run settled. Safe to call
     * more than once.
     */
    end(): void;
    /**
     * Finds the fragment whose start or end lies within half that fragment's duration of a place, inclusive, the earlier answering when two do.
     * @param place - An NTP time on the hub's timeline.
     * @param edge - Whether the place names a fragment's start or its end.
     * @returns The fragment, with no bytes when they are released, or `undefined` when no boundary lies within reach.
     */
    fragmentAt(place: bigint, edge: 'start' | 'end'): ServedFragment | undefined;
    /**
     * Records the hub's verdict on the fragment a Start would name at a place, moving the latest judged fragment forward and never back, and the latest
     * fragment judged Should Record with it when the verdict says so.
     * @param place - The verdict's place on the hub's timeline.
     * @param record - Whether the verdict reads Should Record.
     * @returns Whether a fragment's start lay within reach of the place.
     */
    judged(place: bigint, record: boolean): boolean;
    /**
     * Opens a reader at a fragment. A reader opened on a dropped recording has already ended.
     * @param from - The index of the reader's first fragment.
     * @param signal - A signal that ends the reader.
     * @returns The reader.
     */
    read(from: number, signal?: AbortSignal): ServedReader;
    /**
     * Waits for the recording to change: every wait wakes at each reading of its release rule and at its drop.
     * @param signal - A signal that ends the wait.
     * @returns A promise that resolves at the next change, or once the signal aborts.
     */
    changed(signal?: AbortSignal): Promise<void>;
    /**
     * Reads the release rule again, then the feed's ceiling, and wakes every wait. The feed calls it when its holding changes, and a reader when it reports a
     * fragment sent.
     */
    reconcile(): void;
    /**
     * Releases the recording's oldest bytes, whoever needs them, for the feed's ceiling: those of its lowest fragment that holds any, with every level
     * fragment that hangs from it, and where none does, those of the first waiting level fragment to arrive that still holds any, which waits on with none.
     * @returns Whether any bytes were released, `false` for a recording that holds none.
     */
    releaseOldest(): boolean;
    /**
     * The octets the ceiling released that the release rule would still keep, which the feed adds to the octets held to read whether its store stands at or
     * under the ceiling by the rule alone: each fragment's by the index the rule reads it at, a waiting level fragment's at the index the recording places
     * next. Octets the rule no longer keeps are forgotten.
     * @returns The octets.
     */
    owed(): number;
    /**
     * Leaves a reader that ended: it keeps no fragment and the grace may start.
     * @param reader - The reader.
     */
    readerEnded(reader: ServedReader): void;
    /**
     * Drops the recording whole, verdicts and all: it ends every reader, takes no more fragments, releases its timer and arms none again. The feed calls it.
     */
    drop(): void;
    private keeps;
    private release;
    private addLevel;
    private placeWaiting;
    private hang;
    private workOut;
    private spanOf;
    private untally;
    private owe;
    private settleLevels;
    private tellDropped;
    private passReleased;
    private armGrace;
}
/**
 * The recordings one camera's recording streams served, kept for its clips: one begun at each stream's start, each of the sensor its stream records, and
 * each kept while its stream runs or a reader reads it and for {@link SERVED_RECORDING_GRACE} after its stream has ended and no reader reads it. While
 * the feed does not hold, which it does not until the camera is provisioned for uploads, a recording keeps no fragment's bytes but those a reader needs.
 *
 * A hub's verdicts and upload commands name a time and no sensor. Each recording's stamps add its sensor's offset below a millisecond: 0 for the first
 * recorded sensor and, for each later one, its place in the list times a millisecond over the number recorded, in NTP units rounded down. A recording's
 * first stamp is a whole millisecond before the offset and a hub steps from it by whole milliseconds, which means every time a hub names keeps its
 * recording's offset, whatever its fragments' lengths. A time is the sensor's whose offset lies nearest the part of the time below a millisecond, read
 * round the millisecond, since a hub's rounding can put a time a few nanoseconds before its stamp. A Start and a verdict find their fragment across that
 * sensor's recordings kept, newest first, and a camera of one sensor reads every time as its sensor's.
 *
 * The bytes every recording holds stay at or under {@link SERVED_RECORDINGS_CEILING}, read again at each reading of a recording's release rule and at each
 * drop. Past it the oldest bytes held go, the oldest recording's lowest fragment first, whoever needs them, and the episode raises one `store-full`
 * problem, naming the sensor of the recording that gave up its bytes first. The episode ends at a reading that releases nothing once the bytes the
 * release rules keep, those the ceiling released among them, stand at or under the ceiling again, which is why a store the rules keep full is told of
 * once however many fragments it releases. A clip holds no fragment's bytes but those of the one object each of its tracks has in flight, which is why a
 * release frees what it takes and the ceiling bounds the served video a camera holds. Under the ceiling every release is the rule's.
 */
export declare class ServedRecordings implements Disposable {
    private readonly recordings;
    /**
     * The camera's reporter's debug events on the served recordings' debug name, which each recording of the feed writes through as well.
     */
    readonly debug: DebugWriter;
    private readonly options;
    private held;
    private octets;
    private full;
    private readonly offsets;
    /**
     * Makes a camera's served recordings.
     * @param options - The camera's reporter and its recorded sensors.
     */
    constructor(options: ServedRecordingsOptions);
    /**
     * Whether the camera is provisioned for uploads, which means its recordings keep fragments for the hub's next Start.
     */
    get holding(): boolean;
    set holding(holding: boolean);
    /**
     * Begins the recording of one recording stream.
     * @param sensorUUID - The recorded sensor the stream records, in lowercase.
     * @returns The recording, which the stream adds each written packet to and ends at its close, carrying the offset its stamps add.
     */
    begin(sensorUUID: string): ServedRecording;
    /**
     * The recorded sensor a hub's time names: the one whose offset lies nearest the part of the time below a millisecond, read round the millisecond, the
     * earlier in the sensors' order where two lie as near.
     * @param place - An NTP time on the hub's timeline.
     * @returns The sensor, in lowercase.
     */
    sensorAt(place: bigint): string;
    /**
     * Finds a fragment by a place across every recording of a sensor kept, newest first.
     * @param place - An NTP time on the hub's timeline.
     * @param edge - Whether the place names a fragment's start or its end.
     * @param sensorUUID - The sensor whose recordings are read, in lowercase, the one the place names by default.
     * @returns The fragment and its recording, or `undefined` when no recording of the sensor holds a boundary within reach.
     */
    fragmentAt(place: bigint, edge: 'start' | 'end', sensorUUID?: string): {
        fragment: ServedFragment;
        recording: ServedRecording;
    } | undefined;
    /**
     * Records a hub's verdict on the newest recording of the sensor its place names holding a fragment that starts within reach of the place.
     * @param place - The verdict's place on the hub's timeline.
     * @param record - Whether the verdict reads Should Record.
     * @returns The recording and the index of the fragment the verdict names, or `undefined` when no recording holds a fragment start within reach.
     */
    judged(place: bigint, record: boolean): {
        index: number;
        recording: ServedRecording;
    } | undefined;
    /**
     * Ends and drops every recording, each drop ending its readers and releasing its timer. A stream still running adds nothing to its dropped recording.
     */
    clear(): void;
    /**
     * Leaves a recording whose grace ended, dropping it.
     * @param recording - The recording.
     */
    dropRecording(recording: ServedRecording): void;
    /**
     * Counts the octets a recording takes or releases.
     * @param octets - The octets, negative for bytes released.
     */
    tally(octets: number): void;
    /**
     * Reads the ceiling again: past it the oldest bytes held go, oldest recording first, raising the episode's one problem, and an open episode ends at a
     * reading that releases nothing once the bytes the release rules keep stand at or under the ceiling.
     */
    bound(): void;
    [Symbol.dispose](): void;
    private raise;
}
