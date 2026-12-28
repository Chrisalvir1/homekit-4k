import type { HAPConnection } from '../util/eventedhttp.js';
import type { BufferedSample, TierBuffer, TierBufferOptions } from './buffer/CameraBuffer.js';
import type { TierKeeperReason } from './buffer/TierKeeper.js';
import type { AudioStreamTier, VideoStreamTier } from './capabilities/streamTiers.js';
import type { CameraReporter } from './diagnostics/CameraReporter.js';
import type { Mp4StreamSample } from './mp4/Mp4StreamReader.js';
import type { CameraKeyframe, MultiTierStreamingDelegate, SensorStreamTiers, StreamTierMedium, TierDemandReason, TierFrame, TierStream, TierStreamStatistics } from './StreamingOptions.js';
import { Buffer } from 'node:buffer';
import { ClockRun, RTPClock } from './rtp/RTPClock.js';
import { TierPacer } from './TierPacer.js';
import { TierAskSchedule } from './TierStandingJoin.js';
export type DemandState = 'starting' | 'started' | 'ending' | 'ended';
/**
 * The most time a started demand's stream may hand over no picture after its last, whoever holds the tier, which the keeper reads too for the gap it
 * tells an open recording of.
 */
export declare const LONG_GAP_TIME: number;
/**
 * The most time a running demand's stream may hand over no picture from its camera's source being stated reconnecting, counted in place of the long-gap
 * time until its next picture, which the keeper reads too for the gap.
 */
export declare const RECOVERING_GAP_TIME: number;
export interface TierContext {
    readonly delegate: MultiTierStreamingDelegate;
    readonly reporter: CameraReporter;
    readonly sensorUUID: string;
    readonly clock: RTPClock;
    readonly strict: boolean;
    microphoneMuted: boolean;
}
/**
 * What a viewer's keyframe request came to, which the session at home and the stream from away each write as one debug event: `answered`, its consumer
 * opened again from the latest keyframe released, or the first reason the checks find in their order for passing it by: `stopped` for a hold released or
 * with no consumer of the picture and for a demand whose pacer has stopped, `no keyframe kept` where the buffer keeps no keyframe whose release has
 * fallen due, `answered from this keyframe already` where that keyframe is the one the consumer was last answered from, `in an opening` for a consumer in
 * an opening of its own, and `stopped` for a consumer that has left its half.
 */
export type KeyframeAnswer = 'answered' | 'no keyframe kept' | 'answered from this keyframe already' | 'in an opening' | 'stopped';
/**
 * How a demand's start ended for a hold that waited on it, which each holder branches on: `started` where the demand serves, `cut` where the start's own
 * bound withdrew it, and `refused` for a refused start, a failed stream and a demand a reset, the
 * camera's removal or the camera going out of service withdrew. A holder answers a `cut` as at a cut of its own wait.
 */
export type StartAnswer = 'started' | 'refused' | 'cut';
/**
 * What joins a tier: the holder's route for a failed tier, at which the holder loses its hold. The route is called once for each of the holder's holds on
 * the tier, one still waiting on the tier's start among them, and the holder releases the hold it lost, a standing join in a later turn, and asks for the
 * tier again on the tier's schedule. A holder carries no connection: the library holds a tier itself with none, and a packet join hands in its own
 * session's connection for the packet size.
 */
export interface TierHolder {
    /**
     * Tells the holder it has lost its hold on a tier whose stream failed.
     */
    tierFailed(): void;
}
export interface PacketConsumer {
    readonly free: number;
    readonly capacity: number;
    send(packet: Buffer, octets: number, now: number): boolean;
}
/**
 * What a demand hands each frame of a medium whole, after the packets it cuts for that medium's packet consumers: a consumer that carries a frame as one
 * unit, joined through a join of its own kind. It never joins or releases in the turn of its own hand-over: its way out is its holder's route or its
 * holder's own end, each of which releases in a later turn.
 */
