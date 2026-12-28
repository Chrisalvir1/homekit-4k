import type { CameraReporter } from '../diagnostics/CameraReporter.js';
import type { TierTable } from '../TierTable.js';
import type { WebRTCAnswer, WebRTCOffer, WebRTCOfferRequest, WebRTCReceiveKeysUpdate, WebRTCReoffer, WebRTCReofferAnswer, WebRTCStreamEngine, WebRTCStreamingOptions } from '../WebRTCStreamManagement.js';
import type { ViewerVoiceSetting } from './voice/ViewerVoice.js';
/**
 * What the camera controller hands the engine: its reach into each sensor's tier table, its way to end a session of a sensor's WebRTC service, and the
 * camera's voice setting.
 */
export interface WebRTCEngineOptions {
    /**
     * Ends a session of a sensor's WebRTC service through that service's management, which aborts the session's signal and calls the engine's
     * {@link WebRTCEngine.endSession} back.
     */
    endSession: (sensorUUID: string, sessionIdentifier: string) => Promise<void>;
    /**
     * Whether the camera's Speaker is muted, which the engine hands each session's reader of its viewers' voices, a sealed session's and a plain session's
     * alike, read as it stands at each voice packet. A muted Speaker has every viewer's packet dropped before it is read, and a sink a viewer started stays
     * started, written nothing until the Speaker is unmuted.
     */
    speakerMuted: () => boolean;
    /**
     * The tier table of a video sensor, by its lowercase UUID, or `undefined` for a sensor without one.
     */
    tierTable: (sensorUUID: string) => TierTable | undefined;
    /**
     * Which of a HomeKit viewer's voice streams each sealed session plays, as the camera's WebRTC streaming gives it, which the engine's constructor checks.
     * A plain session plays its viewer's one stream whatever the setting.
     */
    voice?: WebRTCStreamingOptions['voice'];
}
/**
 * The library's WebRTC engine, built on werift: one for a camera, serving the WebRTC service of every video sensor the camera has, its sessions keyed by
 * session identifier. A session's offer names a video section for each tier the sensor advertises and then its audio. A session is sealed or plain, read
 * once from the HAP connection that asked for it as the session is made: a session asked for on a connection that has completed Pair Verify is sealed, its
 * offer carrying a fresh SFrame key, and one asked for on a connection that has not, which only an accessory published in insecure mode lets through, is
 * plain, its offer carrying no key and writing its Opus line as `opus/48000/2`.
 *
 * The receive keys a hub writes for a sealed session are held in the session's one store, by key ID, and zeroed at their removal, their replacement, past
 * the store's bound and at the session's teardown. For a sensor whose delegate takes talkback, a sealed session's reader opens each viewer's voice under
 * those keys and writes it to a talkback sink of that viewer's own while the camera's Speaker is unmuted. A plain session holds no store, and each key handed
 * to it is zeroed at once. For a sensor whose delegate takes talkback, a plain session offers its audio section two-way, and its reader writes its viewer's
 * voice, from the first packet that says voice to the session's end, to one talkback sink for the view while the camera's Speaker is unmuted. Once its
 * connection connects, a sealed session joins every video tier it offered for its picture and the sensor's sound tier for its sound, which the tier table
 * holds back while the camera's Microphone is muted, and a plain session joins only those whose section its viewer's answer takes. Each stream holds its
 * tier through a standing join of its own: a tier lost to a refused or cut start, a failed stream or a silence leaves the view open, the join asks for the
 * tier again on the tier's one schedule of asks, and the tier's next stream comes back on the same stream. A sealed session seals each frame whole and a
 * plain one cuts each into RTP packets of RFC 7798 and RFC 7587, and each sends through its stream's own sender, while each picture stream's keyframe
 * requests go to its standing join's hold as it stands, whose demand answers that stream alone.
 *
 * Every session holds its resources on its one stack, released in the reverse of the order acquired at its teardown, which is {@link endSession} and
 * nothing beside it. Every method reads whether its session's end has begun after each of its awaits and registers nothing once it has, and every wait
 * on werift is raced against its budget and the session's signal with a handler kept on werift's promise.
 */
