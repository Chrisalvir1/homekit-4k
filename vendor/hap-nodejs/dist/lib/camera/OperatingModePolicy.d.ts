import type { StateChangeDelegate } from '../controller/index.js';
import type { CameraCapabilities, CameraGlobalOperatingMode, CameraOperatingMode, CameraRecordingManagement, CameraRTPStreamManagement, MotionSensor } from '../definitions/index.js';
import type { Service } from '../Service.js';
import { ChangeReason, Characteristic } from '../Characteristic.js';
/**
 * A camera's persisted operating mode, one boolean per field the operating-mode policy owns. The optional fields are the ones only a camera with the
 * camera capabilities block projects, which a layout saved without the block carries none of. While more than one characteristic projects a field, a direct
 * assignment to any one of them reaches no gate, because no change event carries it to the others, which is why a plugin writes a field through its characteristic's
 * set path or `updateValue`.
 */
export interface OperatingModeState {
    /**
     * Service `CameraRecordingManagement`; Characteristic `Active`
     */
    recordingActive: boolean;
    /**
     * Service `CameraRecordingManagement`; Characteristic `RecordingAudioActive`
     */
    recordingAudioActive: boolean;
    /**
     * Service `CameraOperatingMode`; Characteristic `EventSnapshotsActive`
     */
    eventSnapshotsActive: boolean;
    /**
     * Services `CameraOperatingMode` and `CameraGlobalOperatingMode`; Characteristic `HomeKitCameraActive`
     */
    homeKitCameraActive: boolean;
    /**
     * Service `CameraOperatingMode`; Characteristic `PeriodicSnapshotsActive`
     */
    periodicSnapshotsActive: boolean;
    /**
     * Service `CameraGlobalOperatingMode`; Characteristic `StreamingEnabled`
     */
    globalStreamingEnabled?: boolean;
    /**
     * Services `CameraGlobalOperatingMode` and, when the plugin adds it, `CameraOperatingMode`; Characteristic `CameraOperatingModeIndicator`
     */
    operatingModeIndicator?: boolean;
    /**
     * Services `CameraGlobalOperatingMode`, `CameraCapabilities` and `CameraOperatingMode`, each when the plugin adds it; Characteristic `ManuallyDisabled`
     */
    manuallyDisabled?: boolean;
    /**
     * Services `CameraGlobalOperatingMode` and `CameraOperatingMode`, each when the plugin adds it; Characteristic `NightVision`
     */
    nightVision?: boolean;
    /**
     * Services `CameraGlobalOperatingMode` and `CameraOperatingMode`, each when the plugin adds it; Characteristic `ThirdPartyCameraActive`
     */
    thirdPartyCameraActive?: boolean;
    /**
     * Service `MotionSensor` on a camera with the camera capabilities block; Characteristic `MotionEnabled`
     */
    motionEnabled?: boolean;
}
/**
 * The name of one operating-mode field.
 *
 * @group Camera
 */
export type OperatingModeField = keyof OperatingModeState;
/**
 * Why a piece of a camera's state changed, as an operating-mode field, a stream service's Streaming Enabled and a video sensor's motion zones each report it.
 *
 * - `'write'`: a HomeKit controller wrote a characteristic that holds the state, or the plugin called its `setValue`.
 * - `'update'`: the plugin surfaced a value it holds: an `updateValue`, a get handler that returned a new value, or an event notification.
 * - `'restore'`: the camera restored its persisted state.
 * - `'reset'`: a factory reset gave the state its default.
 *
 * @group Camera
 */
export type CameraChangeReason = 'write' | 'update' | 'restore' | 'reset';
/**
 * One change of an operating-mode field, as the camera controller's operating-mode event reports it. A change of `recordingAudioActive` during a recording
 * is reported as it happens. Where it turns off, a camera with the camera capabilities block has ended that recording's sound by the time the change is
 * reported, and a recording delegate must include no audio in the fragments it yields from then on.
 *
 * @group Camera
 */
export interface OperatingModeChange {
    /**
     * The field that changed.
     */
    readonly field: OperatingModeField;
    /**
     * The field's value. A write or an update that leaves it as it stands reports nothing, and a restore and a factory reset report every value they write.
     */
    readonly value: boolean;
    /**
     * Why the field changed.
     */
    readonly reason: CameraChangeReason;
}
/**
 * One change of a multi-tier or WebRTC stream service's Streaming Enabled, as the camera controller's streaming-enabled event reports it.
 *
 * @group Camera
 */
