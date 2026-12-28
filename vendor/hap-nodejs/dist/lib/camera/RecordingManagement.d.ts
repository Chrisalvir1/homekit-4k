import type { CameraControllerServiceMap, CameraRecordingDelegate, StateChangeDelegate } from '../controller/index.js';
import type { CameraOperatingMode, CameraRecordingManagement } from '../definitions/index.js';
import type { CameraReporter } from './diagnostics/CameraReporter.js';
import type { VideoCodecType } from './index.js';
import type { OperatingModeState } from './OperatingModePolicy.js';
import type { RecordingAdmission } from './recording/BufferRecorder.js';
import type { ServedRecordings } from './recording/ServedRecording.js';
import type { H264CodecParameters, H264Level, H264Profile, Resolution } from './RTPStreamManagement.js';
import type { SnapshotFetchRequest, SnapshotRefusal } from './StreamingOptions.js';
import { Buffer } from 'node:buffer';
import { DataStreamManagement } from '../datastream/DataStreamManagement.js';
import { Service } from '../Service.js';
import { AudioBitrate } from './index.js';
import { OperatingModePolicy } from './OperatingModePolicy.js';
import { ResourceRequestReason } from './StreamingOptions.js';
/**
 * Describes options passed to the {@link RecordingManagement}: the legacy recording configurations a camera offers for a HomeKit controller to select.
 * A camera with the camera capabilities block gives none, recording from its camera buffer with no configuration selected.
 *
 * @group Camera
 */
export interface CameraRecordingOptions {
    /**
     * The size of the prebuffer in milliseconds. It must be at least 4000 ms.
     * A sensible value for this property is in the interval [4000, 8000].
     *
     * In order to provide some context to a recording event, it is a good user experience
     * to also have the recording of a few seconds before the event occurs.
     * This exactly is the prebuffer. A camera will constantly store the last
     * x seconds (the `prebufferLength`) to provide more context to a given event.
     */
    prebufferLength: number;
    /**
     * This property can be used to override the automatic heuristic of the {@link CameraController}
     * which derives the {@link EventTriggerOption}s from application state.
     *
     * {@link EventTriggerOption}s are derived automatically as follows:
     * {@link EventTriggerOption.MOTION} is enabled when a {@link Service.MotionSensor} is configured (via the `sensors` option of {@link CameraControllerOptions}).
     * {@link EventTriggerOption.DOORBELL} is enabled when the {@link DoorbellController} is used.
     *
     * Note: This property is **ADDITIVE**. Meaning if the {@link CameraController} decides to add
     * a certain {@link EventTriggerOption} it will still do so. This option can only be used to
     * add **additional** {@link EventTriggerOption}s!
     *
     * The triggers are advertised in the supported recording configuration these options describe. A camera that gives no options advertises none.
     */
    overrideEventTriggerOptions?: EventTriggerOption[];
    /**
     * List of supported media {@link MediaContainerConfiguration}s (or a single one).
     */
    mediaContainerConfiguration: MediaContainerConfiguration | MediaContainerConfiguration[];
    video: VideoRecordingOptions;
    audio: AudioRecordingOptions;
}
/**
 * Describes the Event trigger.
 *
 * @group Camera
 */
export declare enum EventTriggerOption {
    /**
     * The Motion trigger. If enabled motion should trigger the start of a recording.
     */
    MOTION = 1,
    /**
     * The Doorbell trigger. If enabled a doorbell button press should trigger the start of a recording.
     *
     * Note: While the doorbell is defined by the HomeKit specification and HAP-NodeJS supports (and the
     * {@link RecordingManagement} advertises support for it), HomeKit HomeHubs will (as of now, iOS 15-16)
     * never enable Doorbell triggers. Seemingly this is currently unsupported by Apple.
     * See https://github.com/homebridge/HAP-NodeJS/issues/976#issuecomment-1280301989.
     */
    DOORBELL = 2
}
/**
 * @group Camera
 */
export declare enum MediaContainerType {
    FRAGMENTED_MP4 = 0
}
/**
 * @group Camera
 */
export interface MediaContainerConfiguration {
    /**
     * The type of media container.
     */
    type: MediaContainerType;
    /**
     * The length in milliseconds of every individual recording fragment.
     * A typical value of HomeKit Secure Video cameras is 4000ms.
     */
    fragmentLength: number;
}
/**
 * @group Camera
 */
