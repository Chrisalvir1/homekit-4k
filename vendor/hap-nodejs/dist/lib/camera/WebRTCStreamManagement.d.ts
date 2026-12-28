import type { CameraLiveView, ControllerServiceMap, StateChangeDelegate } from '../controller/index.js';
import type { CameraWebRTCStreamManagement } from '../definitions/index.js';
import type { HAPConnection } from '../util/eventedhttp.js';
import type { SupportedAudioStreamTiersPayload, SupportedVideoStreamTiersPayload } from './capabilities/streamTiers.js';
import type { WebRTCProvideAnswerRequest, WebRTCReofferRequest, WebRTCReofferResponse, WebRTCSolicitOfferRequest, WebRTCSolicitOfferResponse, WebRTCUpdateSessionRequest } from './capabilities/webrtc.js';
import type { CameraReporter } from './diagnostics/CameraReporter.js';
import type { StreamGate, StreamingEnabledChange } from './OperatingModePolicy.js';
import { WebRTCSolicitOfferStatus, WebRTCStreamingStatus } from './capabilities/webrtc.js';
export declare const WEBRTC_MINIMUM_SESSIONS = 6;
/**
 * The request {@link WebRTCStreamEngine.createOffer} receives: the controller's offer options, the identifier the library minted for the session, the
 * video sensor the session streams from, the HAP connection that opened the session, a signal that aborts when the session ends, and the camera's
 * reporter.
 */
export interface WebRTCOfferRequest extends WebRTCSolicitOfferRequest {
    /**
     * The UUID identifying the session, which every later call for the session names.
     */
    sessionIdentifier: string;
    /**
     * The lowercase UUID of the video sensor the session streams from. One engine can serve the service of every sensor a camera has, and without it the
     * engine could stream a session another sensor's video.
     */
    sensorUUID: string;
    /**
     * The HAP connection that opened the session, whose authentication the library's engine reads once, as it makes the session: a session asked for on a
     * connection that has completed Pair Verify is sealed, and one asked for on a connection that has not, which only an accessory published in insecure
     * mode lets through, is sent plain, with no SFrame key.
     */
    connection: HAPConnection;
    /**
     * Aborts when the session ends, whichever path ends it, which lets the engine abandon the offer and the media it prepared.
     */
    signal: AbortSignal;
    /**
     * The reporter of the camera whose management solicited the session, which the engine's session keeps for every report of that session: each names
     * the configuration that made it.
     */
    reporter: CameraReporter;
}
/**
 * The offer {@link WebRTCStreamEngine.createOffer} answers with: the SDP offer, the ICE candidates it does not carry, and the SFrame key of the session's
 * media, which the library's engine returns with the offer of every session a connection that has completed Pair Verify asks for and leaves out of a
 * plain session's.
 */
export type WebRTCOffer = Omit<Extract<WebRTCSolicitOfferResponse, {
    status: typeof WebRTCSolicitOfferStatus.SUCCESS;
}>, 'sessionIdentifier' | 'status'>;
/**
 * The controller's answer {@link WebRTCStreamEngine.acceptAnswer} receives: the SDP answer and the ICE candidates it does not carry.
 */
export type WebRTCAnswer = Omit<WebRTCProvideAnswerRequest, 'sessionIdentifier'>;
/**
 * The controller's renegotiation {@link WebRTCStreamEngine.reoffer} receives: its SDP offer and its offer options.
 */
export type WebRTCReoffer = Omit<WebRTCReofferRequest, 'sessionIdentifier'>;
/**
 * The answer {@link WebRTCStreamEngine.reoffer} answers with: the SDP answer, and the SFrame key of the session's media when it changes.
 */
export type WebRTCReofferAnswer = Omit<Extract<WebRTCReofferResponse, {
    status: typeof WebRTCStreamingStatus.SUCCESS;
}>, 'sessionIdentifier' | 'status'>;
/**
 * The receive keys {@link WebRTCStreamEngine.updateReceiveKeys} receives: the SFrame keys to add and the key IDs of those to remove.
 */
