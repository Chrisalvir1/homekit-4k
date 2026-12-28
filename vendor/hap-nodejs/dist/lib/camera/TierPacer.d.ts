import type { BufferedSample, BufferPlace, TierBuffer } from './buffer/CameraBuffer.js';
import type { StreamTierMedium } from './StreamingOptions.js';
/**
 * What a pacer releases to: its tier's demand, which hands each sample it is given to the half of its medium.
 */
export interface PacedDemand {
    /**
     * Whether a consumer of the demand has an opening whose keyframe the buffer still keeps and which has taken no start yet or waits on its session's room,
     * which means the pacer's next turn runs a millisecond on: the opening takes its start in that turn, ahead of the next live picture's release, or the event loop
     * frees the room between. An opening that has its start and waits for the live edge, or that waits for the next keyframe's release, counts for nothing
     * here, and is handed on in the turn of the release it waits for.
     */
    behind(): boolean;
    /**
     * Whether a packet or a frame consumer is joined to the demand, behind the live releases or among them, which means a sample released is sent and not let go.
     * The library's own hold of the tier is no consumer.
     */
    consumed(): boolean;
    /**
     * Hands one released sample to the half of its medium, which places it on the demand's run and sends it to the consumers joined for its medium.
     * @param sample - The sample.
     * @param now - The moment of the release, in milliseconds of the steady clock.
     */
    release(sample: BufferedSample, now: number): void;
    /**
     * Ends the run of times the samples released so far stood on, and the next sample released opens a later one.
     */
    endRun(): void;
    /**
     * Hands each consumer in an opening the pictures of its opening the live edge has reached, in a turn of the pacer's after that turn's releases, which
     * move the edge and place the keyframe an opening takes its start from.
     * @param now - The moment of the turn, in milliseconds of the steady clock.
     */
    open(now: number): void;
    /**
     * Fails the demand as a failed stream fails it, every hold's route called, with no problem of its own: the pacer releases nothing more once its place
     * is taken off the tier's buffer, and a demand left serving would hold each of its views on its last picture.
     */
    failed(): void;
}
/**
 * One tier demand's pacer, which sends the tier's samples to every viewer at once on one schedule, read from the stream's own times and its arrivals.
 *
 * It hears the tier's buffer through a place that holds no keyframe, which is why it holds no head and no trim displaces it: it is told each sample the buffer
 * takes, kept or passed over, each fragment's end and each run's end, and keeps none of a recording's lead-up, which no viewer is sent and which opens no
 * run. The place answers the buffer where the pictures it holds back begin, its first picture whose release has not fallen due, which has the buffer keep
 * the pictures its span rule drops from the latest keyframe released on: a viewer that joins while the pacer holds the tier's newest keyframe back opens
 * at once from that released one. It keeps the samples it was told and has not released by reference, never by copy:
 * a run's end, which empties the buffer inside the plugin's call, loses none of them. It releases each to its demand on its one timer, in a turn of
 * its own and never inside a plugin's call of the stream. A sample is released once its due moment passes, sent where a consumer is joined and let go
 * where none is.
 *
 * The rule: a fragment arrives as the buffer is told its end, its last byte, and its lateness is that arrival less its first picture's decode time's
 * distance from its run's first picture. Its start is its arrival plus the target less that lateness, never less than its arrival. The target rises at once
 * to a later arrival and falls slowly while arrivals come earlier, never below the lateness in hand, and stands no higher than the ceiling above the floor,
 * which is why recurring jitter is paced at the latest late arrival's lateness and a stall leaves the stream at most the ceiling behind its floor. A fragment of sound
 * alone enters none of the rule's state. The rule starts afresh at each run's end, an initialization segment's among them, and what an ended run left leaves
 * first, in order, in the pacer's next turn.
 *
 * The schedule is the paced write's, which the rule was measured on, but for choices the pacer makes. What an ended run left leaves in the next turn, where
 * the paced write holds a fragment queued ahead of a new header to its own due time. A new run never waits on an old one. Sound is due by its own decode
 * time, where the paced write sent it with the picture its bytes adjoined: it plays at its own moment whatever a fragment's layout. On a stream whose
 * pictures are out of presentation order, a sound leaves about one composition offset after the picture it plays with, each due by its decode time. A
 * fragment of sound alone leaves the schedule of a fragment still held as it stands and is due by its own decode times, where the measured feed wrote it
 * whole behind the held fragment, which then sent the frames it had left at once. And a fragment whose picture the format check refuses reaches the buffer
 * without it, which means the pacer reads it as a fragment of sound alone and it enters neither the floor nor the target, where the measured feed read every
 * fragment it cut into the floor and the target.
 *
 * With no consumer joined it keeps the rule's state at each fragment's end, lets go each sample whose due moment has passed, read at each fragment's end and
 * at a join, and arms no timer; with one joined it lets nothing go unsent. A consumer in an opening counts as joined, and each turn hands it its opening
 * after the turn's releases: the opening reads where the releases end and each picture of it is handed once the live edge, which a release moves, has
 * reached its timestamp. While the buffer keeps an opening's keyframe, a turn runs a millisecond on for an opening that has taken no start yet, which
 * takes it in that turn, and the next live picture's release reaches its keyframe. While the buffer keeps the keyframe of an opening whose session's room holds it
 * back, a turn runs a millisecond after the one before: the event loop runs the send completions that free the room between. An opening that has its start and waits for
 * the live edge, or that waits for the next keyframe's release, arms no turn of its own: the turns run at the samples' due moments, and the one whose release it waits
 * for hands it on. From its demand's failure on it releases nothing and keeps nothing more, and it gives its place up as its demand leaves its tier. A
 * pacer whose place the buffer takes off, at a throw from one of its own calls, stops and fails its demand, every view on the tier ending through its
 * route.
 */
