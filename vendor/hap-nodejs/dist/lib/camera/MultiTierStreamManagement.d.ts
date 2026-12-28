import type { CameraLiveView, ControllerServiceMap, StateChangeDelegate } from '../controller/index.js';
import type { CameraMultiTierRTPStreamManagement } from '../definitions/index.js';
import type { CameraReporter } from './diagnostics/CameraReporter.js';
import type { OperatingModePolicy, StreamingEnabledChange } from './OperatingModePolicy.js';
import type { MultiTierStreamingDelegate } from './StreamingOptions.js';
import type { TierTable } from './TierTable.js';
/**
 * The options of a {@link MultiTierStreamManagement}, one per video sensor. The camera controller validates the camera's streaming options before it builds
 * one, which is why the options reach the class already coherent.
 */
export interface MultiTierStreamManagementOptions {
    /**
     * The camera's delegate, which starts each session's talkback. The table reports each tier's demand to the same delegate.
     */
    delegate: MultiTierStreamingDelegate;
    /**
     * The video sensor's tier table, which the camera controller builds for the sensor: its stream tiers, which the service advertises and its key names,
     * each video tier's demand, which reads the tier's stream, times its picture and its sound on the sensor's one clock and cuts them into the packets each
     * joined session sends, and answers a viewer's keyframe request from the tier's buffer.
     */
    table: TierTable;
    /**
     * The most sessions the service holds at once, prepared or streaming, as the camera's streaming options defaulted and validated it.
     */
    maxSessions: number;
    /**
     * Called once for each session whose view started, as its disposal opens, in the exit's own turn.
     */
    onLiveViewEnded?: (view: CameraLiveView) => void;
    /**
     * Called once for each session whose Start is answered with success, as it is answered.
     */
    onLiveViewStarted?: (view: CameraLiveView) => void;
    /**
     * Called once for each change of the service's Streaming Enabled, before the state-change delegate.
     */
    onStreamingEnabledChange?: (change: StreamingEnabledChange) => void;
    /**
     * The camera's reporter, through which each session's talkback reports a failure of the plugin's sink, of its start or of what the plugin registered on
     * the talker.
     */
    reporter: CameraReporter;
    /**
     * Whether the camera's Speaker is muted, read as it stands at each talkback datagram a session takes: a muted Speaker has every session drop its
     * controller's talkback after the datagram is unprotected, which keeps the session's SRTP index in step with the controller's through a mute, and a sink
     * a session started stays started, written nothing until the Speaker is unmuted.
     */
    speakerMuted: () => boolean;
}
/**
 * The persisted state of one video sensor's Camera Multi-Tier RTP Stream Management service.
 */
export interface MultiTierStreamManagementState {
    /**
     * The value of Streaming Enabled.
     */
    streamingEnabled: boolean;
}
/**
 * Serves one video sensor's Camera Multi-Tier RTP Stream Management service. It prepares each session on its own sockets and SRTP contexts, holds it in a
 * session table that ties it to the connection that opened it, starts and ends it, holds its video tier's picture and sound in the sensor's tier table
 * through standing joins and sends it, under its own key and SSRC, every packet the tier's stream makes, its sound under the audio tier's payload type
 * while the camera's Microphone is unmuted, reads each controller's RTCP and sends it sender reports, and writes each controller's talkback to a sink the
 * delegate gives that session while the camera's Speaker is unmuted. The tier table reads each video tier's stream, times its picture and its sound on the
 * sensor's one clock, cuts them into packets and reports each tier's demand to the delegate, which runs one encoding for each video tier as demand comes
 * and goes and never sees a session. A Start is answered Success as soon as its session has joined its tier, whatever the tier's start then does, and a
 * tier lost to a refused or cut start, a failed stream or a silence leaves the session streaming: its standing join asks for the tier again on the tier's
 * schedule and the tier's next stream comes back in the same session, on its SSRCs, sequence numbers and keys. Its Status Active is the policy's, and its
 * Streaming Enabled is its own.
 *
 * Where the sensor's audio states its source `'shared'`, a session of a tier other than the sensor's sound tier holds its own tier for its picture and the
 * sound tier for its sound alone, through a standing join of its own. It starts and runs on its own tier, its sound joining as the sound tier runs, which
 * runs for it where nothing else holds it, and it goes on silent while the sound tier is lost, refused, cut or failed, the failure told as that tier's own
 * problem, asking for that tier again and taking its sound back in the same session.
 *
 * Both control points are transient by their definitions: a writer's last answer reaches it in the write response and on its plain reads alone, until its
 * session ends, the service is destroyed or reset, or the camera is switched off or goes out of service. The service runs its writes one at a time. A
 * capacity check, the change to the session table and the answer are atomic across the delegate's awaits. A malformed write, or one a plugin makes without
 * a connection, fails with `INVALID_VALUE_IN_REQUEST`, and a Setup Endpoints write while the camera is out of service fails with the communication failure,
 * `SERVICE_COMMUNICATION_FAILURE`.
 */