export interface VideoRecordingOptions {
    type: VideoCodecType;
    parameters: H264CodecParameters;
    /**
     * Required resolutions to be supported are:
     * 1920x1080
     * 1280x720
     *
     * The following frame rates are required to be supported:
     * 15 fps
     * 24fps or 30fps
     *
     * Apple's devices read only the first 255 bytes of the list as HAP-NodeJS encodes it, which hold 15 or 16 sizes as the profiles and the levels take more
     * or less of them. HAP-NodeJS sends the list as it is given whatever its length, because its bytes keep a hub's selected recording configuration, and the
     * camera warns of every size no device reads.
     */
    resolutions: Resolution[];
}
/**
 * @group Camera
 */
export interface AudioRecordingOptions {
    /**
     * List (or single entry) of supported {@link AudioRecordingCodec}s.
     */
    codecs: AudioRecordingCodec | AudioRecordingCodec[];
}
/**
 * @group Camera
 */
export interface AudioRecordingCodec {
    type: AudioRecordingCodecType;
    /**
     * The count of audio channels. Must be at least `1`.
     * Defaults to `1`.
     */
    audioChannels?: number;
    /**
     * The supported bitrate mode. Defaults to {@link AudioBitrate.VARIABLE}.
     */
    bitrateMode?: AudioBitrate;
    samplerate: AudioRecordingSamplerate[] | AudioRecordingSamplerate;
}
/**
 * This type describes the SelectedCameraRecordingConfiguration (written by the device to {@link Characteristic.SelectedCameraRecordingConfiguration}).
 *
 * @group Camera
 */
export interface CameraRecordingConfiguration {
    /**
     * The size of the prebuffer in milliseconds.
     * This value is less than or equal to the value advertised in the {@link Characteristic.SupportedCameraRecordingConfiguration}.
     */
    prebufferLength: number;
    /**
     * List of the enabled {@link EventTriggerOption}s.
     */
    eventTriggerTypes: EventTriggerOption[];
    /**
     * The selected {@link MediaContainerConfiguration}.
     */
    mediaContainerConfiguration: MediaContainerConfiguration;
    /**
     * The selected video codec configuration.
     */
    videoCodec: {
        type: VideoCodecType.H264;
        parameters: SelectedH264CodecParameters;
        resolution: Resolution;
    };
    /**
     * The selected audio codec configuration.
     */
    audioCodec: AudioRecordingCodec & {
        bitrate: number;
        samplerate: AudioRecordingSamplerate;
    };
}
/**
 * @group Camera
 */
export interface SelectedH264CodecParameters {
    profile: H264Profile;
    level: H264Level;
    bitRate: number;
    /**
     * The selected i-frame interval in milliseconds.
     */
    iFrameInterval: number;
}
/**
 * @group Camera
 */
export declare enum AudioRecordingCodecType {
    AAC_LC = 0,
    AAC_ELD = 1
}
/**
 * @group Camera
 */
export declare enum AudioRecordingSamplerate {
    KHZ_8 = 0,
    KHZ_16 = 1,
    KHZ_24 = 2,
    KHZ_32 = 3,
    KHZ_44_1 = 4,
    KHZ_48 = 5
}
/**
 * @group Camera
 */
export declare enum PacketDataType {
    /**
     * mp4 moov box
     */
    MEDIA_INITIALIZATION = "mediaInitialization",
    /**
     * mp4 moof + mdat boxes
     */
    MEDIA_FRAGMENT = "mediaFragment"
}
/**
 * @group Camera
 */
export interface RecordingPacket {
    /**
     * The `Buffer` containing the data of the packet.
     */
    data: Buffer;
    /**
     * Whether this packet is the recording's last: its last chunk tells the hub the stream has ended, and nothing a delegate yields after it is sent. The
     * stream then stands until the hub acknowledges or closes it, and the library closes it as cancelled where neither comes within its close wait.
     */
    isLast: boolean;
}
/**
 * @group Camera
 */