export interface StreamingEnabledChange {
    /**
     * The video sensor whose service changed, in lowercase.
     */
    readonly sensorUUID: string;
    /**
     * Whether the change is for views at home, the sensor's Camera Multi-Tier RTP Stream Management changing, or for views from away, its Camera WebRTC
     * Stream Management changing.
     */
    readonly where: 'home' | 'away';
    /**
     * The value of Streaming Enabled. A write or an update that leaves it as it stands reports nothing, and a restore and a factory reset report the value
     * they write.
     */
    readonly value: boolean;
    /**
     * Why it changed.
     */
    readonly reason: CameraChangeReason;
}
/**
 * What a camera's operating-mode policy is made with. A policy made without them announces no field change and reads its camera in service.
 */
export interface OperatingModePolicyOptions {
    /**
     * Called once for each change of a field, after its subscribers and before the state-change delegate. A restore and a reset store every field they
     * write before the first call they make, and each call of theirs reads the camera's whole restored or reset state.
     */
    readonly fieldChanged?: (change: OperatingModeChange) => void;
    /**
     * Whether the camera's accessory is published, as the camera controller reads it from the context its accessory last handed it, read at each query of
     * whether the camera is in service. Published by default.
     */
    readonly published?: () => boolean;
    /**
     * Whether the plugin has stated its camera's source away, as the camera controller holds it, read at each query of whether the camera is in service.
     * Not away by default.
     */
    readonly sourceAway?: () => boolean;
}
/**
 * What a stream service's gate reads: `open` where the service may start a stream, `switched off` where the user's switch does not allow streaming or
 * the service's own Streaming Enabled is off, and `out of service` where the user's switches allow it and the camera is out of service. The user's switch
 * is read first: a camera switched off and out of service at once reads `switched off`.
 */
export type StreamGate = 'open' | 'switched off' | 'out of service';
type OperatingModeSubscriber = (value: boolean) => void;
type DerivationListener = (value: boolean) => void;
declare const CAMERA_DERIVATIONS: readonly ["streamingAllowed", "recordingAllowed", "streamingInService", "recordingInService", "recordingPublished"];
type CameraDerivation = typeof CAMERA_DERIVATIONS[number];
export declare function changeReason(reason: ChangeReason): CameraChangeReason;
export declare function writeSensorStatusActive(sensors: Iterable<Service>, active: boolean): void;
/**
 * The one owner of a camera's operating mode. Each characteristic that expresses a field is its projection, and how the policy holds the field follows the
 * number of projections. With none, the field reads its default and a restore or a reset writes nothing: no value reaches a gate that no characteristic
 * could change. A restore on a camera with the capabilities block, which the policy knows by the global service's bind, holds a field only the block projects
 * instead, for `serialize` and for the field's first projection, which the bind seeds with it, and a reset drops it. With one, the policy reads the field
 * through it, and every write that reaches the characteristic, a direct assignment of its value included, reaches the gates that query the policy. With two
 * or more, the policy stores the field, seeded from the first projection when the second binds, and a write through any projection sets the stored value and
 * refreshes every other one; a direct assignment to one projection then reaches no gate, because no change event carries it to the others. The filter
 * below reads the value the write found, the stored one: after such an assignment, a write of the value the subscribers last heard tells no one, and a
 * write that leaves the stored value as it stands does not put a diverged projection back.
 *
 * A write stores the field in its projections and then tells of it, in one order: the field's subscribers, the derivations, the field-change hook, then the
 * state-change delegate. A change event that leaves the field's value as it stands writes nothing and tells no one, the value before it read from the
 * event for a field of one projection, whose characteristic reads the new value already, and from the stored value for a field of two or more. A
 * change event's write tells as soon as it stores. A restore and a reset store every field they write before they tell of any, and tell every value they
 * write, unchanged ones among them.
 * Each change they tell is read against the camera's whole restored or reset state, never one where a field they write still holds its earlier value,
 * and a field a listener writes to another value while they tell stands, told by that write's own change and not again by them. A characteristic's own
 * change event arrives as its field is stored, which means a write a listener of one makes while a restore or a reset still stores is a change event's write like
 * any other: it is told at once, against the fields stored so far, and a field later in the write order then takes the restore's or the reset's value and
 * is told again. The refresh writes each projection under a guard naming the field, and the change event it causes returns at the policy's own listener
 * rather than running the write again. A binding or an unbinding moves the field only when the source of its reading changes, and runs no subscriber, hook
 * or delegate.
 *
 * Beside the user's switches the policy answers whether the camera is in service: its accessory is published, which the camera controller reads from the
 * context its accessory hands it, and the plugin has not stated its source away, which the controller holds, the policy reading each through its option
 * at each query and storing neither. `streamingAllowed` and `recordingAllowed` keep the user's switches alone, and the library's own gates read each
 * together with the camera in service, through `streamingInService` and `recordingInService`, and a stream service's gate, {@link streamGate}, reads
 * streaming in service beside the service's own Streaming Enabled. A hub's clips read `recordingPublished`, recording allowed together with the accessory
 * published and nothing of the source. A source stated away leaves a clip in flight to finish. The controller calls {@link serviceChanged} at each
 * change of a cause, which recomputes every derivation.
 */