export interface FrameConsumer {
    /**
     * Takes one frame of the medium the consumer joined for, which the demand checked: a picture of its opening, on the opening's own timestamps, and then
     * each frame the tier's pacer releases, at the timestamp the demand placed it at, but for a picture before a keyframe after the consumer's join to the
     * live releases and after each run's opening, which it is never handed. A throw is reported once, as a library-failure problem, takes the consumer off
     * and loses its holder's hold through the holder's route, and the consumers after it still take the frame.
     * @param frame - The frame, its `keyframe` with it, whose bytes the consumer reads before the call returns.
     * @param timestamp - The frame's timestamp, whole, which the wire writes modulo 2^32.
     * @param opensRun - Whether the frame opens a run of times for its medium, its medium's first of the run, which a live release alone carries: a
     * picture of an opening is handed with it unset.
     */
    take(frame: TierFrame, timestamp: number, opensRun: boolean): void;
}
/**
 * What a join adds to its tier's demand, tagged by the join that made it, which its hold's release takes off again: for a packet or a frame consumer the
 * medium it takes, the consumer's own and never the tier's, and the holder whose route a throw from the consumer's send or hand-over takes. A hold alone,
 * the library's own hold of the tier, adds no consumer and counts among the demand's joins.
 */
export type TierJoin = {
    readonly kind: 'packets';
    readonly medium: StreamTierMedium;
    readonly consumer: PacketConsumer;
    readonly holder: TierHolder;
} | {
    readonly kind: 'frames';
    readonly medium: StreamTierMedium;
    readonly consumer: FrameConsumer;
    readonly holder: TierHolder;
} | {
    readonly kind: 'hold';
};
type MediumJoin = Exclude<TierJoin, {
    kind: 'hold';
}>;
export declare class DemandHalf {
    /**
     * The half's medium.
     */
    readonly medium: StreamTierMedium;
    /**
     * The packets the half's consumers were sent, their bytes and the frames and packets it dropped, which the stream's statistics sum.
     */
    packets: number;
    bytes: number;
    drops: number;
    private readonly demand;
    private readonly buffer;
    private readonly consumers;
    private readonly frameConsumers;
    private readonly openings;
    private readonly awaitingKeyframe;
    private readonly answered;
    private readonly run;
    private readonly mutedBy?;
    private cutter?;
    private warnedParameterSets;
    constructor(demand: TierDemand, medium: StreamTierMedium, run: ClockRun, buffer: TierBuffer, mutedBy?: Pick<TierContext, 'microphoneMuted'>);
    /**
     * The consumers joined to the half, of every kind, those in an opening among them.
     */
    get joined(): number;
    /**
     * Whether an opening of the half has the pacer run its next turn a millisecond on, while the buffer still keeps its keyframe: one that has taken no start
     * yet, which takes it in that turn, ahead of the next live picture's release, and that release reaches its keyframe's timestamp and hands it, and one
     * whose last turn stopped on a frame its session's sender had no room for, which is why the event loop runs the send completions that free the room between. An
     * opening that has its start and waits for the live edge, or that waits for the next keyframe's release, counts for nothing here, since only a release
     * moves it on, and a half with no opening answers on its count alone. The pacer's arming for a tier no view is opening on reads no buffer and makes
     * nothing.
     */
    get behind(): boolean;
    /**
     * The packet consumers joined to the half.
     */
    get packetConsumers(): number;
    admits(sample: Mp4StreamSample): boolean;
    release(sample: BufferedSample, now: number): void;
    makeCutter(packetSize: number): void;
    add(join: MediumJoin, keyframe?: BufferedSample): void;
    remove(join: MediumJoin): void;
    answer(join: MediumJoin, keyframe: BufferedSample | undefined): KeyframeAnswer;
    open(now: number): void;
    private place;
    private stillWaiting;
    private send;
    private sendPackets;
    private handOver;
    private sendTo;
    private handTo;
    private takeOff;
    private joinLive;
    private leaveLive;
    private openOn;
    private catchUp;
    private stretchRate;
    private hand;
    private checkParameterSets;
}
export declare class TierDemand implements TierStream {
    readonly settled: Promise<void>;
    readonly left: Promise<void>;
    readonly halves: Readonly<Record<StreamTierMedium, DemandHalf>>;
    readonly pacer: TierPacer;
    readonly tier: TierStream['tier'];
    readonly reason: TierDemandReason;
    readonly reporter: CameraReporter;
    readonly fields: {
        readonly sensorUUID: string;
        readonly tierId: number;
    };
    state: DemandState;
    private readonly run;
    private readonly videoTier;
    private readonly holds;
    private readonly reader;
    private holdJoins;
    private packetSize;
    private resolveSettled;
    private resolveLeft;
    private settling;
    private failed;
    private pendingStart?;
    private readonly scope;
    private withdrawnAtBound;
    private toldPastPeak;
    private toldNoSound;
    private silence?;
    private startMoment;
    private firstArrival?;
    private live;
    constructor(tier: Tier, reason: TierDemandReason);
    /**
     * The demand's tier as its sentences name it.
     */
    get tierName(): string;
    /**
     * Whether the demand's start is still pending, with no failure or end ahead of it.
     */
    get waiting(): boolean;
    /**
     * Whether the demand has started and its stream has not failed, which a hold's answer reads.
     */
    get serving(): boolean;
    /**
     * How the demand's start ended for a hold that waited on it, read once the demand has settled: `started` where the demand serves, `cut` where its start's
     * own bound withdrew it, still pending `DELEGATE_CALL_TIMEOUT` after its call, and `refused` otherwise.
     */
    get startAnswer(): StartAnswer;
    start(): void;
    write(chunk: Buffer): void;
    discontinuity(): void;
    statistics(): TierStreamStatistics;
    use<T extends AsyncDisposable | Disposable | null | undefined>(value: T): T;
    defer(release: () => unknown): void;
    fail(reason: string): void;
    addHold(hold: TierHold): void;
    releaseHold(hold: TierHold): void;
    heldBeside(hold: TierHold): boolean;
    cutFor(connection: HAPConnection): number;
    join(join: TierJoin): void;
    leave(join: TierJoin): void;
    answerKeyframeRequest(join: MediumJoin): KeyframeAnswer;
    readStretch(rate: number): void;
    /**
     * Ends the demand at once, whatever still holds it, as the camera that raised it is torn down: every cleanup a start registered is called in that turn,
     * after the teardown's parts have told each view's end, and before a camera built over the same services starts the tier again. A demand ended already
     * changes nothing.
     */
    close(): void;
    withdraw(outcome: string, warn?: boolean): void;
    sourceRecovering(): void;
    private opensFrom;
    private releasedKeyframe;
    private get feeds();
    private get withdrawable();
    private withdrawAtBound;
    private readTracks;
    private take;
    private leadUp;
    private pictured;
    private arm;
    private stopSilence;
    private silenced;
    private endFragment;
    private failWith;
    private failHolds;
    private resolve;
    private refuse;
    private settle;
    private end;
    private leaveTier;
}
/**
 * What a video tier's stream's sound is for, which the table sets once from its tier set: `'own'` for a tier whose settled entry reads `sound` true on a
 * sensor whose audio states its source `'tier'`, its sound serving the views of that tier and, on the served tier, its recordings; `'shared'` for the
 * sound's tier of a sensor whose audio states `'shared'`, its sound serving every view of the sensor; and `'ignored'` for every tier whose entry reads
 * `sound` false, whatever the source, whose stream's Opus track each demand reads as none.
 */