export declare class MultiTierStreamManagement {
    /**
     * The service's key, in the camera's service map and in the policy alike.
     * @private
     */
    readonly serviceKey: string;
    private readonly policy;
    private readonly sensorUUID;
    private readonly maxSessions;
    private readonly service;
    private readonly table;
    private readonly streamingEnabled;
    private readonly listeners;
    private readonly queue;
    private readonly sessions;
    private readonly context;
    private readonly debug;
    private readonly onLiveViewStarted?;
    private readonly payloadTypes;
    /**
     * Adopts the saved service or builds one, and sets its static characteristics. The options arrive validated by the camera's streaming options.
     * @param options - The service's options.
     * @param policy - The camera's operating-mode policy, which derives the service's Status Active.
     * @param service - A saved service to adopt, which keeps its Streaming Enabled.
     */
    constructor(options: MultiTierStreamManagementOptions, policy: OperatingModePolicy, service?: CameraMultiTierRTPStreamManagement);
    /**
     * The key a video sensor's service carries in the camera's service map and in the policy.
     * @param sensorUUID - The video sensor's UUID.
     * @returns The capability prefix, `multiTierStream:` and the UUID in lowercase.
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
    static reconcile(serviceMap: ControllerServiceMap, sensors: readonly MultiTierStreamManagementOptions[], create: (options: MultiTierStreamManagementOptions, service?: CameraMultiTierRTPStreamManagement) => MultiTierStreamManagement): boolean;
    /**
     * The Camera Multi-Tier RTP Stream Management service.
     * @returns The service.
     */
    getService(): CameraMultiTierRTPStreamManagement;
    /**
     * Binds the service's Streaming Enabled into the policy and subscribes whether the service may stream and its Status Active, once the camera's services
     * are configured. It writes no Status Active, which {@link writeStatusActive} writes once the camera's restore has run.
     * @private
     */
    configureServices(): void;
    /**
     * Writes the service's Status Active from the policy as it stands, which the camera controller calls at the first context its accessory hands it in
     * each configuration, after the restore. A derivation tells its listeners only when it moves, which is why this write carries the value it held before its first
     * move, and each later move reaches the service through the subscription.
     * @private
     */
    writeStatusActive(): void;
    /**
     * The state to persist.
     * @returns The value of Streaming Enabled.
     * @private
     */
    serialize(): MultiTierStreamManagementState;
    /**
     * Restores persisted state, applying its Streaming Enabled when it is a boolean.
     * @param state - The persisted state.
     * @private
     */
    deserialize(state: MultiTierStreamManagementState): void;
    /**
     * Sets the delegate a change of Streaming Enabled calls, which is how the owner persists it.
     * @param delegate - The delegate, or `undefined` to clear it.
     * @private
     */
    setupStateChangeDelegate(delegate?: StateChangeDelegate): void;
    /**
     * Releases every answer the control points hold, ends every session, withdraws each tier demand still pending, refusing every join waiting on it, and
     * restores Streaming Enabled to its default, true.
     */
    handleFactoryReset(): void;
    /**
     * Ends a session. An identifier no registered session carries is ignored.
     * @param sessionIdentifier - The session's identifier.
     */
    endSession(sessionIdentifier: string): Promise<void>;
    /**
     * Ends every session, releases every answer the control points hold, withdraws each tier demand still pending, refusing every join waiting on it, and
     * answers each later write without a session, before the service is dropped. Every listener the management added to the service is released within the
     * call's synchronous part.
     */
    destroy(): Promise<void>;
    private static constructService;
    private setupServiceHandlers;
    private readonly streamOpenChanged;
    private readonly statusActiveChanged;
    private setupOpen;
    private endAllSessionsAndDemands;
    private carries;
    private freshSSRC;
    private setupEndpoints;
    private prepare;
    private streamingControl;
    private start;
    private hold;
}
