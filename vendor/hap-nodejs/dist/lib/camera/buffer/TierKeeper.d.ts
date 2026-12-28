import type { CameraReporter } from '../diagnostics/CameraReporter.js';
import type { TierDemandReason } from '../StreamingOptions.js';
import type { TierTable } from '../TierTable.js';
/**
 * Why the library holds a tier, in the words a tier's stream states its demand's reason in: `'recording'`, each recorded tier, a buffered tier held while
 * the user's switch allows recording and a tier on demand while a recording is open or motion is detected, or `'keepRunning'`, a tier marked
 * `keepRunning` while the user's switch allows streaming, each while the camera is in service, its accessory published and its source not stated away.
 */
export type TierKeeperReason = Exclude<TierDemandReason, 'view'>;
/**
 * What a keeper holds and how it reaches it: the callback that tells an open recording of a gap, the prebuffer the tier's buffer spans while the keeper
 * holds it for its recording, the camera's reporter, the tier by its sensor and identifier, and the lookup the sensor's tier table, which holds the tier's
 * buffer, is reached through, since the tables are built after the keeper.
 */
export interface TierKeeperOptions {
    /**
     * Tells an open recording that the long-gap time passed since the last picture the keeper read from the tier's buffer, whatever the tier's demand did
     * meanwhile, absent on a tier no recording reads.
     */
    readonly gap?: () => void;
    /**
     * How far back the tier's buffer reaches while the keeper holds the tier for its recording, in milliseconds, the tier's own. A prebuffer of 0, a tier on
     * demand's, is also what has the keeper's join state `'recording'` for the demand it raises while the recording reason stands.
     */
    readonly prebuffer: number;
    /**
     * The camera's reporter, through which the keeper raises the problems of the held tier, its own and its buffer's, on the camera's channel.
     */
    readonly reporter: CameraReporter;
    /**
     * The video sensor whose tier the keeper holds, in lowercase.
     */
    readonly sensorUUID: string;
    /**
     * The video tier the keeper holds.
     */
    readonly tierId: number;
    /**
     * Finds a sensor's tier table.
     */
    readonly tierTable: (sensorUUID: string) => TierTable | undefined;
}
/**
 * The library's own hold of one video tier, the one keeper of its tier, kept for as long as any of its reasons stands: raised for its first reason, it
 * joins the tier through the table with no consumer, with a holder that carries no connection, which raises the tier's demand and calls
 * `tierDemandStarted` when the tier has none, stating the reason that demand's stream reads from the reasons standing at that join, `'recording'` while the
 * recording reason stands on a keeper of no prebuffer and `'keepRunning'` otherwise, and reads its clocks from a place of its own in the tier's buffer,
 * which holds no keyframe; released from its last, it leaves the demand, which ends with its last join as any demand does, and every clock it runs
 * stops. The tier's buffer spans the prebuffer while the recording reason stands and nothing otherwise, the head moving at once as the span falls,
 * whatever other reason holds the tier. A closed keeper takes no reason, and once the reasons that stood are released it holds nothing, whatever is
 * raised after.
 *
 * The keeper holds its tier through a {@link TierStandingJoin} that leads its tier's ask schedule. A start still pending is waited on by that join, with no
 * bound of the keeper's own: the start's own bound, `DELEGATE_CALL_TIMEOUT` counted once from its call whoever joined it, withdraws a start that never
 * settles, the hold among the joins it refuses, and a join onto a demand whose start is pending already is refused at that bound and not at one counted
 * from the join. An answer read after a release does nothing: a release while the start is pending is no failure, and neither is the withdrawal of the
 * hold's own demand that a reset or a removal makes through the table.
 *
 * The keeper's clocks read pictures alone, a sound moving none of them on, and none runs while the hold's demand has handed it no picture: the demand
 * holds its own stream to its first-sample bound and its gaps, whoever holds it, and ends a stream that misses them, the keeper ending none. Once the
 * hold runs, its stall counts from its demand's last picture, and a stall opens an outage. The long-gap time from the last picture the keeper read tells
 * an open recording of the gap, whatever the demand does meanwhile, and the keeper reads each picture ahead of its demand, which is why at the deadline
 * they share it tells of the gap before the demand ends. A source stated reconnecting stops a running hold's stall clock and moves the gap to the
 * recovering gap time, once, until the next picture sets each clock back: a reconnect within that time raises no problem. A failure, the stream's own, a
 * silence its demand ends it for, the reader's refusal, a start refused or cut at its bound, or a throw from its place's own call, opens an outage, loses
 * the join and asks again, the failed join released in a later turn than the failure's route. Neither empties the tier's buffer, which viewers read too:
 * the buffer empties as its demand leaves the tier. Its place raises one `buffer-trimmed` for each episode of trims of the tier's buffer, and a tier no
 * keeper holds raises none.
 *
 * An outage ends at the tier's next picture and raises at most one `tier-stalled` and one `tier-failed`, and one `tier-resumed` as it ends: a camera
 * that stays down is told of once however many asks it takes, as its demands tell its silence once. Each ask is a fresh join in a round of the tier's
 * one ask, which every holder that lost the tier waits on: its wait doubles from a second to its longest once a round, whoever lost, and stays there, and
 * the keeper joins first in each round it waits in, which means the demand a round raises states the keeper's reason. The wait starts over at each
 * keyframe picture the tier's demand takes and at each {@link TierKeeper.raiseNow}, the entry a recording's open makes, which runs at once a round the
 * keeper waits on. An ask that finds the tier's demand failed while other holders keep it releases its join, waits for that demand to leave the tier, its
 * registrations released first and not awaited, and joins again, with no problem and no wait doubled. A release ends an outage with no problem, cancels
 * every timer of the keeper's own and leaves the tier's schedule, arming no ask, a wait for a failed demand's end among them.
 */