export interface RecordingManagementServices {
    recordingManagement: CameraRecordingManagement;
    operatingMode: CameraOperatingMode;
    dataStreamManagement: DataStreamManagement;
}
/**
 * What the camera controller hands the recording management of a camera with the camera capabilities block, whose recordings carry the library's
 * producer reference time box.
 * @private
 */
interface RecordingManagementCapabilities {
    /**
     * The recordings the camera serves, which each recording stream adds to, each of its own sensor, and the camera's HKSV3 clips upload from.
     */
    readonly feed: ServedRecordings;
    /**
     * The recorder of each video sensor the camera records, by the sensor's UUID in lowercase, in the sensors' order: the delegate every stream of that
     * sensor calls, for the hub's acknowledgment and every close among them, since two hubs can use one stream ID on two connections, and the decision on
     * each open of that sensor.
     */
    readonly recorders: ReadonlyMap<string, SensorRecorder>;
    /**
     * The camera's reporter, through which a failed call of a recording delegate, the library's own recorder, is the library's failure.
     */
    readonly reporter: CameraReporter;
    /**
     * Every video sensor the camera lists, each by its UUID in lowercase, which tells an open naming a sensor the camera does not record from one naming a
     * sensor it does not list.
     */
    readonly sensors: readonly string[];
    /**
     * The camera's snapshots over the data stream: the cause for which its gate refuses one, read at each open with the request's reason and undefined where
     * the gate lets it through, the fetch of one picture at the size a hub asks, with the request's reason when it names one, the video sensor the open
     * names where the camera lists it, and the snapshot stream's signal, which every close of the stream aborts, and the one route by which the management
     * tells the camera of a size it refuses, with the request's reason, before it answers the open. Without it, a snapshot open meets the recording's checks
     * as on any other camera.
     */
    readonly snapshot?: {
        readonly refusal: (reason: ResourceRequestReason | undefined) => SnapshotRefusal | undefined;
        readonly fetch: (request: SnapshotFetchRequest & {
            readonly signal: AbortSignal;
        }) => Promise<Buffer>;
        readonly sizeRefused: (reason: ResourceRequestReason | undefined) => void;
    };
}
/**
 * A recorded sensor's recorder as the recording management takes it: the delegate its sensor's streams call, and its decision on a recording open, asked
 * once the open passes the management's own checks and before the open is answered. A refusal is the open's answer with its reason, and an admission's
 * serving function serves the stream in place of the delegate's request, its route of the hub's close taking the hub's own close of the stream in place
 * of the delegate's closeRecordingStream. Without a decision, an open passing those checks is answered success and the stream asks the delegate.
 * @private
 */
type SensorRecorder = CameraRecordingDelegate & {
    readonly admit?: (streamId: number) => RecordingAdmission;
};
/**
 * @group Camera
 */
export interface RecordingManagementState {
    /**
     * This property stores a hash of the supported configurations (recording, video and audio) of
     * the recording management. We use this to determine if the configuration was changed by the user.
     * If it was changed, we need to discard the `selectedConfiguration` to signify to HomeKit Controllers
     * that they might reconsider their decision based on the updated configuration.
     */
    configurationHash: {
        algorithm: 'sha256';
        hash: string;
    };
    /**
     * The base64 encoded tlv of the {@link CameraRecordingConfiguration}.
     * This value MIGHT be `undefined` if no HomeKit controller has yet selected a configuration.
     */
    selectedConfiguration?: string;
    /**
     * The operating mode of a layout that keeps it beside the recording state. `deserialize` reads these fields when the camera's state carries no
     * operating-mode slice, and `serialize` never writes them.
     */
    recordingActive?: boolean;
    /**
     * See {@link RecordingManagementState.recordingActive}.
     */
    recordingAudioActive?: boolean;
    /**
     * See {@link RecordingManagementState.recordingActive}.
     */
    eventSnapshotsActive?: boolean;
    /**
     * See {@link RecordingManagementState.recordingActive}.
     */
    homeKitCameraActive?: boolean;
    /**
     * See {@link RecordingManagementState.recordingActive}.
     */
    periodicSnapshotsActive?: boolean;
}
/**
 * @group Camera
 */
