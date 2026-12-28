import type { DebugWriter } from './diagnostics/CameraReporter.js';
import type { StreamTierMedium } from './StreamingOptions.js';
import type { Tier, TierHold, TierHolder } from './TierTable.js';
/**
 * How a standing join lost its tier, which its owner tells of: `failed`, the tier's stream failed while the join stood, a silence among the failures;
 * `failed-at-join`, the join met a failed demand no other holder keeps; `refused`, the start the join waited on was refused or withdrawn; `cut`, the start's
 * own bound withdrew it; and `thrown`, the owner's own reading of the tier threw.
 */
export type TierLoss = 'cut' | 'failed' | 'failed-at-join' | 'refused' | 'thrown';
interface AskMember {
    readonly join: () => void;
    readonly leads: boolean;
    waiting: boolean;
}
/**
 * A tier's one schedule of asks for its stream, which the tier makes for its life and every holder that waits on the tier shares: the tier keeper and each
 * stream of a view are its members, each through a standing join, from the join's start to its owner's end, in the order they entered. A loss marks its
 * member waiting and arms the schedule's one ask where none is armed, at the wait, which then doubles up to the longest: the wait doubles once a round,
 * whichever members lost. The ask's round joins every waiting member in one turn, the leading member first where it waits, the tier keeper's, and then the
 * others in the order they entered, read from a copy of the members, each checked as still waiting at its turn and joined once: the first raises the tier's
 * demand and the rest join it while its start pends, which means the plugin is asked for the tier once a round however many members wait, and the demand
 * states the reason of the first member the round joins. A member lost inside a round waits on the ask that round's losses arm, and no join inside a round
 * runs a round.
 *
 * A join made outside a round, a member's first or one after a failed demand left the tier, reads the tier's demand and the ask before it joins: on a free
 * tier under an armed ask its member is marked waiting and the round runs at once, joining it in its place by the round's order, and in every other case it
 * joins as any join does and runs no round. The wait starts over at each keyframe picture the tier's demand takes, at each recording's open and as a
 * member enters a tier that has stood with no member for the longest wait. A tier taken up again sooner keeps its wait, which is what holds the doubling
 * through a hub's own restart of a view, the end of one session and the join of the next within the second: a tier that keeps failing is asked for at each
 * new view's join and at the wait the doubling stands at. A member leaves in the turn of its owner's end: once no member waits the ask's timer is cleared,
 * and it keeps no process alive while it is armed.
 */
export declare class TierAskSchedule {
    private readonly tier;
    private readonly members;
    private wait;
    private freeSince?;
    private timer?;
    /**
     * Makes a tier's schedule, with no member and the first wait.
     * @param tier - The tier, whose demand a join outside a round reads.
     */
    constructor(tier: Pick<Tier, 'demand'>);
    /**
     * Whether an ask is armed.
     */
    get armed(): boolean;
    /**
     * Asks for the tier at once, as a recording's open does, which must not wait on a retry the hub's own wait outlasts: the wait starts over, and an armed
     * ask's round runs in this turn, its timer cleared. With no ask armed nothing else changes.
     */
    askNow(): void;
    /**
     * Sets the wait back to the first, as a keyframe picture the tier's demand takes does.
     */
    startOver(): void;
    /**
     * Adds a standing join's member, not waiting, behind those that entered before it. The first member of a tier that has stood with no member for the
     * longest wait starts the wait over, and one that enters sooner, or beside another, leaves the wait as it stands.
     * @param member - The member.
     */
    enter(member: AskMember): void;
    /**
     * Joins a member outside a round: on a free tier under an armed ask the member is marked waiting and the round runs, and otherwise the member joins.
     * @param member - The member.
     */
    join(member: AskMember): void;
    /**
     * Marks a member that lost its tier waiting, and arms the ask at the wait where none is armed, the next wait twice this one up to the longest.
     * @param member - The member.
     */
    lost(member: AskMember): void;
    /**
     * Takes a member off the schedule in the turn of its owner's end, and does nothing for one not on it: once no member waits the ask's timer is cleared, and
     * once no member is left the moment is kept for the next member's entry, the wait standing as it is.
     * @param member - The member.
     */
    leave(member: AskMember): void;
    private round;
}
/**
 * What a standing join is made from: its tier's schedule, the owner's join of the tier, and what the owner hears of the join's life.
 */