export declare class TierKeeper implements Disposable {
    private readonly options;
    private readonly reasons;
    private closed;
    private target?;
    private place?;
    private gapTimer?;
    private gapMoved;
    private outage?;
    /**
     * Makes a keeper, which holds nothing until it is raised.
     * @param options - The keeper's options.
     */
    constructor(options: TierKeeperOptions);
    /**
     * Adds a reason to hold the tier and raises the hold, which a raise while it is raised leaves as it stands but for the span. A raise whose lookup finds
     * no such tier holds nothing and leaves the keeper unraised, and a closed keeper takes no reason.
     * @param reason - The reason added.
     */
    raise(reason: TierKeeperReason): void;
    /**
     * Adds a reason to hold the tier as {@link raise} does, and asks for the tier now where the keeper waits to ask again: a recording's open, which must
     * not wait on a retry the hub's own wait outlasts. A closed keeper does nothing. In every state the tier's wait starts over at the first, which gives every
     * open the same retries. Where the keeper is raised and waits on its tier's armed ask, the ask's round runs at once, the keeper joining first, and in every
     * other state the call is {@link raise}: a keeper not raised joins, and a hold that stands, its start pending, its stream running or its wait on a failed
     * demand other holders keep, is left as it stands.
     * @param reason - The reason added.
     */
    raiseNow(reason: TierKeeperReason): void;
    /**
     * Removes a reason to hold the tier, and releases the hold once no reason stands, doing nothing while it is not raised: every clock stops and the keeper
     * leaves its tier's ask, an open outage ends with no problem, the span of the tier's buffer falls to nothing at once, and the hold's join leaves the tier's
     * demand, whose end empties the buffer. While another reason stands the hold stays, the span falling to nothing at once with the recording reason.
     * @param reason - The reason removed.
     */
    release(reason: TierKeeperReason): void;
    /**
     * Closes the keeper, and no later raise adds a reason, while the reasons that stand keep the hold until each is released.
     */
    close(): void;
    /**
     * Holds a running tier through its source's reconnect: on a hold whose demand runs, the hold's stall clock stops and the keeper's long-gap clock moves to
     * the recovering gap time from the call, once. A hold not yet running, no hold, or a long-gap clock already moved does nothing. A repeat cannot stretch
     * the wait. The next picture the keeper reads arms the stall clock afresh and sets the long-gap clock back to the long-gap time from that picture, and at
     * the moved clock's end an open recording is told of the gap, the tier's demand, its own clock moved by the same statement, ending in that same moment.
     * A loss during the wait is told and asked for again as any loss is, and the moved clock runs on: an open recording is told of the gap at its end unless
     * a picture comes first.
     */
    sourceRecovering(): void;
    /**
     * Closes the keeper, removes every reason and releases the hold. Safe to call more than once.
     */
    [Symbol.dispose](): void;
    private get span();
    private get demandReason();
    private find;
    private releaseHold;
    private get tierName();
    private join;
    private leave;
    private taken;
    private stalled;
    private lapsed;
    private lost;
    private failure;
    private problem;
    private waitFailed;
}