export declare class TierPacer implements BufferPlace {
    private readonly buffer;
    private readonly demand;
    private readonly arriving;
    private samples;
    private schedules;
    private run;
    private releasedRun?;
    private floor;
    private target?;
    private origin?;
    private last?;
    private timer?;
    private armedFor;
    private halted;
    /**
     * Makes a demand's pacer, which takes its place in the tier's buffer at once.
     * @param buffer - The tier's buffer.
     * @param demand - The demand the pacer releases to.
     */
    constructor(buffer: TierBuffer, demand: PacedDemand);
    /**
     * Whether the pacer has stopped, at its demand's failure, as its demand left its tier or as its place was taken off, which fails its demand, from which
     * on it releases nothing.
     */
    get stopped(): boolean;
    taken(sample: BufferedSample): void;
    fragmentEnd(): void;
    ending(): void;
    displaced(): void;
    heldFrom(): number;
    /**
     * Releases, in a turn of the caller's own, every sample whose due moment is at or before a moment, each medium in the order the stream delivered it, the
     * samples of an ended run first, and the demand's run ended between a run's last sample and the next run's first. This is the pacer's release entry, which
     * its timer calls with the steady clock's moment; a caller with no timer passes a moment past every due moment to release everything scheduled, and a
     * sample whose fragment has not ended is never due.
     * @param now - The moment, in milliseconds of the steady clock, which each sample released is placed at.
     */
    release(now: number): void;
    /**
     * Lets go, while no consumer is joined, each sample whose due moment has passed, as a join reads them before its consumer is added. A consumer that
     * joins takes nothing that fell due before it.
     */
    letGoDue(): void;
    /**
     * The place in the delivery order of the first sample of a medium a release at a moment leaves waiting, each sample of the medium before it having fallen
     * due, which is how a join and an opening read which samples of the buffer have been released.
     * @param medium - The medium.
     * @param now - The moment, in milliseconds of the steady clock.
     * @returns The sample's order, or `Infinity` while every sample of the medium the pacer was told has fallen due.
     */
    waitingFrom(medium: StreamTierMedium, now: number): number;
    /**
     * Arms the timer for the next due moment while a consumer is joined, and cancels it while none is, as a join or a release of a consumer leaves the demand.
     */
    follow(): void;
    /**
     * Stops the pacer at its demand's failure: the samples waiting are let go unsent, the timer is cancelled, and nothing more is kept or released.
     */
    halt(): void;
    /**
     * Stops the pacer as its demand leaves its tier and gives its place in the tier's buffer up, before the buffer empties.
     */
    close(): void;
    private schedule;
    private enqueue;
    private dueOf;
    private collect;
    private arm;
    private cancel;
    private readonly turn;
}