export type TierSound = 'own' | 'shared' | 'ignored';
export declare class Tier {
    readonly context: TierContext;
    readonly encoding: VideoStreamTier;
    readonly entry: TierStream['tier'];
    readonly tierId: number;
    readonly payloadType: number;
    readonly buffer: TierBuffer;
    readonly sound: TierSound;
    demand?: TierDemand;
    readonly asks: TierAskSchedule;
    toldSilence: boolean;
    constructor(context: TierContext, encoding: VideoStreamTier, entry: TierStream['tier'], payloadType: number, buffer: TierBuffer, sound: TierSound);
    release(demand: TierDemand): void;
}
/**
 * The sensor's audio tier as the table keeps it: the stream tier it was advertised from, which describes the Opus the sensor's streams carry, and the
 * payload type every video tier's sound is sent under. It raises no demand, since the sound comes inside a video tier's stream: each tier's own, or the
 * sensor's sound tier's alone where the sensor's audio states its source `'shared'`.
 */
export interface AudioTier {
    readonly context: TierContext;
    readonly advertised: AudioStreamTier;
    readonly tierId: number;
    readonly payloadType: number;
}
/**
 * One join's hold on a tier's demand, the handle a join answers: the join raised the demand or kept the one the tier has and added the holder's consumers,
 * a consumer of the picture handed its opening from the tier's buffer where it joined behind, and each sent the packets or handed the frames of its medium
 * the pacer releases from then on, a picture of the live releases from a keyframe after the join and after each run's opening, or none for a hold alone.
 * A viewer's keyframe request comes through the hold its consumer joined with: the demand answers that consumer alone. The hold's release takes
 * those consumers off, in an opening or live, and lets the demand end with its last join.
 */