export declare class OperatingModePolicy implements Disposable {
    private readonly projections;
    private readonly stored;
    private readonly subscribers;
    private readonly streams;
    private readonly streamingEnabled;
    private readonly serviceDerivations;
    private readonly cameraDerivations;
    private readonly published;
    private readonly sourceAway;
    private fieldChanged?;
    private stateChangeDelegate?;
    /**
     * The removal of every listener the policy adds to a characteristic or a service, run once at disposal.
     */
    private readonly listeners;
    /**
     * The capability block fields a restore wrote on a camera with the block while no characteristic projected them, each kept until its first projection
     * binds.
     */
    private readonly held;
    /**
     * The camera's `CameraOperatingMode` service, kept from the recording bind so the global service's bind can reach its optional characteristics.
     */
    private cameraOperatingMode?;
    /**
     * The camera's `CameraGlobalOperatingMode` service, while one projects the fields only it carries. Its bind also marks a camera with the capabilities
     * block, which `restore` and `serialize` read to tell such a camera from one without the block.
     */
    private globalOperatingMode?;
    /**
     * The field the refresh is writing. The change event each of its writes causes returns at the policy's listener.
     */
    private refreshing?;
    /**
     * A restored slice that defines a field no service of this camera projects, carried untouched so `serialize` writes it back until a factory reset.
     */
    private carried?;
    /**
     * @param options - The field-change hook and the readers of whether the camera's accessory is published, published by default, and whether its source
     * is away, not away by default.
     * @param options.fieldChanged - Called once for each change of a field, after its subscribers and before the state-change delegate, a restore and a
     * reset storing every field they write before the first call they make. Each call of theirs reads the camera's whole restored or reset state.
     * @param options.published - Whether the camera's accessory is published, read at each query of whether the camera is in service.
     * @param options.sourceAway - Whether the camera's source is stated away, read at each query of whether the camera is in service.
     */
    constructor({ fieldChanged, published, sourceAway }?: OperatingModePolicyOptions);
    /**
     * Whether recording is active, as `CameraRecordingManagement`'s `Active` projects it.
     */
    get recordingActive(): boolean;
    /**
     * Whether recordings carry audio, as `CameraRecordingManagement`'s `RecordingAudioActive` projects it.
     */
    get recordingAudioActive(): boolean;
    /**
     * Whether event snapshots are allowed, as `CameraOperatingMode`'s `EventSnapshotsActive` projects it.
     */
    get eventSnapshotsActive(): boolean;
    /**
     * Whether the camera is on, as each `HomeKitCameraActive` projects it.
     */
    get homeKitCameraActive(): boolean;
    /**
     * Whether periodic snapshots are allowed, as `CameraOperatingMode`'s `PeriodicSnapshotsActive` projects it.
     */
    get periodicSnapshotsActive(): boolean;
    /**
     * Whether the camera streams at all, as `CameraGlobalOperatingMode`'s `StreamingEnabled` projects it.
     */
    get globalStreamingEnabled(): boolean;
    /**
     * Whether the camera's status light is on, as each `CameraOperatingModeIndicator` projects it.
     */
    get operatingModeIndicator(): boolean;
    /**
     * Whether the camera is manually disabled, as each `ManuallyDisabled` projects it.
     */
    get manuallyDisabled(): boolean;
    /**
     * Whether night vision is on, as each `NightVision` projects it.
     */
    get nightVision(): boolean;
    /**
     * Whether another ecosystem is using the camera, as each `ThirdPartyCameraActive` projects it.
     */
    get thirdPartyCameraActive(): boolean;
    /**
     * Whether motion detection is on, as the motion sensor's `MotionEnabled` projects it.
     */
    get motionEnabled(): boolean;
    /**
     * Whether a legacy stream's `Active` is on.
     * @param index - The stream's index.
     * @returns The stream's `Active`.
     */
    streamActive(index: number): boolean;
    /**
     * The legacy streaming rule: a stream is disabled while its `Active`, the camera or streaming as a whole is off, or while the camera is manually disabled.
     * @param index - The stream's index.
     * @returns Whether the stream refuses to stream.
     */
    legacyStreamingDisabled(index: number): boolean;
    /**
     * Whether the camera lets any stream run: it is on, streaming as a whole is on, and it is not manually disabled.
     * @returns Whether streaming is allowed.
     */
    streamingAllowed(): boolean;
    /**
     * Whether the camera lets a recording run: recording is active, the camera is on, and it is not manually disabled.
     * @returns Whether recording is allowed.
     */
    recordingAllowed(): boolean;
    /**
     * Whether the camera is in service: its accessory is published and its source is not stated away.
     * @returns Whether the camera is in service.
     */
    inService(): boolean;
    /**
     * Whether the library's own streams may run: streaming is allowed and the camera is in service.
     * @returns Whether streaming is allowed and the camera is in service.
     */
    streamingInService(): boolean;
    /**
     * Whether the library's own recordings may run: recording is allowed and the camera is in service.
     * @returns Whether recording is allowed and the camera is in service.
     */
    recordingInService(): boolean;
    /**
     * Whether a hub's clips may run: recording is allowed and the camera's accessory is published, whatever the plugin states of the camera's source. A
     * clip a hub uploads finishes with what its recording served while the source is away, and the user's switches and an unpublish still end it.
     * @returns Whether recording is allowed and the accessory is published.
     */
    recordingPublished(): boolean;
    /**
     * A stream service's Status Active: its gate is not switched off, which means it follows the user's switches and the service's own Streaming Enabled alone and
     * stays on while the camera is out of service.
     * @param serviceKey - The stream service's key in the camera's service map.
     * @returns Whether the user's switches and the service's Streaming Enabled allow the service to stream.
     */
    statusActive(serviceKey: string): boolean;
    /**
     * Whether a stream service may start or hold a stream: its gate is open, the user's switches and its own Streaming Enabled allowing it and the camera in
     * service.
     * @param serviceKey - The stream service's key in the camera's service map.
     * @returns Whether the service may start or hold a stream.
     */
    streamOpen(serviceKey: string): boolean;
    /**
     * A stream service's gate: `switched off` while streaming is not allowed or the service's own `StreamingEnabled` is off, `out of service` while the
     * user's switches allow it and the camera is out of service, and `open` otherwise. A service's Status Active reads it not switched off, a service starts
     * or holds a stream where it reads open, and a Setup Endpoints or a Solicit Offer write fails with the communication failure where it reads out of
     * service, a WebRTC service's Solicit Offer answering Privacy Mode Active where it reads switched off.
     * @param serviceKey - The stream service's key in the camera's service map.
     * @returns The service's gate.
     */
    streamGate(serviceKey: string): StreamGate;
    /**
     * Recomputes every derivation after a cause of whether the camera is in service changed, telling each listener of a derivation that moved.
     */
    serviceChanged(): void;
    /**
     * Binds each field the recording services project to its characteristic and marks the admin-only ones.
     * @param recordingManagement - The camera's `CameraRecordingManagement` service.
     * @param operatingMode - The camera's `CameraOperatingMode` service.
     */
    bindRecording(recordingManagement: CameraRecordingManagement, operatingMode: CameraOperatingMode): void;
    /**
     * Binds the fields `CameraGlobalOperatingMode` projects, then the optional characteristics of a recording camera's `CameraOperatingMode`, which only a
     * camera with the global service projects, and follows each of the services' configuration changes. A field characteristic a plugin adds later is
     * bound and one it removes is dropped.
     * @param service - The camera's `CameraGlobalOperatingMode` service.
     */
    bindGlobalOperatingMode(service: CameraGlobalOperatingMode): void;
    /**
     * Binds `CameraCapabilities`' `ManuallyDisabled` while the service carries it and follows the service's configuration changes, as the global service's
     * bind does.
     * @param service - The camera's `CameraCapabilities` service.
     */
    bindCameraCapabilities(service: CameraCapabilities): void;
    /**
     * Binds the motion sensor's `MotionEnabled`, adding it when the service lacks it, and follows the service's configuration changes, as the global service's
     * bind does. Only a camera with the capabilities block calls it.
     * @param service - The camera's `MotionSensor` service.
     */
    bindMotionSensor(service: MotionSensor): void;
    /**
     * Binds a stream service's `StreamingEnabled`, which {@link streamGate} reads for the service's key. A change of it recomputes that key's derivations
     * alone, whether it may stream and then its Status Active, because the stream service that owns it saves it in its own slice. Binding the key to another
     * characteristic removes the policy's listener from the earlier one at once, and a write to that one tells the key's derivations nothing.
     * @param serviceKey - The stream service's key in the camera's service map.
     * @param characteristic - The service's `StreamingEnabled`.
     */
    bindStreamingEnabled(serviceKey: string, characteristic: Characteristic): void;
    /**
     * Binds a legacy stream's `Active`, which {@link streamActive} and {@link legacyStreamingDisabled} read for the stream's index.
     * @param index - The stream's index.
     * @param service - The stream's `CameraRTPStreamManagement` service.
     */
    bindStream(index: number, service: CameraRTPStreamManagement): void;
    /**
     * Registers a side effect of a field, run once for each write that moves the field and for every value a restore and a factory reset write, before the
     * state-change delegate. A write that leaves the field as it stands runs none.
     * @param field - The field.
     * @param subscriber - The side effect, given the field's new value.
     */
    subscribe(field: OperatingModeField, subscriber: OperatingModeSubscriber): void;
    /**
     * Registers a listener of a derivation of the whole camera, told the new value each time it moves: `streamingAllowed` and `recordingAllowed`, the
     * user's switches alone, `streamingInService` and `recordingInService`, each of those together with the camera in service, or `recordingPublished`,
     * recording allowed together with the accessory published, which reads nothing of the source and is told after `recordingInService`.
     * @param derivation - The derivation.
     * @param listener - The listener.
     */
    subscribeDerivation(derivation: CameraDerivation, listener: DerivationListener): void;
    /**
     * Registers a listener of a stream service's derivation, told the new value each time it moves: `statusActive`, its Status Active, which the user's
     * switches and its own Streaming Enabled move, or `streamOpen`, whether it may start or hold a stream, which the camera's service moves as well. Every
     * key's `streamOpen` listeners are told before any key's `statusActive` listeners.
     * @param derivation - `statusActive` or `streamOpen`.
     * @param listener - The listener.
     * @param serviceKey - The stream service's key in the camera's service map.
     */
    subscribeDerivation(derivation: 'statusActive' | 'streamOpen', listener: DerivationListener, serviceKey: string): void;
    /**
     * Restores a persisted operating mode, writing each field the slice defines and leaving a field it lacks as the policy holds it. Every field it writes is
     * stored before any is told: a subscriber, a derivation listener and the field-change hook each read the whole restored state at every change it
     * tells, and a derivation it moves is told once, a write made from a characteristic's own change event while it stores apart, as the class comment
     * states. On a camera without the capabilities block, which the policy knows by the absence of the global service's bind, a slice that defines a field
     * only the block projects is carried for {@link serialize}. On a camera with the block, such a field none of the camera's characteristics projects is
     * held for {@link serialize} and for its first projection, which the bind seeds with it, and reaches no gate meanwhile.
     * @param state - The persisted operating mode.
     */
    restore(state: Partial<OperatingModeState>): void;
    /**
     * Gives every field its default and drops a carried slice and every held field, as a factory reset does. Every default is stored before any field is
     * told, as at a restore, and each change reads the whole reset state.
     */
    reset(): void;
    /**
     * The operating mode to persist: the fields while a characteristic projects any, a held field at the value a restore held for it, each field only a camera
     * with the capabilities block projects taken from a carried slice on a camera without the block, and otherwise the carried slice.
     * @returns The operating mode, or `undefined` when no characteristic projects it and no slice is carried.
     */
    serialize(): OperatingModeState | undefined;
    /**
     * Sets the delegate each change of a field calls after the field's side effects, which is how the camera's state is saved.
     * @param delegate - The delegate, or `undefined` to call none.
     */
    setupStateChangeDelegate(delegate?: StateChangeDelegate): void;
    /**
     * Removes every listener the policy added and drops every subscriber, every derivation listener, the field-change hook and the state-change delegate.
     * No change reaches anyone afterward. It keeps answering reads through the characteristics it bound, because a stream a removed camera held still
     * queries it. Safe to call more than once.
     */
    [Symbol.dispose](): void;
    private projected;
    private read;
    private write;
    private writeAll;
    private store;
    private tell;
    private refresh;
    private align;
    private bind;
    private unbind;
    private follow;
    private reconcile;
    private derivation;
    private recomputeDerivations;
    private notifyService;
    private notify;
    private carry;
}
export {};