export type WebRTCReceiveKeysUpdate = Omit<WebRTCUpdateSessionRequest, 'sessionIdentifier'>;
/**
 * The library's WebRTC engine, as a {@link WebRTCStreamManagement} calls it. The library owns the signaling, the sessions and their identifiers; the engine
 * owns the media, from ICE and DTLS-SRTP to SFrame. Each method mirrors a step of the WebRTC call sequence and answers through its promise, and a
 * rejection answers the controller with an error status.
 *
 * A session is registered before {@link createOffer} is called, which means an exit can reach the engine while its offer is still pending. Every session ends
 * exactly once, whatever ends it: the controller's End, the close of the connection a session bound to it opened, the close of the connection that asked
 * for a session before its offer settled, Streaming Enabled turning off, the offer expiring unanswered, a call cut at its bound, a failed
 * {@link createOffer} or {@link acceptAnswer}, an offer the Solicit Offer response cannot carry, the engine's own
 * {@link WebRTCStreamManagement.endSession}, or the owner's {@link WebRTCStreamManagement.handleFactoryReset}, {@link WebRTCStreamManagement.endAllSessions}
 * or {@link WebRTCStreamManagement.destroy}. At that exit the offer request's signal aborts first, cancelling any call still in flight, and
 * {@link endSession} follows as the session's teardown.
 *
 * The engine owns each receive key from the {@link updateReceiveKeys} call that hands it over, and the library keeps none: the engine zeroes a key at its
 * removal, at its replacement, once the keys it holds for the session pass their bound, and at the session's teardown, and zeroes at once a key it does
 * not take. A key the engine returns stays the engine's, and the library never alters it.
 */
export interface WebRTCStreamEngine {
    /**
     * Creates the offer of a session the controller solicited.
     * @param request - The session's offer request.
     * @returns The offer.
     */
    createOffer(request: WebRTCOfferRequest): Promise<WebRTCOffer>;
    /**
     * Accepts the controller's answer and establishes the session's media; the session counts as active once this resolves.
     * @param sessionIdentifier - The session's identifier.
     * @param answer - The controller's answer.
     */
    acceptAnswer(sessionIdentifier: string, answer: WebRTCAnswer): Promise<void>;
    /**
     * Renegotiates an active session.
     * @param sessionIdentifier - The session's identifier.
     * @param offer - The controller's offer.
     * @returns The answer.
     */
    reoffer(sessionIdentifier: string, offer: WebRTCReoffer): Promise<WebRTCReofferAnswer>;
    /**
     * Adds and removes the SFrame keys the session's received media is protected with.
     * @param sessionIdentifier - The session's identifier.
     * @param update - The keys to add and the key IDs to remove.
     * @param reporter - The reporter of the camera whose management calls, which the engine reports through where it holds no session of that identifier.
     */
    updateReceiveKeys(sessionIdentifier: string, update: WebRTCReceiveKeysUpdate, reporter: CameraReporter): Promise<void>;
    /**
     * Tears down a session that has ended; called once per session, after its signal has aborted.
     * @param sessionIdentifier - The session's identifier.
     * @param reporter - The reporter of the camera whose management calls, which the engine reports through where it holds no session of that identifier.
     */
    endSession(sessionIdentifier: string, reporter: CameraReporter): Promise<void>;
}
/**
 * The settings of a camera's WebRTC streaming, as the camera controller's capabilities block carries them. Every camera with the block answers views
 * from away, the library's own engine answering the Camera WebRTC Stream Management service of every video sensor the camera has, and these settings
 * alone are the plugin's to give.
 *
 * @group Camera
 */
export interface WebRTCStreamingOptions {
    /**
     * The most sessions each video sensor's Camera WebRTC Stream Management service holds at once, offered or active: an integer from 1 to 255, and 6 by
     * default, the specification's floor. A value below the floor is taken as given, with a debug event under `HAP-NodeJS:Camera:Controller`, and refused
     * under the camera capabilities block's `strict`.
     */
    maxSessions?: number;
    /**
     * Which of a HomeKit viewer's two voice streams a view from away writes to that viewer's talkback sink: `'automatic'`, the default, plays the better
     * stream, which carries a wider band, while it keeps pace with the dependable one and, once it has fallen behind, again after it has kept pace for a
     * second, each change falling between packets so nothing is played twice, and `'dependable'` plays the dependable stream alone. A browser's view, sent
     * without SFrame, carries one voice stream, which every setting writes.
     */
    voice?: 'automatic' | 'dependable';
}
/**
 * The options of a {@link WebRTCStreamManagement}, one per video sensor.
 */
