import type { ControllerAccessoryContext, ControllerServiceMap } from '../../controller/index.js';
import type { CameraBufferManagement, CameraClientCertificateManagement, CameraKeyManagement } from '../../definitions/index.js';
import type { CameraVideoQuality } from '../capabilities/streamTiers.js';
import type { CameraReporter } from '../diagnostics/CameraReporter.js';
import type { OperatingModePolicy } from '../OperatingModePolicy.js';
import type { ServedRecordings } from './ServedRecording.js';
/**
 * The services of the HKSV3 recording management, as a camera's service map holds them.
 * @private
 */
export interface CMAFRecordingServices {
    /**
     * The Camera Buffer Management service.
     */
    buffer: CameraBufferManagement;
    /**
     * The Camera Key Management service.
     */
    key: CameraKeyManagement;
    /**
     * The Camera Client Certificate Management service.
     */
    certificate: CameraClientCertificateManagement;
}
/**
 * What a camera hands its HKSV3 recording management beside its services.
 * @private
 */
export interface CMAFRecordingManagementOptions {
    /**
     * The recordings the camera's recording stream serves, which its clips upload from.
     */
    feed: ServedRecordings;
    /**
     * The camera's operating-mode policy, whose recording published, the user's switches allowing recording and the camera's accessory published, gates a
     * clip's Start and ends every clip once it turns false.
     */
    policy: OperatingModePolicy;
    /**
     * Each sensor the camera records, by its UUID in lowercase, with its tiers as the options boundary settled them, which a clip of a recording of that
     * sensor takes: the served tier, whose track is a clip's first; each recorded tier by its identifier, with its quality, which names its track, and its
     * stated average and peak bit rates in bits per second, which its stream line states; the stated bit rate of the sensor's sound in bits per second,
     * which each stream line of a clip with sound adds for its average and its peak alike, since a sensor states no peak for its sound; the longest segment
     * the sensor's recording can cut, in whole seconds, which each clip's media playlist states as its target duration in its opening form and its closing
     * form alike; and, on a camera of more than one video sensor, the sensor's UUID, which each clip's multivariant playlist names, because the Home app on
     * iOS 27.3 shows "No Recording" for such a camera's clip that names none. A camera of one sensor gives none, and its clips name no sensor.
     */
    recorded: ReadonlyMap<string, RecordedClipSensor>;
    /**
     * The camera's reporter, through which a clip's failed upload, a clip refused for want of an upload credential, a publishing point or a usable Camera
     * Key, and a failed write of the camera's recording provisioning record are the camera's problems.
     */
    reporter: CameraReporter;
}
/**
 * A recorded sensor's tiers, sound, target duration and name, as each clip of a recording of that sensor takes them.
 * @private
 */
export interface RecordedClipSensor {
    readonly sensorUUID?: string;
    readonly served: number;
    readonly sound: number;
    readonly targetDuration: number;
    readonly tiers: ReadonlyMap<number, {
        readonly average: number;
        readonly peak: number;
        readonly quality: CameraVideoQuality;
    }>;
}
export declare class CMAFRecordingManagement {
    /**
     * The key of each service in a camera's service map.
     * @private
     */
    static readonly SERVICE_KEYS: Readonly<{
        buffer: "cameraCapabilities:cameraBufferManagement";
        certificate: "cameraCapabilities:cameraClientCertificateManagement";
        key: "cameraCapabilities:cameraKeyManagement";
    }>;
    /**
     * Each service's key in the order the services are built and a camera's service map holds them.
     * @private
     */
    static readonly SERVICE_KEY_ORDER: readonly string[];
    /**
     * The management's services.
     * @private
     */
    readonly services: CMAFRecordingServices;
    private readonly feed;
    private readonly policy;
    private readonly reporter;
    private readonly debug;
    private readonly queue;
    private readonly stack;
    private readonly clips;
    private readonly chains;
    private readonly clipContext;
    private identity?;
    private accessoryInformation?;
    private entry;
    private events?;
    private pendingKey?;
    private certificateEnd?;
    private readiness;
    private readonly refusals;
    private servedKeyID?;
    private servedNeedsUpdate?;
    private destroyed;
    /**
     * Adopts the saved services or builds them, binds their characteristics, and ends every clip once recording is disallowed or its accessory is
     * unpublished. Camera Key ID and the certificate status are first written at the context that names the camera's identity, from the entry it loads,
     * which means a hub subscribed to an adopted service is never told that a provisioned camera holds no key and needs a certificate.
     * @param options - The camera's served recordings, its operating-mode policy, the tiers it records, its reporter and the longest segment its recording
     * can cut.
     * @param services - The saved services to adopt, each built new when absent.
     */
    constructor(options: CMAFRecordingManagementOptions, services?: Partial<CMAFRecordingServices>);
    /**
     * Reconciles each service in a restored service map: each saved service under its key is adopted, and a missing one is built and inserted.
     * @param serviceMap - The camera's service map, changed in place.
     * @param create - Builds the management over the saved services.
     * @returns Whether the map changed.
     * @private
     */
    static reconcile(serviceMap: ControllerServiceMap, create: (services: Partial<CMAFRecordingServices>) => CMAFRecordingManagement): boolean;
    /**
     * Takes the camera's accessory context. A context naming the identity held changes nothing; one with no username drops the package in memory, the event
     * queue, every chain of clips and the pending key; one naming another identity drops them, loads that identity's package from the record, its clip mark
     * passed by a margin, and builds its event queue.
     * @param context - The camera's accessory context.
     * @private
     */
    handleAccessoryContext(context: ControllerAccessoryContext): void;
    /**
     * Drops the pending key, reads the package again from the record, ends every clip, each queuing its CMAF error, and empties the event queue keeping its
     * counter. A second run in the same removal finds nothing changed and changes nothing.
     */
    handleFactoryReset(): void;
    /**
     * Queues a Motion event at each edge of the camera's motion sensor's Motion Detected, which carries no motion while Motion Enabled reads off.
     * @param detected - Whether motion is detected.
     * @private
     */
    motionChanged(detected: boolean): void;
    private loadEntry;
    private buildEvents;
    private enqueue;
    private saveMark;
    private allocate;
    private serves;
    private eventCommand;
    private activityCommand;
    private uploadCommand;
    private reached;
    private join;
    private open;
    private startable;
    private refuse;
    private refusalWarning;
    private resume;
    private clipCut;
    private attach;
    private name;
    private cancelClips;
    private clipEnded;
    private settle;
    private forget;
    private forgetChains;
    private userAgent;
    private storageFailed;
    /**
     * Releases everything the management holds, each clip ended and its upload closed; from the moment it starts the management writes nothing to the record.
     */
    destroy(): Promise<void>;
    private bind;
    private served;
    private signingRequest;
    private clientCertificate;
    private cameraKey;
    private publishingPoint;
    private save;
    private setEntry;
    private publish;
}
