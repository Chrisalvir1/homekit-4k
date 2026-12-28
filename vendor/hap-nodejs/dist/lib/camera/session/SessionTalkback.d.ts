import type { Buffer } from 'node:buffer';
import type { CameraReporter } from '../diagnostics/CameraReporter.js';
import type { TalkbackSink, Talker } from '../StreamingOptions.js';
/**
 * What a session's talkback is made from: the start that asks the plugin for a sink, the sensor its talker carries, the session's exit, its stack, the
 * camera's reporter and the words its problems name it by.
 */
export interface SessionTalkbackOptions {
    /**
     * Registers a callback on the session's stack, run at the session's teardown.
     */
    readonly defer: (release: () => void) => void;
    /**
     * Whether the session's exit has begun.
     */
    readonly ended: () => boolean;
    /**
     * The camera's reporter, through which a failure of the sink, of its start or of what the plugin registered on the talker is the plugin's.
     */
    readonly reporter: CameraReporter;
    /**
     * The UUID of the sensor whose stream the talker talks on, in lowercase, which its talker carries.
     */
    readonly sensorUUID: string;
    /**
     * The words a problem's sentence names the session by, such as `multi-tier session` and its identifier.
     */
    readonly session: string;
    /**
     * The identifier of the session the talkback belongs to, which each of its failures carries.
     */
    readonly sessionIdentifier: string;
    /**
     * The delegate's `talkbackStarted`, which takes the talker, answering `undefined` for a delegate without it.
     */
    readonly start: (talker: Talker) => TalkbackSink | undefined;
}
/**
 * One talker's talkback, a session's at home and a viewer's from away: the plugin's sink, started at the talkback's first packet with the talker the
 * plugin registers on what it makes for it, and every write to the sink guarded. A sink's failure is the sink's and the session goes on. Every path
 * that hands a talker's talkback to a plugin writes through one.
 *
 * The talker is a frozen object of its own, carrying the sensor's UUID and `use` and `defer`, which forward to the talkback's scope and reach nothing else
 * of the talkback. The scope is released once, at the talkback's end, by whichever comes first of the session's end and the talkback's own, and at a
 * decline: what the plugin registered is released at every end. The sink is unset until the first write, then the delegate's sink, kept for writing
 * alone, and closed once the delegate declined talkback or the talkback ended, after which every write is dropped. The writes that throw or reject are
 * counted: the first is a plugin-failure problem as it happens and the rest one problem, raised as the session's end or the talkback's own comes,
 * whichever first. A flood raises no problem per packet. A rejection that settles after that closing problem joins none, and one that is the
 * talkback's first failure is reported then.
 */
export declare class SessionTalkback {
    private readonly defer;
    private readonly ended;
    private readonly reporter;
    private readonly sensorUUID;
    private readonly session;
    private readonly start;
    private readonly fields;
    private readonly scope;
    private sink?;
    private failedWrites;
    private readonly writeFailed;
    /**
     * Makes a session's talkback, holding no sink until its first write.
     * @param options - The talkback's options.
     */
    constructor(options: SessionTalkbackOptions);
    /**
     * Whether the delegate declined talkback or the talkback ended: a caller drops a talkback packet before any work on it.
     */
    get closed(): boolean;
    /**
     * Hands one talkback packet to the sink, starting the sink at the first, and writes nothing once the talkback is closed. The sink's write is plugin code
     * running inside a listener, where a throw or a rejection no handler takes would end the process, which is why it is guarded, and the rejection of a promise it
     * returns is guarded as a throw is.
     * @param packet - The packet, in a buffer the sink may keep.
     * @returns Whether the packet was handed to the sink's `write`, a write that throws or rejects among them: false once the talkback is closed and for the
     * write whose start the delegate declined.
     */
    write(packet: Buffer): boolean;
    /**
     * Ends the talkback: the talkback is closed, which means a later write starts nothing, and what the plugin registered on the talker is released, a throw or a
     * rejection of a cleanup reported under the talker's sentence as a plugin-failure problem. A second call does nothing, and the session's teardown runs
     * this same end. The talker's registrations are released once, by whichever comes first.
     */
    end(): void;
    /**
     * Reports, as the session's end or the talkback's own comes, whichever first, the one plugin-failure problem for the failed writes past the talkback's
     * first, which was reported as it happened.
     */
    logFailedWrites(): void;
    private startSink;
    private pluginFailed;
}