export interface WebRTCStreamManagementOptions {
    /**
     * The engine that answers the service's sessions.
     */
    engine: WebRTCStreamEngine;
    /**
     * The camera's reporter, through which a failed engine call is the library's failure, and which each offer request and each call naming a session hands
     * the engine.
     */
    reporter: CameraReporter;
    /**
     * The video stream tiers WebRTC Supported Video Stream Tiers advertises.
     */
    videoStreamTiers: SupportedVideoStreamTiersPayload;
    /**
     * The audio stream tiers WebRTC Supported Audio Stream Tiers advertises, which hold exactly one tier.
     */
    audioStreamTiers: SupportedAudioStreamTiersPayload;
    /**
     * The UUID of the video sensor the service streams, which Sensor UUID carries and the service's subtype is derived from.
     */
    sensorUUID: string;
    /**
     * The most sessions the service holds at once, offered or active, as {@link webRTCMaxSessions} validated it.
     */
    maxSessions: number;
    /**
     * Called once for each connected session as its exit takes it off Number of Active Sessions, in the exit's own turn.
     */
    onLiveViewEnded?: (view: CameraLiveView) => void;
    /**
     * Called once for each session whose answer is accepted, as it joins Number of Active Sessions, whether or not its media connects after.
     */
    onLiveViewStarted?: (view: CameraLiveView) => void;
    /**
     * Called once for each change of the service's Streaming Enabled, before the state-change delegate.
     */
    onStreamingEnabledChange?: (change: StreamingEnabledChange) => void;
}
/**
 * The persisted state of a video sensor's Camera WebRTC Stream Management service.
 */
export interface WebRTCStreamManagementState {
    /**
     * The value of Streaming Enabled.
     */
    streamingEnabled: boolean;
}
/**
 * The bound a WebRTC stream management holds its sessions to, defaulted and validated once, by the camera controller as it is constructed, which hands
 * each management the value. It refuses only a bound Number of Active Sessions cannot carry. A bound below the specification's floor is taken here and
 * the controller writes it as a debug event, or refuses it under `strict`.
 * @param maxSessions - The bound, or `undefined` for the default.
 * @returns The bound, 6 by default.
 * @throws TypeError for a bound that is not an integer from 1 to 255.
 */
export declare function webRTCMaxSessions(maxSessions?: number): number;
/**
 * Serves one Camera WebRTC Stream Management service: it runs the WebRTC call sequence against a {@link WebRTCStreamEngine}, binds each session as the
 * connection that asks for it reads as the session is made, answers every protocol outcome in the write response's status but one, a Solicit Offer while
 * the camera is out of service, which fails the write with the communication failure, and persists its Streaming Enabled.
 *
 * A session asked for on a connection that has completed Pair Verify is bound to that connection: a command naming it from any other connection is
 * answered Unknown Session Identifier, and that connection's close ends it. A session asked for on a connection that has not, which only an accessory
 * published in insecure mode lets through, is bound to its identifier: a command naming it is taken on any alive connection, paired or not, the HAP
 * server's own gate having authorized the write, and no connection's close ends it once its Solicit Offer response has gone out. The response is the one
 * carrier of a session's identifier, which is why a session whose asker is not alive as its offer settles ends there, whichever its binding.
 *
 * Every control point is transient by its definition: its write response and a plain read on the writer's connection carry that writer's last answer
 * alone, until that connection closes, a session bound to it ends, the service is destroyed or reset, Streaming Enabled turns off or the owner ends every
 * session, and every other plain read answers an empty TLV. The service runs its writes one at a time. A capacity check, the change to the session table
 * and the response are atomic across the engine's awaits. A response the codec cannot carry for a value the engine returned takes the answer of a failed
 * engine call: Solicit Offer ends the session and answers Error, and Reoffer answers Error and keeps the session. A malformed write, or one a plugin makes
 * without a connection, fails with {@link HAPStatus.INVALID_VALUE_IN_REQUEST}, and a Solicit Offer while the camera is out of service with
 * {@link HAPStatus.SERVICE_COMMUNICATION_FAILURE}.
 */