export declare class TierHold {
    /**
     * The holder, whose route a failed tier calls.
     */
    readonly holder: TierHolder;
    private readonly demand;
    private readonly joins;
    private released;
    constructor(demand: TierDemand, holder: TierHolder, joins: readonly TierJoin[]);
    /**
     * Whether the demand's start is still pending, which means the hold's answer is still to come.
     */
    get waiting(): boolean;
    /**
     * Whether the demand has started and its stream has not failed, read from the demand's state as it stands.
     */
    get started(): boolean;
    /**
     * Answers how the demand's start ended for this join, once it starts, is refused, fails or ends while the join waits, and at once for a demand that has
     * settled: `started` where the demand serves; `cut` where the start's own bound withdrew it, still pending `DELEGATE_CALL_TIMEOUT` after its call, which means
     * the holder answers as at a cut of its own wait; and `refused` for a refused start, a failed stream and a demand a reset, the camera's removal or the
     * camera going out of service withdrew. A hold no wait answers reads {@link TierHold.started}, the demand serving as it stands.
     * @returns The start's answer, never rejecting.
     */
    answer(): Promise<StartAnswer>;
    /**
     * Whether a hold other than this one keeps the demand.
     */
    get shared(): boolean;
    /**
     * Answers once the demand leaves its tier, at its end or at its refused start, after the delegate hears an end the demand sends.
     * @returns A promise settled as the demand leaves its tier, never rejecting.
     */
    ended(): Promise<void>;
    /**
     * Takes a viewer's keyframe request for the hold's consumer of the picture, which the demand opens again from the tier's buffer by its answer, and does
     * nothing for a hold released already or one with no consumer of the picture.
     * @returns What the request came to, `stopped` for a hold released already or one with no consumer of the picture.
     */
    answerKeyframeRequest(): KeyframeAnswer;
    /**
     * Releases the hold, taking each of its joins' consumers off the demand first, and does nothing more for a hold released already.
     */
    release(): void;
}
/**
 * One video sensor's tier model, which the camera controller builds for each sensor and hands that sensor's stream management: every tier the sensor
 * uses, the tiers it offers to viewers among them, each video tier's buffer and its demand from its first join to its last, the sensor's one RTP clock every tier's
 * picture and sound are timed on, and the delegate's demand calls. A viewer's keyframe request goes to the hold its consumer joined with, whose demand
 * answers it from the tier's buffer. A demand reads each sample its stream is written and keeps it in its tier's buffer, and its pacer releases each but
 * a recording's lead-up in a turn of its own, when the demand times it and cuts it into the packets its joined consumers send. A holder joins a tier in
 * one step, through the join of its consumers' kind, naming the medium each packet or frame consumer takes, and the library's own hold joins with no
 * consumer. Only a join that raises a tier's demand runs plugin code, the delegate's tierDemandStarted, and a join into a running demand runs none.
 */