export declare class RecordingManagement {
    /**
     * The legacy recording options the plugin gave, absent on a camera with the camera capabilities block, which records from its camera buffer.
     */
    readonly options?: CameraRecordingOptions;
    /**
     * The recording delegate the plugin gave a camera without the camera capabilities block, which each recording stream calls. On a camera with the block it
     * is the first recorded sensor's recorder, which hears the recording state and which no stream calls: each stream calls its own sensor's recorder.
     */
    readonly delegate: CameraRecordingDelegate;
    private stateChangeDelegate?;
    private readonly supportedConfiguration?;
    /**
     * Each size of the recording's video list no Apple device reads, in the list's order, which a management without options holds none of.
     * @private
     */
    readonly unreadVideoResolutions: readonly Resolution[];
    /**
     * 32 bit mask of enabled {@link EventTriggerOption}s.
     */
    private readonly eventTriggerOptions;
    readonly recordingManagementService: CameraRecordingManagement;
    readonly operatingModeService: CameraOperatingMode;
    readonly dataStreamManagement: DataStreamManagement;
    /**
     * The operating-mode policy this management binds its characteristics to and forwards its state-change delegate to.
     */
    private readonly operatingMode;
    private readonly recordingStreams;
    private selectedConfiguration?;
    /**
     * Array of sensor services (e.g. {@link Service.MotionSensor} or {@link Service.OccupancySensor}).
     * Any service in this array owns a {@link Characteristic.StatusActive} characteristic.
     * The value of the {@link Characteristic.HomeKitCameraActive} is mirrored towards the {@link Characteristic.StatusActive} characteristic.
     * The array is initialized by the caller shortly after calling the constructor.
     */
    sensorServices: Service[];
    /**
     * The recording state last reported to the delegate. A write that leaves it unchanged reports nothing.
     */
    private reportedRecordingActive;
    private producerReferenceTime;
    private readonly feed?;
    private readonly recorders?;
    private readonly sensors;
    private readonly report;
    private readonly snapshot?;
    private readonly reporter?;
    private readonly snapshotStreams;
    private readonly stack;
    private readonly routes;
    /**
     * The camera controller alone constructs the management, which is why the constructor is left out of the documentation, along with the policy and the
     * capabilities it takes.
     * @hidden
     */
    constructor(options: CameraRecordingOptions | undefined, delegate: CameraRecordingDelegate, eventTriggerOptions: Set<EventTriggerOption>, services?: RecordingManagementServices, operatingMode?: OperatingModePolicy, capabilities?: RecordingManagementCapabilities);
    /**
     * Reconciles the recording services of a restored service map. They form one set: the management is built over the saved services only when all of them
     * are saved, and otherwise over a new set written under every key. A camera that does not record deletes each saved recording service.
     * @param serviceMap - The camera's service map, changed in place.
     * @param create - Builds the management over the given services, or over new ones when it is given none, and is absent for a camera that does not record.
     * @returns Whether the map changed.
     * @private
     */
    static reconcile(serviceMap: CameraControllerServiceMap, create?: (services?: RecordingManagementServices) => RecordingManagement): boolean;
    private constructService;
    private setupServiceHandlers;
    private reportRecordingActive;
    private handleDataSendOpen;
    private handleSnapshotOpen;
    private routeOf;
    private refuseUnrouted;
    private handleSelectedCameraRecordingConfigurationRead;
    private handleSelectedCameraRecordingConfigurationWrite;
    private parseSelectedConfiguration;
    private _supportedCameraRecordingConfiguration;
    private _supportedVideoRecordingConfiguration;
    private _supportedAudioStreamConfiguration;
    private computeConfigurationHash;
    /**
     * The recording state the camera stores: the configuration hash and the selection, or none for a management without the legacy options, whose
     * recording Active the operating mode's slice keeps.
     * @private
     */
    serialize(): RecordingManagementState | undefined;
    /**
     * @private
     */
    deserialize(serialized: RecordingManagementState, operatingMode?: OperatingModeState): void;
    /**
     * @private
     */
    setupStateChangeDelegate(delegate?: StateChangeDelegate): void;
    /**
     * Reports the recording state to the delegate once the camera's restore has completed, when it differs from the state last reported. A recording
     * Active the camera adopted from the accessory cache with no stored record reaches the delegate before the first recording request.
     * @private
     */
    handleRestoreComplete(): void;
    destroy(): void;
    handleFactoryReset(): void;
}
export {};