export declare class WebRTCStreamManagement {
    /**
     * The service's key, in the camera's service map and in the policy alike.
     * @private
     */
    readonly serviceKey: string;
    private readonly engine;
    private readonly reporter;
    private readonly debug;
    private readonly streamGate;
    private readonly maxSessions;
    private readonly sensorUUID;
    private readonly service;
    private readonly streamingEnabled;
    private readonly listeners;
    private readonly queue;
    private readonly sessions;
    private readonly context;
    private readonly onLiveViewStarted?;
    private activeSessions;
    /**
     * Validates the options, then adopts the saved service or builds one, and sets its static characteristics. It throws a `TypeError` for a sensor UUID
     * that is not a UUID, audio stream tiers that do not hold exactly one tier, and stream tiers their characteristics cannot encode, and takes the
     * `maxSessions` it is handed, which the camera controller validated.
     * @param options - The service's options.
     * @param streamGate - Reads the service's gate as the camera's state sets it, beside the service's own Streaming Enabled: a Solicit Offer is answered
     * Privacy Mode Active while it reads switched off and fails with the communication failure while it reads out of service.
     * @param service - A saved service to adopt, which keeps its Streaming Enabled.
     */
    constructor(options: WebRTCStreamManagementOptions, streamGate: () => StreamGate, service?: CameraWebRTCStreamManagement);
    /**
     * The key a video sensor's service carries in the camera's service map and in the policy.
     * @param sensorUUID - The video sensor's UUID.
     * @returns The capability prefix, `webRTCStream:` and the UUID in lowercase.
     * @private
     */
    static serviceKey(sensorUUID: string): string;
    /**
     * Reconciles every video sensor's service in a restored service map, in the order given: a sensor's saved service under its key is adopted, and a sensor
     * without one gets a new service, inserted. The key of a sensor missing from the camera's inventory is left to the capability key sweep.
     * @param serviceMap - The camera's service map, changed in place.
     * @param sensors - Each video sensor's options, in the camera's order.
     * @param create - Builds a sensor's management over its saved service, or over a new one when it is given none.
     * @returns Whether the map changed.
     * @private
     */
    static reconcile(serviceMap: ControllerServiceMap, sensors: readonly WebRTCStreamManagementOptions[], create: (options: WebRTCStreamManagementOptions, service?: CameraWebRTCStreamManagement) => WebRTCStreamManagement): boolean;
    /**
     * The Camera WebRTC Stream Management service.
     * @returns The service.
     */
    getService(): CameraWebRTCStreamManagement;
    /**
     * The state to persist.
     * @returns The value of Streaming Enabled.
     * @private
     */
    serialize(): WebRTCStreamManagementState;
    /**
     * Restores persisted state, applying its Streaming Enabled when it is a boolean.
     * @param state - The persisted state.
     * @private
     */
    deserialize(state: WebRTCStreamManagementState): void;
    /**
     * Sets the delegate a change of Streaming Enabled calls, which is how the owner persists it.
     * @param delegate - The delegate, or `undefined` to clear it.
     * @private
     */
    setupStateChangeDelegate(delegate?: StateChangeDelegate): void;
    /**
     * Releases every answer the control points hold, ends every session and then restores Streaming Enabled to its default, true.
     */
    handleFactoryReset(): void;
    /**
     * Ends a session, as the engine does when its media fails. An identifier no registered session carries is ignored.
     * @param sessionIdentifier - The session's identifier.
     */
    endSession(sessionIdentifier: string): Promise<void>;
    /**
     * Releases every answer the control points hold, then ends every session, as the owner does when the camera's state stops allowing sessions. A connection
     * can hold an answer with no session left, which is why the release reaches every connection and not only those whose sessions end here.
     */
    endAllSessions(): Promise<void>;
    /**
     * Ends every session, releases every answer the control points hold and answers each later write without a session, before the service is dropped.
     * Every listener the management added to the service is released within the call's synchronous part.
     */
    destroy(): Promise<void>;
    private constructService;
    private setupServiceHandlers;
    private countSessions;
    private liveView;
    private solicitOffer;
    private refuseOffer;
    private provideAnswer;
    private streamingControl;
    private reoffer;
    private refuseReofferAnswer;
    private updateSession;
}