export declare class TierTable {
    /**
     * The sensor's tier set, the very object the table was made from, whose stream tiers the sensor's services advertise.
     */
    readonly streamTiers: SensorStreamTiers;
    /**
     * The sensor's UUID, in lowercase.
     */
    readonly sensorUUID: string;
    /**
     * Every video tier the sensor uses by identifier, in the sensor's order, a tier no viewer is offered among them: every reader of a recording, the
     * keepers, a reset and a snapshot read them.
     */
    readonly videoTiers: ReadonlyMap<number, Tier>;
    /**
     * The tiers the sensor offers to viewers by identifier, the same tiers {@link TierTable.videoTiers} holds, in the order the sensor's services advertise
     * them: a view at home names its tier among them, and a view from away is offered each of them.
     */
    readonly offeredTiers: ReadonlyMap<number, Tier>;
    /**
     * The sensor's audio tier, its one, which raises no demand.
     */
    readonly audioTier: AudioTier;
    /**
     * The sensor's sound tier, the one its tier set names, which a view from away takes its sound from: the sensor's best offered tier where its audio
     * states its source `'tier'`, and the tier whose sound serves every view of the sensor where it states `'shared'`, which can be a tier no viewer is
     * offered.
     */
    readonly soundTier: Tier;
    private readonly context;
    /**
     * Makes a sensor's tiers, each on the sensor's one clock with a buffer of its own, the Microphone unmuted. The tiers arrive validated by the camera's
     * streaming options.
     * @param delegate - The camera's delegate, which every tier's demand reports to.
     * @param streamTiers - The sensor's stream tiers, with whether the camera was given strict.
     * @param buffer - Makes a video tier's buffer, given the tier by its sensor in lowercase and its identifier and the camera's reporter, at the composition
     * root that makes the table.
     * @param reporter - The camera's reporter, which every tier, demand and half of the table and each tier's buffer report through.
     */
    constructor(delegate: MultiTierStreamingDelegate, streamTiers: SensorStreamTiers, buffer: (options: TierBufferOptions) => TierBuffer, reporter: CameraReporter);
    /**
     * The tier a view of a tier takes its sound from: the sensor's sound tier for a tier whose sound is ignored, and the tier itself otherwise, its own
     * stream's sound serving its views.
     * @param tier - The tier the view takes its picture from.
     * @returns The tier the view takes its sound from.
     */
    soundTierOf(tier: Tier): Tier;
    /**
     * Joins a tier with a packet consumer for each medium given, in one step: the join raises the tier's demand when it has none, decides the demand's packet
     * size from the listening family of its connection's HAP server when no packet consumer is joined, adds each consumer made for that size, and calls the
     * delegate for a demand it raised only after, which is why a stream the plugin writes inside its tierDemandStarted reaches every consumer as the pacer releases it
     * and a stream failed inside it loses the holder's hold. A join into a running demand calls the delegate for nothing.
     * @param tier - The tier.
     * @param holder - The holder, whose route a throw from a consumer's send calls.
     * @param connection - The connection of the holder's session, whose HAP server's listening family decides the packet size.
     * @param media - The media the holder takes, each sent under the payload type its consumer writes.
     * @param joining - Makes a medium's consumer, given the demand's packet size: one of the picture is handed its opening across the pacer's turns where the
     * tier's buffer keeps a keyframe the pacer has released, and each is sent every packet the demand cuts of its medium from the next frame the pacer
     * releases on once it joins the live releases, the sound's at once, though a consumer of the picture is sent no picture before a keyframe after its join
     * to the live releases and after each run's opening, an opening starting at a keyframe already.
     * @returns The join's hold.
     */
    join(tier: Tier, holder: TierHolder, connection: HAPConnection, media: readonly StreamTierMedium[], joining: (medium: StreamTierMedium, packetSize: number) => PacketConsumer): TierHold;
    /**
     * Joins a tier with a frame consumer of one medium, in one step, as {@link TierTable.join} joins packet consumers: the join raises the tier's demand when
     * it has none, adds the consumer, and calls the delegate for a demand it raised only after, a join into a running demand calling it for nothing. A
     * frame consumer is a view from away's, and opens as a session at home does: a consumer of the picture is handed its opening across the pacer's turns as
     * the live edge reaches each picture, and one of the sound joins the live releases. A consumer of the live pictures is handed no picture before a
     * keyframe after its join and after each run's opening, its sound flowing meanwhile, and an opening starts at a keyframe already.
     * @param tier - The tier.
     * @param medium - The medium the consumer takes.
     * @param holder - The holder, whose route a throw from the consumer's hand-over calls.
     * @param consumer - The consumer, which is handed its opening, if it has one, and then every frame of its medium the pacer releases from the next frame
     * on, a picture from the next keyframe where it joins the live releases with no opening and after each run's opening.
     * @returns The join's hold.
     */
    joinFrames(tier: Tier, medium: StreamTierMedium, holder: TierHolder, consumer: FrameConsumer): TierHold;
    /**
     * Holds a tier with no consumer, in one step, as {@link TierTable.join} joins packet consumers: the join raises the tier's demand when it has none,
     * counts among the stream's consumers, and calls the delegate for a demand it raised only after, a join into a running demand calling it for nothing.
     * @param tier - The tier.
     * @param holder - The holder, whose route a failed tier calls.
     * @param reason - Why the library holds the tier, which the stream of a demand the hold raises states. A hold onto a running demand leaves that
     * demand's reason as it stands.
     * @returns The join's hold.
     */
    hold(tier: Tier, holder: TierHolder, reason: TierKeeperReason): TierHold;
    /**
     * The newest keyframe of the sensor's best running tier, as a movie of that one picture with its size and age: among the tiers whose demand serves and
     * whose buffer keeps a keyframe, the best by {@link bestStreamTier} over their encodings, read from the running tiers rather than the sensor's best
     * tier, which keeps no keyframe while a lesser tier alone runs, and that buffer's newest keyframe, released or still in the pacer.
     * The newest and not the latest released, because a snapshot is held to no viewer's place in the stream, and the newer picture is the fresher one.
     * Nothing is raised for the lookup, and no tierDemandStarted runs for it. A tier whose newest keyframe lacks any of HEVC's video, sequence and picture
     * parameter sets, in the keyframe and in its stream's description alike, answers none, as a tier that keeps no keyframe, and is passed over for the next
     * tier that serves, and so is a tier whose newest keyframe is a recording's lead-up, which no snapshot shows.
     * @returns The keyframe, or `undefined` where no tier of the sensor serves with a newest keyframe a decoder can read that is no recording's lead-up.
     */
    latestKeyframe(): CameraKeyframe | undefined;
    /**
     * Mutes or unmutes the sensor's live sound for every tier at once, through the one context the tiers share, and the sound half of each demand, a running
     * one among them, sends a view at home or from away no sound from its next release on while muted. A recording reads the tier's buffer, which the mute
     * leaves whole: it keeps its sound.
     * @param muted - Whether the camera's Microphone is muted.
     */
    muteMicrophone(muted: boolean): void;
    /**
     * Holds every running tier of the sensor through its source's reconnect, as the camera states it reconnecting: each tier's demand whose gap clock runs
     * counts the recovering gap time from the call, once, until its next picture. A demand with no picture yet keeps its first-sample bound.
     */
    sourceRecovering(): void;
    /**
     * Ends every video tier's demand at once, as the camera that holds the table is torn down, rather than as the holds its teardown released let go of each
     * in later turns: the call that tears the camera down then returns after the last stream's cleanup, and a camera built over the same services in the same
     * turn starts each tier after it.
     */
    close(): void;
    /**
     * Withdraws each demand whose start is still pending, at a reset, a destroy or as the camera goes out of service, each a withdrawal the library makes for
     * its own reasons while the plugin did nothing wrong, which is why each writes one debug event on the tier's channel, which the outcome closes, and raises no
     * problem. A start withdrawn at its own bound is the demand's, which raises its plugin-failure problem.
     * @param outcome - What the debug event says became of the demand.
     */
    withdraw(outcome: string): void;
    private joinDemand;
}
export {};