export interface TierStandingJoinOptions {
    /**
     * The schedule of the tier the join holds, the tier's own, whose member the join is from its start to its owner's end.
     */
    readonly asks: TierAskSchedule;
    /**
     * Hears a wait of the join's own that threw, on its tier's pending start or on the end of a failed demand another holder keeps, given which wait and the
     * thrown value.
     */
    readonly failed: (wait: 'end' | 'start', error: unknown) => void;
    /**
     * Joins the tier with the holder given, a holder of its own for each join, and answers the join's hold. Plugin code runs inside it for a join that raises
     * the tier's demand.
     */
    readonly join: (holder: TierHolder) => TierHold;
    /**
     * Whether the join leads its schedule's rounds, joined first where it waits, which the tier keeper's join does: the demand a round raises states its reason.
     */
    readonly leads?: boolean;
    /**
     * Hears a join stop standing, once for each join: at its loss, as it waits out a failed demand another holder keeps, and at the owner's end.
     */
    readonly leave?: () => void;
    /**
     * Hears each loss of the tier, with its kind, once the join has left and before the schedule is asked.
     */
    readonly lost?: (loss: TierLoss) => void;
    /**
     * Hears the first join after a loss that reads its tier started.
     */
    readonly returned?: () => void;
    /**
     * The owner's signal, whose abort begins the owner's end.
     */
    readonly signal?: AbortSignal;
}
/**
 * One holder's standing join of a tier: it joins the tier and keeps joining it, through the tier's {@link TierAskSchedule}, from its start to its owner's
 * end, which the owner's signal or the join's disposal begins. Each join hands the owner's join a holder of its own, whose route loses that join once and is
 * ignored once the join is lost, dropped or the owner's end has begun.
 *
 * A join whose hold reads started stands, and a pending start is waited on within the holder's signal alone, its answer read once: started stands, and
 * `cut` and `refused` each lose the join as such. A join that finds its tier's demand failed while another holder keeps it leaves, releases its hold at
 * once, waits within the holder's signal for that demand to leave the tier and joins again outside a round, telling nothing and doubling no wait. A join
 * that finds a failed demand no other holder keeps loses it as `failed-at-join`. Each wait of the join's own that throws goes to the owner's `failed` and
 * nothing more.
 *
 * A loss drops its holder, leaves, leaves no join standing, releases the lost hold in a microtask, since a failed tier's route runs inside the stream's own
 * failure, tells the owner, and then asks the schedule, which marks the join waiting. A loss told inside the join, a stream the plugin fails inside the
 * start the join raised or a {@link TierStandingJoin.lose} made there, is handled once the join returns, its hold released then: a join returns its hold
 * whatever its plugin code did. The first join after a loss that reads its tier started tells the owner of the return.
 *
 * From the turn the owner's end begins the join makes no join and no ask, leaves its schedule and ends its holder's waits. The disposal also drops the
 * standing holder, leaves, releases the standing hold at once and removes the listener on the owner's signal, and a second disposal does nothing.
 */
export declare class TierStandingJoin implements Disposable {
    private readonly options;
    private readonly member;
    private holder?;
    private standing?;
    private returnOwed;
    private ended;
    private disposed;
    private listener?;
    /**
     * Makes a standing join, which joins nothing until its start.
     * @param options - The join's options.
     */
    constructor(options: TierStandingJoinOptions);
    /**
     * Whether the join waits on its tier's armed ask.
     */
    get asking(): boolean;
    /**
     * The hold that stands, none from a loss to the next join, through the wait on a failed demand another holder keeps and from the owner's end.
     */
    get hold(): TierHold | undefined;
    /**
     * Loses the join that stands as `thrown`, the owner's own reading of the tier having thrown, and does nothing where none stands but inside a join, where
     * the loss is handled once the join returns.
     */
    lose(): void;
    /**
     * Enters the tier's schedule and makes the first join, a join outside a round. A join whose owner's end began before its start joins nothing.
     */
    start(): void;
    /**
     * Ends the join for its owner: the join leaves its schedule, its holder dropped and left, its standing hold released at once and the listener on the
     * owner's signal removed. A second call does nothing.
     */
    [Symbol.dispose](): void;
    private end;
    private join;
    private tierFailed;
    private awaitStart;
    private awaitEnd;
    private stand;
    private lost;
    private drop;
    private tell;
    private leave;
}
/**
 * One stream of a view as the debug events of its standing join name it: the view's session, by its identifier and by the words a sentence of it opens
 * with, the medium the stream sends and the video tier it takes that medium from.
 */
export interface ViewStream {
    readonly medium: StreamTierMedium;
    readonly session: string;
    readonly sessionIdentifier: string;
    readonly tierId: number;
}
/**
 * What a view's standing join tells its view of the stream's life, written as debug events through the writer of the view's own debug name: `stream-lost`
 * at each loss, naming its kind, and `stream-returned` at the first join after it that reads its tier started. A view from away and a view at home each
 * write them through this one writer, on their own debug names.
 * @param debug - The writer of the view's debug name.
 * @param stream - The view's stream.
 * @returns The standing join's `lost` and `returned`.
 */
export declare function viewStreamEvents(debug: DebugWriter, stream: ViewStream): Required<Pick<TierStandingJoinOptions, 'lost' | 'returned'>>;
export {};