export declare class WebRTCEngine implements WebRTCStreamEngine {
    /**
     * Which of a HomeKit viewer's voice streams each sealed session plays, as the constructor checked it.
     */
    readonly voice: ViewerVoiceSetting;
    private readonly endWebRTCSession;
    private readonly speakerMuted;
    private readonly tierTable;
    private readonly sessions;
    /**
     * Takes the camera controller's reach into each sensor's tier table, its way to end a session, its reader of the Speaker's mute and the camera's voice
     * setting, which it checks.
     * @param options - The engine's options.
     * @throws TypeError for a voice setting that is neither value.
     */
    constructor(options: WebRTCEngineOptions);
    /**
     * Starts werift's load ahead of a first offer, as the camera controller builds each sensor's WebRTC service. The load is the process's one, which every
     * offer then awaits, and its promise keeps its handler. A failed load leaves no rejection unhandled here.
     */
    preload(): void;
    /**
     * Creates the offer of a session the controller solicited, registering the session before its first wait, which is how a teardown during the offer finds it. The
     * offer settles within its budget and the request's signal, and a failed or cut offer rejects and leaves its session to {@link endSession}, which the
     * signaling class calls at every exit.
     * @param request - The session's offer request.
     * @returns The offer, every candidate in its text, and a sealed session's SFrame key, which the solicit's options never decide. A plain session's offer
     * carries no key.
     */
    createOffer(request: WebRTCOfferRequest): Promise<WebRTCOffer>;
    /**
     * Accepts the controller's answer. Every candidate on an mDNS host is left out of the answer's text and its additional candidates before werift sees
     * either, the answer is applied and each candidate added within the call budget and the session's signal, and the session's connection is watched from
     * before the apply, which means a DTLS record that arrives early is kept, and a connection that fails, closes or never connects ends the session.
     * @param sessionIdentifier - The session's identifier.
     * @param answer - The controller's answer.
     */
    acceptAnswer(sessionIdentifier: string, answer: WebRTCAnswer): Promise<void>;
    /**
     * Answers the controller's renegotiation of an active session, all or nothing. Every candidate on an mDNS host is left out of the offer before werift
     * sees it, the offer is applied, and an answer made and applied within the call budget and the session's signal. A Reoffer that rejects leaves the
     * session as it was, its form and a sealed session's key untouched: werift's own recovery leaves an offer it refuses stable, and a failure after the
     * offer applied, or a cut before the answer's apply begins, rolls the offer back. A cut by the session's end rolls nothing back, since the teardown
     * closes the connection.
     * @param sessionIdentifier - The session's identifier.
     * @param offer - The controller's offer.
     * @returns The answer's text, every candidate in it, and no key, since a Reoffer changes neither the session's form nor a sealed session's key.
     */
    reoffer(sessionIdentifier: string, offer: WebRTCReoffer): Promise<WebRTCReofferAnswer>;
    /**
     * Applies the controller's receive keys to the session's store in the call's own turn, its removals and then its additions, and resolves. The engine owns
     * each key from this call on and is its one holder: the store holds the very buffer it is handed by its key ID and zeroes it at its removal, at its
     * replacement, past the store's bound and at the session's teardown, and the session's reader zeroes what it derived from each key the store zeroed. A
     * removal that leaves a key ID unheld after the call, or a key's drop past the store's bound, ends its viewer's talkback inside the call, releasing what
     * its talker registered, while a key replaced under its ID, one removed and written again in the same call among them, leaves its viewer's talker as it
     * is, and a key written again in a later call starts a new talker. For a session the engine does not hold, one whose end has begun, one whose offer
     * has not built its store, and a plain session, which never holds one, each key handed is zeroed at once and nothing is held. The debug event counts
     * keys and never states a key's bytes, and goes through the reporter of the session the call finds, or the caller's where it finds none.
     * @param sessionIdentifier - The session's identifier.
     * @param update - The keys to add and the key IDs to remove.
     * @param reporter - The caller's reporter, for a call that finds no session.
     */
    updateReceiveKeys(sessionIdentifier: string, update: WebRTCReceiveKeysUpdate, reporter: CameraReporter): Promise<void>;
    /**
     * Tears a session down: the first call for an identifier takes the session out of the engine and disposes its stack, in any state, while another call
     * on the session is in flight too, and settles within the call budget. A later call, and one for an identifier the engine never held, finds no session
     * and resolves, its debug event going through the caller's reporter.
     * @param sessionIdentifier - The session's identifier.
     * @param reporter - The caller's reporter, for a call that finds no session.
     */
    endSession(sessionIdentifier: string, reporter: CameraReporter): Promise<void>;
    private prepareSealing;
    private hearViewer;
    private hearPlainViewer;
    private talkbackOf;
    private makeKey;
    private watch;
    private watchTransport;
    private keepEarlyRecords;
    private join;
    private rollBack;
    private endForViewerClose;
    private routeEnd;
}
