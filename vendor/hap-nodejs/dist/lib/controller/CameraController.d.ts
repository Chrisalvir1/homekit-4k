import type { SessionIdentifier, WithUUID } from '../../types.js';
import type { CameraRecordingConfiguration, CameraRecordingOptions, CameraStreamingOptions, PrepareStreamRequest, PrepareStreamResponse, RecordingManagementState, RecordingPacket, RTPStreamManagementState, SnapshotRequest, StreamingRequest } from '../camera/index.js';
import type { MotionZonesManagementState } from '../camera/MotionZonesManagement.js';
import type { MultiTierStreamManagementState } from '../camera/MultiTierStreamManagement.js';
import type { OperatingModeChange, OperatingModeState, StreamingEnabledChange } from '../camera/OperatingModePolicy.js';
import type { CameraKeyframe, CameraSnapshotRequest, CameraVideoSensor, MultiTierStreamingOptions } from '../camera/StreamingOptions.js';
import type { WebRTCStreamingOptions, WebRTCStreamManagementState } from '../camera/WebRTCStreamManagement.js';
import type { HDSProtocolSpecificErrorReason } from '../datastream/index.js';
import type { CameraCapabilities, CameraOperatingMode, CameraRecordingManagement, DataStreamTransportManagement, Doorbell, Microphone, MotionSensor, OccupancySensor, Speaker } from '../definitions/index.js';
import type { ControllerAccessoryContext, ControllerIdentifier, ControllerServiceMap, SerializableController, StateChangeDelegate } from './Controller.js';
import { Buffer } from 'node:buffer';
import { EventEmitter } from 'node:events';
import { EventTriggerOption, RecordingManagement, RTPStreamManagement } from '../camera/index.js';
import { ResourceRequestReason } from '../camera/StreamingOptions.js';
import { HAPStatus } from '../HAPServer.js';
import { Service } from '../Service.js';
/**
 * The video tiers a recording from the camera buffer records, one to four, each the `id` the plugin gives a tier of the recording's sensor whose use is
 * `'both'` or `'record'`, a tier no viewer is offered among them, in the order its sensor lists them, as the recording events and the plugin's
 * `shouldRecord` are handed them.
 *
 * @group Camera
 */
export type CameraRecordingTierIds = readonly [number] | readonly [number, number] | readonly [number, number, number] | readonly [number, number, number, number];
/**
 * How a camera with the camera capabilities block records from its camera buffer, the block's `recording` option, which holds what is the camera's: its
 * prebuffer and its `shouldRecord`. The camera records every video sensor that has a tier whose use is `'both'` or `'record'`, which a tier that states no
 * use takes as `'both'`, as {@link CameraVideoTierOptions.use} sets out, and records each such tier, buffered or on demand. A plugin leaves a sensor out by
 * giving every one of its tiers the use `'view'`: that sensor is viewed alone. A hub opens one recording for each sensor of a camera of more than one,
 * whichever saw the motion, and the camera records each sensor's under its own recording and uploads each one's clips apart. A buffered tier is kept
 * running while recording is allowed, and each recording reaches back the camera's `prebuffer` on it. A tier on demand, for a camera that cannot keep its
 * streams open, has its stream started at a hub's recording open. A recorded tier is buffered where the camera states a prebuffer and the tier does not
 * state {@link CameraVideoTierOptions.recordOnDemand} true, and is on demand otherwise, which means one sensor can be buffered and another on demand. A
 * block that leaves the option out, or gives it empty, records each such tier on demand, and one that gives `false` in its place records nothing, as
 * {@link CameraCapabilitiesOptions.recording} sets out.
 *
 * A hub's recording of a sensor is served from that sensor's served tier: the best buffered tier it records of the sensor, or the best tier it records
 * of the sensor where none is buffered, the best being the one with the most pixels, the higher bitrate deciding between two of one size. A sensor with a
 * buffered tier therefore always serves from one, and its served tier is on demand only where every tier the camera records of it is. A recording served
 * from an on-demand tier opens at that tier's first decodable keyframe, the lead-up's first where the stream brings one, and carries that lead-up. A
 * recording served from a buffered tier opens at once on its camera buffer, and each tier it records on demand begins as its stream brings a keyframe.
 *
 * A camera records no two tiers of one quality of one sensor, and each tier it records costs its stream: each buffered tier's stream, on every sensor it
 * records, is kept running while recording is allowed, and each on-demand tier's stream is started at each recording open of its sensor, which, where the
 * served tier is on demand, falls inside the hub's wait for the recording's first picture. A plugin gives the use `'view'` to a tier the camera need not
 * record.
 *
 * Such a camera uploads each clip a hub commands from the streams of the tiers it records of the clip's sensor, the served tier's first, and the stream of
 * each tier it records carries the formats Apple's HomeKit Secure Video guide requires: HEVC video, at up to 3840x2160 and 24 or 30 frames per second, and
 * Opus audio captured at 16 or 24 kHz. The guide also gives target bitrates, and says the maximums should not be exceeded: 4K at 4500 kbps average and
 * 5000 maximum, 2K at 2800 and 3000, 1080p at 1700 and 1800.
 * Apple's service refuses a segment that is too large, and the rest of that clip is not uploaded. This testing shows 10 MB is the cap on a segment that
 * service takes, which is why the camera holds each segment under it: it cuts a segment at a keyframe before it reaches that cap, and a stretch from one
 * keyframe to the next that alone reaches the cap leaves as it stands, with a `segment-over-cap` problem on the camera's channel.
 *
 * @group Camera
 */
export interface CameraBufferRecordingOptions {
    /**
     * Whether the camera buffers the tiers it records, and how far back each recording reaches on a buffered tier before a hub asks for it, in milliseconds.
     * `true` buffers at 5000 milliseconds, and a whole number from 1 to 30000 buffers at that length. Left out, `false` or 0, the camera records each tier on
     * demand. The library keeps each buffered tier running while the user's switch allows recording and the camera is in service, and, where its served
     * tier is buffered, declines a hub's recording until the camera buffer holds this much of it. The library starts each tier on demand at a hub's recording
     * open, the served tier's first where it is one of them, and holds each while a recording is open or Motion Detected reads raised. A camera whose served
     * tier is on demand has about 11 seconds from a hub's open to its first picture before the hub closes the recording with the reason TIMEOUT. The camera
     * controller's constructor throws a `TypeError` for any other value: a negative number, a fraction, a number above 30000, `NaN`, and a value of any other type.
     */
    prebuffer?: boolean | number;
    /**
     * Whether the camera records a hub's recording, asked once for each open a hub makes, the camera in service and, where its served tier is buffered,
     * its camera buffer ready, before the library answers the hub's open, with what the `recording-started` event would carry, and answered on the spot. A
     * hub opens one recording for each sensor of a camera that records more than one, milliseconds apart, and the function is asked at each sensor's open,
     * the start naming its `sensorUUID`. It is asked before the stream of any tier the camera records on demand starts, which means a declined recording
     * wakes no such stream. `false` declines the recording, which the library refuses in its answer to the open as busy, raising no problem and no
     * recording event, and `true` records it.
     *
     * An `AbortSignal` records the recording until the signal aborts, and the library then ends each recording the signal answered and no other: its
     * segment in progress goes to the hub as its last fragment, and `recording-ended` tells of it with the outcome `'aborted'`. One signal answered for
     * several sensors' opens ends each of their recordings, and a plugin that ends one sensor's recording alone keeps a signal of its own for each
     * `sensorUUID`. The end comes in the microtask after `abort()`
     * returns, never inside it. A signal that has aborted already declines the recording as `false` does, and one that aborts after the hub's open is
     * answered but before `recording-started` has reached every listener ends the recording as it starts, before any video is sent. A signal that has
     * aborted declines every later open it answers, with no problem raised: the signal of a plugin's own event ends the open recording as the event ends
     * and declines the open a hub makes after it with the same answer, and a plugin that ends one recording and records the next answers a new signal at
     * each open, one signal for each recording ending that recording alone. The library reads nothing of the signal's reason. This is the one signal a
     * plugin hands the library, where each of the camera's other signals goes from the library to the plugin. `AbortSignal.timeout` bounds a recording's
     * length, and `AbortSignal.any` joins that bound to the plugin's own event.
     *
     * Ending a recording departs from the HomeKit Accessory Protocol specification, which has the accessory keep recording for as long as the hub's data
     * stream session is active (section 10.6.3). A hub keeps everything the recording sent, its last fragment among it, and does not take the end as the end
     * of its event: in testing it left the stream open, which the library closes itself once its close wait has passed, finalized the clip, and with Motion
     * Detected still raised asked for another recording about 19 seconds after the end, once, which a signal that has aborted declines. With Motion Detected
     * cleared as the recording ended it asked for none. The signal writes nothing to Motion Detected, and a plugin clears it with the end.
     *
     * Any other answer, a promise among them, records the recording with a `plugin-failure` problem on the camera's channel once for each configuration of
     * the camera, and a throw records it with one at each call, each printed where nothing subscribes to that channel. Whatever the answer, a recording
     * whose call stopped the recorder is refused the same way as one answered `false`: the camera left service, even for a moment, the function stating its
     * source away or unpublishing its accessory, recording was turned off, the camera was switched off or manually disabled, or the camera was reset or
     * removed. The camera controller's constructor throws a `TypeError` for a value that is not a function.
     */
    shouldRecord?: (start: CameraRecordingStart) => boolean | AbortSignal;
}
/**
 * The options of a camera controller, in the form the camera capabilities block decides: a camera with the block takes
 * {@link CameraControllerCapabilitiesOptions}, streams through the block's multi-tier and WebRTC services and records from its camera buffer unless the
 * block's `recording` is `false`, and a
 * camera without it takes {@link CameraControllerLegacyOptions}, streams through its legacy stream management and records through a plugin's recording
 * delegate when it gives the top-level `recording` option. The types refuse a member of the other form, and so does the camera controller's constructor.
 *
 * @group Camera
 */
export type CameraControllerOptions = CameraControllerLegacyOptions | CameraControllerCapabilitiesOptions;
/**
 * What a plugin states of its camera's source through {@link CameraController.updateSourceState}, for the camera as a whole: `available`, the source
 * reachable; `away`, the source unreachable, which takes the camera out of service until the plugin states it available; and `recovering`, the source
 * reconnecting, which holds every running tier through the reconnect for up to 30 seconds, and which stated while the camera is away means available.
 *
 * @group Camera
 */
export type CameraSourceState = 'available' | 'recovering' | 'away';
/**
 * The sensors a camera controller creates and maintains, or adopts from the plugin, beside the camera's streams.
 *
 * You may either specify and provide the desired {@link Service}s or specify their creation and maintenance using a `boolean` flag.
 * In this case the controller will create and maintain the service for you.
 * Otherwise, when you supply an already created instance of the {@link Service}, you are responsible yourself to manage the service
 * (e.g. creating, restoring, adding to the accessory, ...).
 *
 * The services can be accessed through the documented property after the call to {@link Accessory.configureController} has returned.
 *
 * The camera owns every motion and occupancy link on its recording service. At every start it links the sensors stated here to that service and unlinks any
 * other motion or occupancy sensor from it, one a plugin linked there by hand among them. A sensor of the plugin's own stays on its accessory once unlinked. A
 * motion sensor that should start recordings is stated here.
 *
 * @group Camera
 */
export interface CameraSensorOptions {
    /**
     * Define if a {@link Service.MotionSensor} should be created/associated with the controller.
     *
     * You may access the created service via the {@link CameraController.motionService} property to configure listeners.
     *
     * ## HomeKit Secure Video:
     *
     * If supplied, this sensor will be used as a {@link EventTriggerOption.MOTION} trigger, which the legacy recording options' supported configuration
     * advertises. A camera that gives no such options advertises no trigger.
     * The characteristic {@link Characteristic.StatusActive} will be added, which is used to enable or disable the sensor.
     *
     * On a camera with the camera capabilities block the controller also adds {@link Characteristic.ContributingSensors} and
     * {@link Characteristic.MotionEnabled} to the sensor. The plugin reports motion by writing the sensor's {@link Characteristic.MotionDetected}, the one
     * supported way as on a camera without the block, through `updateValue`, `setValue`, `sendEventNotification`, the service's `updateCharacteristic` or
     * `setCharacteristic`, or a read handler's answer, or through {@link CameraController.updateMotionDetected} where it names the video sensors that saw
     * the motion. The library reports Motion Enabled, clears standing motion as Motion Enabled turns off and holds back the motion any of them writes while Motion Enabled
     * is off, which means that motion is never stored and never sent to a hub. A plugin keeps the Motion Enabled the controller adds, because one
     * it replaces with a fresh characteristic becomes the switch's source at that characteristic's value, with no `operating-mode-change` event. The
     * controller added Contributing Sensors and Motion Enabled when the camera ran with the block, and it removes them from any motion sensor, a plugin's
     * own among them, when the camera returns without the block at a restart or a replacement.
     *
     * The controller takes this sensor once, as it is configured, and follows no sensor removed from its accessory or added in its place. A plugin
     * keeps the sensor it gave for the controller's life. On a camera with the block the same holds for the sensor's
     * {@link Characteristic.MotionDetected}: one a plugin puts in its place carries neither the library's motion listener nor the Motion Enabled guard,
     * and one stripped of its listeners keeps the guard alone.
     *
     * A camera with the camera capabilities block that records needs this sensor, since a hub starts its recordings at motion, which is why the camera
     * controller's constructor throws a `TypeError` for such a camera whose `motion` is missing or `false`, unless the camera is a doorbell, whose press
     * starts them. A camera with the block whose own `recording` option is `false` needs none.
     */
    motion?: Service | boolean;
    /**
     * Define if a {@link Service.OccupancySensor} should be created/associated with the controller.
     *
     * You may access the created service via the {@link CameraController.occupancyService} property to configure listeners.
     *
     * ## HomeKit Secure Video:
     *
     * The characteristic {@link Characteristic.StatusActive} will be added, which is used to enable or disable the sensor.
     *
     * The controller takes this sensor once, as it is configured, as it takes the motion sensor, and follows no sensor removed from its accessory or
     * added in its place.
     */
    occupancy?: Service | boolean;
}
/**
 * The options of a camera without the camera capabilities block, which streams through its legacy stream management and records through a plugin's
 * recording delegate when it gives the top-level `recording` option. The camera controller's constructor throws a `TypeError` for a missing `delegate`
 * or `streamingOptions`.
 *
 * @group Camera
 */
export interface CameraControllerLegacyOptions {
    /**
     * Amount of parallel camera streams the accessory is capable of running.
     * According to the official HAP specification, non SecureVideo cameras have a minimum required amount of 2 (but 1 is also fine).
     * Secure Video cameras just expose 1 stream.
     *
     * Default value: 1
     */
    cameraStreamCount?: number;
    /**
     * Delegate which handles the actual RTP/RTCP video/audio streaming and Snapshot requests.
     */
    delegate: CameraStreamingDelegate;
    /**
     * Options regarding video/audio streaming
     */
    streamingOptions: CameraStreamingOptions;
    /**
     * When supplying this option, it will enable support for HomeKit Secure Video.
     * This will create the {@link Service.CameraRecordingManagement}, {@link Service.CameraOperatingMode}
     * and {@link Service.DataStreamTransportManagement} services.
     *
     * NOTE: The controller only initializes the required characteristics for the {@link Service.CameraOperatingMode}.
     *   You may add optional characteristics, if required, by accessing the service directly `CameraController.recordingManagement.operatingModeService`.
     *
     * A camera with the camera capabilities block takes no such option: it records from its camera buffer with these services, or records nothing and
     * publishes none of them, as the block's own `recording` option sets out. The camera controller's constructor throws a `TypeError` for this option
     * given beside the block, whatever its value, and for this option without its legacy recording options.
     */
    recording?: {
        /**
         * Options regarding Recordings (Secure Video): the legacy recording configurations the camera offers for a HomeKit controller to select. The camera
         * records through them alone, and its controller's constructor throws a `TypeError` when they are missing.
         */
        options: CameraRecordingOptions;
        /**
         * Delegate which handles the audio/video recording data streaming on motion.
         */
        delegate: CameraRecordingDelegate;
    };
    /**
     * This config section configures optional sensors for the camera.
     * It e.g. may be used to set up a {@link EventTriggerOption.MOTION} trigger when configuring Secure Video.
     */
    sensors?: CameraSensorOptions;
    /**
     * A camera without the camera capabilities block takes none, and the types refuse it here.
     */
    cameraCapabilities?: never;
}
/**
 * The options of a camera with the camera capabilities block, which streams through the block's multi-tier and WebRTC services and records from its camera
 * buffer unless the block's `recording` is `false`. The camera controller's constructor throws a `TypeError` for a top-level `recording`, whatever its
 * value, `delegate`, `streamingOptions` or `cameraStreamCount` given beside the block, and for a camera with the block that records whose `sensors.motion`
 * is missing or `false`, unless the camera is a doorbell.
 *
 * Such a camera reports through Node's diagnostics channels. Each of its problems, a failure of the plugin's code or of the library's own among them, is a
 * {@link CameraProblem} published on the camera's channel, which a plugin hears through {@link onCameraProblem} and a tool through the channel
 * {@link cameraProblemsChannel} names, each by the UUID of the camera's accessory. Where that channel has no subscriber, the library prints the problem's
 * sentence at its level, opened by the camera's name in brackets, or bare while the camera holds no accessory yet. A problem raised while the camera
 * restores its saved state before its accessory hands it a context is held and reported once that context arrives, or bare at the end of that step where
 * none arrives. Every other line of its own is a debug event on the channel named exactly as its debug name, `HAP-NodeJS:Camera:Tier` among them, which
 * every camera shares: each event carries `accessoryUUID`, absent while the camera holds no accessory, `kind` and `sentence` by promise, and every field of
 * these events is promised too: `recording-ended` on `HAP-NodeJS:Camera:BufferRecorder` carries `dropped`, `outcome`, `seconds`, `segments`, `sensorUUID`,
 * `streamId` and `tierIds`, its `seconds` the length of the video in the segments it counts, the prebuffer among them where the camera keeps one, and
 * `reason`, the reason a hub named as it closed the recording, present only where a hub's close ended it, and `clip-finalized` on
 * `HAP-NodeJS:Camera:CMAFRecording` carries `clipID`, `seconds` and `segments`, its `seconds` the durations its media playlist states for the segments it
 * uploaded, summed. A sentence's wording is never a promise, and every other event's kind and details are free to change in any release. The library
 * prints each event's sentence under the debug name it is published on, where the DEBUG setting named that name as the library loaded. A subscriber on
 * such a channel is called inside the library's own work as each event is published, as {@link cameraProblemsChannel} states of a camera's problems
 * channel: it must not call back into the camera, and a throw from it is an uncaught exception, which ends a Homebridge bridge. The recording
 * management's lines that every camera writes, a recording stream's and those under `HAP-NodeJS:HKSV` among them, reach the console and the debug
 * package as a camera without the block writes them.
 *
 * @group Camera
 */
export interface CameraControllerCapabilitiesOptions {
    /**
     * The camera's Camera Capabilities feature set, which a hub discovers through the {@link Service.CameraCapabilities} service. A camera with it records
     * from its camera buffer, as the block's own `recording` option sets out, and is advertised with its recording services, the
     * {@link Service.CameraBufferManagement}, {@link Service.CameraKeyManagement} and {@link Service.CameraClientCertificateManagement} services among them,
     * through which a hub provisions the camera and commands the uploads of the recordings it serves, unless that option is `false`, which records nothing
     * and publishes none of them.
     */
    cameraCapabilities: CameraCapabilitiesOptions;
    /**
     * The camera's sensors, its motion sensor among them, which a camera with the block that records needs unless it is a doorbell.
     */
    sensors?: CameraSensorOptions;
    cameraStreamCount?: never;
    delegate?: never;
    streamingOptions?: never;
    recording?: never;
}
/**
 * The camera capabilities block: the camera's video sensors, its multi-tier streaming, its snapshot function and its WebRTC, minimums and recording
 * settings, from which the library builds every service and value of the camera's Camera Capabilities feature set.
 *
 * @group Camera
 */
export interface CameraCapabilitiesOptions {
    /**
     * The camera's video sensors, each stated once as an entry the library derives the sensor's Camera Capabilities, its stream services and its zones
     * service from, every value only the library chooses filled in. The camera lists them in this order, the first labelled Primary and the rest Generic,
     * in Camera Capabilities and in its stream services alike. A controller on iOS 27.3 shows every sensor, opens each one's streams at a view and lets the
     * viewer change between them, starting with the first.
     *
     * The camera controller's constructor throws a `TypeError`, naming the member and the sensor or the tier, for a `videoSensors` that is not an array or
     * is empty, an entry that is not an object, naming its index in this list, a sensor UUID that is not a UUID or that two sensors share, either naming
     * the sensor's index in this list, a sensor whose `tiers` is missing or empty, a sensor without `audio` or without `audio.bitrate`, an `audio.source`
     * that is neither `'shared'` nor `'tier'`, a sensor without `dimensions`, a `motionZones` that is not a function, an `intent` that is not a sensor
     * intent, a tier that is not an object, naming its index in `tiers`, two tiers of one sensor sharing an `id`, a `quality` that is not a video quality, a
     * `keepRunning` that is not a boolean, a `use` that is not `'view'`, `'record'` or `'both'`, a `recordOnDemand` that is not a boolean, a `keepRunning`
     * on a tier whose use is `'record'`, a `recordOnDemand` on a tier whose use is `'view'`, a `peakBitrate` below its `bitrate`, a sensor whose every
     * tier's use is `'record'`, tiers the stream tier codec cannot encode, then, where the camera records, once the `recording` option's prebuffer is read,
     * two tiers of one sensor the camera records of one quality and a camera whose every tier on every sensor has the use `'view'`, and last a
     * configuration Camera Capabilities cannot encode.
     *
     * @example
     * A camera of one sensor, whose best tier runs while the user's switch allows streaming and the camera is in service, its accessory published and its
     * source not stated away, which records its two best tiers and offers its least to viewers alone, whose zones go to the plugin's detector, and whose
     * motion sensor the controller creates:
     *
     * ```ts
     * const camera = new hap.CameraController({
     *   cameraCapabilities: {
     *     snapshot: async (request, signal): Promise<Buffer> => await device.snapshot(request, { signal }),
     *     streaming: { delegate },
     *     videoSensors: [{
     *       audio: { bitrate: 24 },
     *       dimensions: { height: 2160, width: 3840 },
     *       intent: hap.CameraSensorIntent.MAIN,
     *       motionZones: async (zones, reason, signal): Promise<void> => detector.setZones(zones, { signal }),
     *       tiers: [
     *         { bitrate: 4500, frameRate: 30, height: 2160, id: 1, keepRunning: true, quality: hap.CameraVideoQuality.HIGH, width: 3840 },
     *         { bitrate: 768, frameRate: 30, height: 720, id: 2, quality: hap.CameraVideoQuality.MEDIUM, width: 1280 },
     *         { bitrate: 180, frameRate: 15, height: 360, id: 3, quality: hap.CameraVideoQuality.LOW, use: 'view', width: 640 },
     *       ],
     *       uuid: hap.uuid.generate(device.mac),
     *     }],
     *   },
     *   sensors: { motion: true },
     * })
     * ```
     */
    videoSensors: CameraVideoSensor[];
    /**
     * The camera's multi-tier streaming: the one delegate every sensor's tiers report their demand to, and the bound on each sensor's sessions. The camera
     * controller's constructor throws a `TypeError` for a `streaming` that is not an object, a delegate without a `tierDemandStarted` function and a
     * `maxSessions` that is not a positive integer.
     */
    streaming: MultiTierStreamingOptions;
    /**
     * The camera's snapshots: called for each snapshot a hub asks that the library lets through, over the data stream or a resource request, for the video
     * sensor a hub's open over the data stream names, or the camera's first where the open names none or a sensor the camera does not list and for every
     * resource request, and handed the request's size and reason, that sensor's UUID and what {@link CameraController.latestKeyframe} answers for it. The
     * library refuses a snapshot without calling the function while streaming is not allowed, with HomeKit Camera Active off, the global Streaming Enabled
     * off or the camera manually disabled, answering a resource request with HAP status -70412 and the data stream with the reason Not Allowed. It refuses
     * an event snapshot while Event Snapshots Active is off, a periodic one while Periodic Snapshots Active is off and one naming no reason while either is
     * off, each as it refuses one while streaming is not allowed. While the camera is out of service, its accessory not published or its source stated away,
     * it refuses a snapshot without calling the function as well, answering a resource request with HAP status -70402, the communication failure, and the
     * data stream with the reason Busy. A request of any size but a positive whole number of pixels each way is refused without the call too. The function
     * answers a promise of the JPEG picture at the asked size. A throw, a rejection and an answer that is no `Buffer` of at least one octet each fail the
     * snapshot with one `plugin-failure` problem on the camera's channel, printed where nothing subscribes, and a rejection that follows the library's own
     * abort of the signal raises none.
     *
     * The signal is aborted at the snapshot's bound of 25 seconds, when whoever asked is gone and at the camera's removal, and at no other moment, which means a
     * factory reset aborts none and neither does anything after the snapshot is answered. A function that has not answered at 8 seconds raises a
     * `plugin-failure` problem and one that has not answered at the bound raises a second, where the library warns at each for a legacy handler. A listener
     * on the signal runs outside the library's guard: a throw from it is an uncaught exception that ends the process. A child process started with
     * the signal raises an error when the signal aborts, which ends the process where the plugin listens for no `error` on that child process, and a write
     * still going to that child's input then fails with an error on the input, which ends the process where the plugin listens for none there. The camera
     * controller's constructor throws a `TypeError` for a `snapshot` that is not a function.
     *
     * @example
     * A snapshot decoded from the newest keyframe where the library hands one, and fetched from the camera where it does not:
     *
     * ```ts
     * snapshot: async ({ height, keyframe, width }, signal): Promise<Buffer> => {
     *   if (!keyframe) {
     *     return await device.fetchSnapshot({ height, signal, width })
     *   }
     *
     *   // The child is started with the signal, and an abort ends it with an error, which the wait on its close takes as its rejection.
     *   const ffmpeg = spawn('ffmpeg', ['-i', 'pipe:0', '-frames:v', '1', '-s', `${width}x${height}`, '-f', 'mjpeg', 'pipe:1'], { signal })
     *   const chunks: Buffer[] = []
     *
     *   ffmpeg.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
     *   // An abort can fail a write still going to the child's input, and an error there ends the process unless a listener hears it.
     *   ffmpeg.stdin.on('error', () => undefined)
     *   ffmpeg.stdin.end(keyframe.movie)
     *   await once(ffmpeg, 'close')
     *
     *   return Buffer.concat(chunks)
     * },
     * ```
     */
    snapshot: (request: CameraSnapshotRequest, signal: AbortSignal) => Promise<Buffer>;
    /**
     * The WebRTC settings of the camera, which always answers views from away: the library's own engine answers each video sensor's Camera WebRTC Stream
     * Management service from that sensor's tiers in `videoSensors`, and this member holds that streaming's settings alone, `maxSessions` and `voice`.
     * `maxSessions` bounds the sessions each service holds. `voice` chooses which of a viewer's two voice streams a view from away writes to that viewer's
     * talkback sink. Under `'automatic'`, the default, a viewer's better stream plays while it keeps pace with its dependable one and, once it has fallen
     * behind, again after it has kept pace for a second, each change falling between packets so nothing is played twice. Under `'dependable'` the
     * dependable stream alone plays. The debug name `HAP-NodeJS:Camera:WebRTC:werift`, listed by itself in the debug setting, turns on the output of
     * werift, the WebRTC stack the engine is built on, which carries network addresses, the ICE passwords of both ends of a connection and the DTLS record
     * layer's write keys and nonces, and a wider pattern that covers that name, `HAP-NodeJS:*` and `*` among them, leaves it off. The camera controller's
     * constructor throws a `TypeError` for a `maxSessions` that is not an integer from 1 to 255 and for a `voice` that is neither value, and reads a
     * `maxSessions` below six as a minimum of the specification, as `strict` says.
     */
    webrtc?: WebRTCStreamingOptions;
    /**
     * Whether a configuration below the specification's minimums throws a `TypeError` from the constructor rather than writing a debug event, each read
     * once every refusal of the options has passed: a `maxSessions` below five, a WebRTC `maxSessions` below six, fewer than three video tiers offered to
     * viewers, audio other than a 20 ms packet time and one channel, a Highest tier offered without both a 4K and a 2K tier offered, and a bitrate above
     * its resolution's maximum, a tier the camera records and offers to no viewer among them. Under it the first minimum's sentence is thrown, and
     * otherwise each is a debug event under the debug name `HAP-NodeJS:Camera:Controller`. While the camera runs, a tier's stream that runs past twice its
     * tier's peak over the stretch a view opens on, read over a second at least, raises one `stream-fault` problem on the camera's channel for its demand
     * under it, printed where nothing subscribes and naming the stretch's rate and the peak, and one debug event under the name `HAP-NodeJS:Camera:Tier`
     * otherwise. The check reads a view's opening alone, which a tier whose use is `'record'` never has. Defaults to `false`.
     */
    strict?: boolean;
    /**
     * The camera's recording from its camera buffer, in which the library builds every recording and the plugin builds no clip. The library holds each
     * tier the camera records itself, through the multi-tier streaming delegate's `tierDemandStarted`, keeps its recent samples, and builds and serves each
     * recording a hub asks for from the served tier's, its picture and, where Recording Audio Active is on as the recording opens, its sound: each buffered
     * tier while the user's switch allows recording and the camera is in service, its accessory published and its source not stated away, and each tier on
     * demand from a hub's recording open while a recording is open or Motion Detected reads raised. Recording Audio Active turned off during a recording
     * ends that recording's sound at once and for the rest of it, even where it is turned on again. Turned on, it takes effect at the next recording, and a
     * recording on demand still waiting for its first picture takes the setting as it reads then. A recording asked for while the camera is out of
     * service, or where the served tier is buffered before its camera buffer holds the prebuffer, is declined, and so is one its `shouldRecord` answers
     * false or with a signal that has aborted, or whose call stopped the recorder, each decided once before the hub's open is answered and refused in that
     * answer as busy. One its `shouldRecord` answers with an `AbortSignal` ends as that signal aborts. The controller tells of each recording through the
     * `recording-started` and `recording-ended` events, and raises the problems of each held tier and its buffer on the camera's channel. The camera
     * controller's constructor throws a `TypeError` for a `recording` that is neither `false` nor an object, for a member its own documentation names and
     * for tiers' uses that do not fit a camera that records, as {@link CameraVideoTierOptions.use} sets out.
     *
     * `false` records nothing. The camera publishes none of its recording services, Camera Recording Management, Camera Operating Mode, Data Stream
     * Transport Management, Camera Buffer Management, Camera Key Management and Camera Client Certificate Management, and everything else as a camera that
     * records does: its sensors' stream services, its motion zones where a sensor states them, its microphone and speaker. It settles the use of every tier
     * `'view'` but that of a tier whose use is `'record'`, which it uses for nothing, telling of each such tier once with a `tier-unused` debug event under
     * `HAP-NodeJS:Camera:Controller`, written before the minimums are read. It holds only the tiers marked `keepRunning`, takes a shared sound from each
     * sensor's best offered tier, raises no recording event or recording problem and needs no motion sensor, its sensors' Status Active following HomeKit
     * Camera Active on its global service. At its start it clears its stored upload credentials, keeping its number marks, as a camera without the block
     * does. A restart that moves a paired camera between `false` and recording removes or adds the recording services and raises the configuration number
     * once, and a camera that returns to recording reads recording off, and its certificate as needing an update, until a hub writes each.
     */
    recording?: CameraBufferRecordingOptions | false;
}
/**
 * @group Camera
 */
export type SnapshotRequestCallback = (error?: Error | HAPStatus, buffer?: Buffer) => void;
/**
 * @group Camera
 */
export type PrepareStreamCallback = (error?: Error, response?: PrepareStreamResponse) => void;
/**
 * @group Camera
 */
export type StreamRequestCallback = (error?: Error) => void;
export { ResourceRequestReason } from '../camera/StreamingOptions.js';
/**
 * @group Camera
 */
export interface CameraStreamingDelegate {
    /**
     * This method is called when a HomeKit controller requests a snapshot image for the given camera.
     * The handler must respect the desired image height and width given in the {@link SnapshotRequest}.
     * The returned Buffer (via the callback) must be encoded in jpeg.
     *
     * HAP-NodeJS warns of a handler that has not answered after 8 seconds and fails its snapshot after 25 seconds. A handler that throws, or an async
     * handler whose returned promise rejects before it calls back, fails its snapshot at once.
     *
     * @param request - Request containing image size.
     * @param callback - Callback supplied with the resulting Buffer
     */
    handleSnapshotRequest(request: SnapshotRequest, callback: SnapshotRequestCallback): void;
    /**
     * This method is called when a HomeKit controller asks the camera to prepare a stream. The handler answers through the callback with its stream's
     * ports, SSRCs and keys, or with an error.
     *
     * HAP-NodeJS waits for the callback until the controller's write has timed out, 9 seconds after the write, and then ends the session and calls
     * {@link handleStreamRequest} with a STOP for it. A callback after that is still accepted, and a success is followed by a STOP for its session. A
     * handler that throws, or an async handler whose returned promise rejects before it calls back, fails its prepare at once.
     *
     * @param request - Request containing the controller's addresses, ports and keys.
     * @param callback - Callback supplied with the prepared stream, or with an error.
     */
    prepareStream(request: PrepareStreamRequest, callback: PrepareStreamCallback): void;
    /**
     * This method is called when a HomeKit controller starts, reconfigures or ends a prepared stream, and with a STOP whenever HAP-NodeJS ends a session.
     *
     * A handler that throws, or an async handler whose returned promise rejects before it calls back, fails its request at once. At a start or a
     * reconfigure, HAP-NodeJS then ends the session with a STOP.
     *
     * @param request - The start, reconfigure or stop request.
     * @param callback - Callback answering the request, with an error where it failed.
     */
    handleStreamRequest(request: StreamingRequest, callback: StreamRequestCallback): void;
}
/**
 * A `CameraRecordingDelegate` is responsible for handling recordings of a HomeKit Secure Video camera.
 *
 * It is responsible for maintaining the prebuffer (see {@link CameraRecordingOptions.prebufferLength}),
 * once recording was activated (see {@link updateRecordingActive}).
 *
 * Before recording is considered enabled two things must happen:
 * - Recording must be enabled by the user. Signaled through {@link updateRecordingActive}.
 * - Recording configurations must be selected by a HomeKit controller through {@link updateRecordingConfiguration}.
 *
 * A camera records one way, decided by whether it gives the camera capabilities block, and each way needs something different from your plugin.
 *
 * 1. A camera without the camera capabilities block, which gives the top-level `recording` option: its legacy recording options and this delegate.
 *    The home hub picks a recording format from your options. The library tells your plugin which format, through
 *    {@link updateRecordingConfiguration}. The hub stores the recording.
 *
 * 2. A camera with the camera capabilities block, which takes no top-level `recording` option and has no recording delegate.
 *    The library records from its camera buffer, unless the block's own `recording` option is `false`, which records nothing, and your plugin builds
 *    no clip. Your plugin hands each video tier one fragmented MP4 stream of HEVC,
 *    with Opus in every tier's stream, or in the sound's tier's alone where the sensor's audio states its `source` `'shared'`, through the `TierStream`
 *    its multi-tier streaming delegate's `tierDemandStarted` is given.
 *    The library holds each tier the camera records itself and keeps its recent samples, each buffered tier while the user's switch allows recording
 *    and the camera is in service, its accessory published and its source not stated away, and each tier on demand from a hub's recording open. It
 *    builds every recording a hub asks for from the served tier's: the picture, and the sound where Recording Audio Active is on as the recording opens.
 *    Recording Audio Active turned off during a recording ends that recording's sound at once and for the rest of it, even where it is turned on again,
 *    and turned on it takes effect at the next recording.
 *    The tiers recorded are those whose use is `'both'` or `'record'`, on every sensor, every tier that states no use among them, and a sensor every one
 *    of whose tiers has the use `'view'` is viewed alone. A hub opens one recording for each sensor of a camera of more than one, and the camera records
 *    each sensor's under its own recording. The block's own `recording` option's `prebuffer` says whether the camera buffers them:
 *    `true` at 5000 milliseconds, or a whole number up to 30000, and the camera records on demand where it states none. A tier that states
 *    `recordOnDemand` true is on demand whatever the prebuffer. Each sensor's served tier is its best buffered recorded tier, or its best recorded tier
 *    where none is buffered, a tier no viewer is offered among them. {@link CameraBufferRecordingOptions} states the formats Apple's guide requires of
 *    each recorded tier's stream, its bitrates and the cap on a segment.
 *    A recording a hub asks for while the camera is out of service, or where the served tier is buffered before its camera buffer holds the prebuffer, is
 *    declined, and so is one the option's `shouldRecord` answers false or with a signal that has aborted, or whose call stopped the recorder, each
 *    refused in the answer to the hub's open as busy. One it answers with an `AbortSignal` ends as that signal aborts.
 *    A clip a hub uploads from a recording finishes with what that recording served when the camera's source is stated away.
 *    The controller tells your plugin of each recording through its `recording-started` and `recording-ended` events, and raises the problems of each
 *    held tier, its buffer and the recordings it serves on the camera's channel, which `onCameraProblem` subscribes to.
 *
 * A typical recording event scenario happens as follows:
 * - The camera is in idle mode, maintaining the prebuffer (the duration of the prebuffer depends on the selected {@link CameraRecordingConfiguration}).
 * - A recording event is triggered (e.g. motion or doorbell button press) and the camera signals it through
 *   the respective characteristics (e.g. {@link Characteristic.MotionDetected} or {@link Characteristic.ProgrammableSwitchEvent}).
 *   Further, the camera saves the content of the prebuffer and starts recording the video.
 *   The camera should continue to store the recording until it runs out of space.
 *   In any case the camera should preserve recordings which are nearest to the triggered event.
 *   A stored recording might be completely deleted if a stream request wasn't initiated for eight seconds.
 * - A HomeKit Controller will open a new recording session to download the next recording.
 *   This results in a call to {@link handleRecordingStreamRequest}.
 * - Once the recording event is finished the camera will reset the state accordingly
 *   (e.g. in the {@link Service.MotionSensor} or {@link Service.Doorbell} service).
 *   It will continue to send the remaining fragments of the currently ongoing recording stream request.
 * - The camera will either reach the end of the recording (and signal this via {@link RecordingPacket.isLast}. Also see {@link acknowledgeStream})
 *   or it will continue to stream until the HomeKit Controller closes
 *   the stream {@link closeRecordingStream} with reason {@link HDSProtocolSpecificErrorReason.NORMAL}.
 * - The camera goes back into idle mode.
 *
 * @group Camera
 */
export interface CameraRecordingDelegate {
    /**
     * A call to this method notifies the `CameraRecordingDelegate` about a change to the
     * `CameraRecordingManagement.Active` characteristic. This characteristic controls
     * if the camera should react to recording events.
     *
     * If recording is disabled the camera can stop maintaining its prebuffer.
     * If recording is enabled the camera should start recording into its prebuffer.
     *
     * A `CameraRecordingDelegate` should assume active to be `false` on startup.
     * HAP-NodeJS will persist the state of the `Active` characteristic across reboots
     * and will call {@link updateRecordingActive} accordingly on startup, if recording was previously enabled.
     *
     * NOTE: HAP-NodeJS cannot guarantee that a {@link CameraRecordingConfiguration} is present
     * when recording is activated (e.g. the selected configuration might be erased due to changes
     * in the supplied {@link CameraRecordingOptions}, but the camera is still `active`; or we can't otherwise
     * influence the order in which a HomeKit Controller might call those characteristics).
     * However, HAP-NodeJS guarantees that if there is a valid {@link CameraRecordingConfiguration},
     * {@link updateRecordingConfiguration} is called before {@link updateRecordingActive} (when enabling)
     * to avoid any unnecessary and potentially expensive reconfigurations.
     *
     * @param active - Specifies if recording is active or not.
     */
    updateRecordingActive(active: boolean): void;
    /**
     * A call to this method signals that the selected (by the HomeKit Controller)
     * recording configuration of the camera has changed.
     *
     * On startup the delegate should assume `configuration = undefined`.
     * HAP-NodeJS will persist the state of both across reboots and will call
     * {@link updateRecordingConfiguration} on startup if there is a **selected configuration** present.
     *
     * NOTE: An update to the recording configuration might happen while there is still a running
     * recording stream. The camera MUST continue to use the previous configuration for the
     * currently running stream and only apply the updated configuration to the next stream.
     *
     * @param configuration - The {@link CameraRecordingConfiguration}. Reconfigure your recording pipeline accordingly.
     * The parameter might be `undefined` when the selected configuration became invalid. This typically only happens
     * e.g. due to a factory reset (when all pairings are removed). Disable the recording pipeline in such a case
     * even if recording is still enabled for the camera.
     */
    updateRecordingConfiguration(configuration: CameraRecordingConfiguration | undefined): void;
    /**
     * This method is called to stream the next recording event.
     * It is guaranteed that there is only ever one ongoing recording stream request at a time.
     *
     * When this method is called return the currently ongoing (or next in case of a potentially queued)
     * recording as an async iterable, an async generator being the usual form. Every value it yields represents a complete recording `packet`.
     * The first packet MUST always be the {@link PacketDataType.MEDIA_INITIALIZATION} packet.
     * Any following packet will transport the actual mp4 fragments in {@link PacketDataType.MEDIA_FRAGMENT} packets,
     * starting with the content of the prebuffer. Every {@link PacketDataType.MEDIA_FRAGMENT} starts with a key frame
     * and must not be longer than the specified duration set via the `CameraRecordingConfiguration.mediaContainerConfiguration.fragmentLength`
     * **selected** by the HomeKit Controller in {@link updateRecordingConfiguration}.
     *
     * NOTE: You MUST respect the value of {@link Characteristic.RecordingAudioActive} characteristic of the {@link Service.CameraRecordingManagement}
     *   service. When the characteristic is set to false you MUST NOT include audio in the mp4 fragments. You can access the characteristic via
     *   the `CameraController.recordingManagement.recordingManagementService` property. A change of it during a recording is told through the
     *   controller's `operating-mode-change` event, as the field `recordingAudioActive`.
     *
     * You might throw an error in this method if encountering a non-recoverable state.
     * You may throw a {@link HDSProtocolError} to manually define the {@link HDSProtocolSpecificErrorReason} for the `DATA_SEND` `CLOSE` event.
     *
     * There are three ways an ongoing recording stream can be closed:
     * - Closed by the Accessory: There are no further fragments to transmit. The delegate MUST signal this by setting {@link RecordingPacket.isLast}
     *   to `true`. HAP has the HomeKit Controller acknowledge this last fragment through {@link acknowledgeStream}, and hubs have been seen to send no
     *   acknowledgment: the stream then ends through {@link closeRecordingStream}, at the hub's close with the reason TIMEOUT or at the library's own close as
     *   cancelled once its close wait has passed.
     * - Closed by the HomeKit Controller (expectedly): After the event trigger has been reset, the accessory continues to stream fragments.
     *   At some point the HomeKit Controller will decide to shut down the stream by calling {@link closeRecordingStream} with a reason
     *   of {@link HDSProtocolSpecificErrorReason.NORMAL}.
     * - Closed by the HomeKit Controller (unexpectedly): A HomeKit Controller might at any point decide to close a recording stream
     *   if it encounters erroneous state. This is signaled by a call to {@link closeRecordingStream} with the respective reason.
     *
     * HAP-NodeJS takes one iterator from the async iterable and consumes it as `for await` does, and when a stream closes before the iterable ends it
     * closes that iterator through its optional `return` method, which an async generator answers by running its `finally` blocks.
     * Once a close of stream is signaled, the async iterable must end gracefully.
     *
     * For more information about async iterables you might have a look at:
     * https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/for-await...of
     *
     * NOTE: HAP-NodeJS guarantees that this method is only called with a valid selected {@link CameraRecordingConfiguration} on a camera that gives the
     * legacy recording options.
     *
     * NOTE: Don't rely on the streamId for unique identification. Two {@link DataStreamConnection}s might share the same identifier space.
     *
     * @param streamId - The streamId of the currently ongoing stream.
     * @param signal - An optional {@link AbortSignal} that is aborted when the recording stream is closed. Delegates can use this to interrupt pending async
     * operations (e.g. pacing delays) for immediate cleanup, rather than waiting for {@link closeRecordingStream} to be called. A listener on the signal runs
     * outside the library's guard: a throw from it is an uncaught exception that ends the process. A child process started with the signal raises an
     * error when the signal aborts, which ends the process where the plugin listens for no `error` on that child process.
     */
    handleRecordingStreamRequest(streamId: number, signal?: AbortSignal): AsyncIterable<RecordingPacket>;
    /**
     * This method is called once the HomeKit Controller acknowledges the `endOfStream`.
     * An `endOfStream` is sent by the accessory by setting {@link RecordingPacket.isLast} to `true` in the last packet yielded
     * by the async iterable {@link handleRecordingStreamRequest} answers.
     *
     * @param streamId - The streamId of the acknowledged stream.
     */
    acknowledgeStream?(streamId: number): void;
    /**
     * This method is called to notify the delegate that a recording stream started via {@link handleRecordingStreamRequest} was closed.
     *
     * The method is also called if an ongoing recording stream is closed gracefully (using {@link HDSProtocolSpecificErrorReason.NORMAL}).
     * In either case, the delegate should stop supplying further fragments to the recording stream.
     * The async iterable must end without yielding any further {@link RecordingPacket}s.
     * HAP-NodeJS won't send out any fragments from this point onwards.
     *
     * @param streamId - The streamId for which the close event was sent.
     * @param reason - The reason with which the stream was closed.
     * NOTE: This method is also called in case of a closed connection. This is encoded by setting the `reason` to undefined.
     */
    closeRecordingStream(streamId: number, reason: HDSProtocolSpecificErrorReason | undefined): void;
}
/**
 * @group Camera
 */
export interface CameraControllerServiceMap extends ControllerServiceMap {
    microphone?: Microphone;
    speaker?: Speaker;
    cameraEventRecordingManagement?: CameraRecordingManagement;
    cameraOperatingMode?: CameraOperatingMode;
    dataStreamTransportManagement?: DataStreamTransportManagement;
    motionService?: MotionSensor;
    occupancyService?: OccupancySensor;
    doorbell?: Doorbell;
}
/**
 * @group Camera
 */
export interface CameraControllerState {
    streamManagements: RTPStreamManagementState[];
    recordingManagement?: RecordingManagementState;
    /**
     * The operating mode, present while a characteristic projects a field of it or while the camera carries a restored slice that holds a field none of its
     * services projects. A state without it keeps the operating mode in {@link CameraControllerState.recordingManagement}, which `deserialize` reads instead.
     */
    operatingMode?: OperatingModeState;
    /**
     * Each video sensor's multi-tier stream state, keyed by its sensor UUID in lowercase: the state of every sensor the plugin supplies, written over the
     * record the last restore read. The state of a sensor missing from the plugin's inventory is kept untouched. Present while the camera supplies a sensor
     * or carries a restored record.
     */
    multiTierStreamManagements?: Record<string, MultiTierStreamManagementState>;
    /**
     * Each video sensor's WebRTC stream state, keyed by its sensor UUID in lowercase: the state of every sensor the plugin supplies a WebRTC stream service
     * for, written over the record the last restore read. The state of a sensor missing from the plugin's inventory is kept untouched. Present while the
     * camera supplies a WebRTC stream service or carries a restored record.
     */
    webRTCStreamManagements?: Record<string, WebRTCStreamManagementState>;
    /**
     * Each video sensor's motion zones state, keyed by its sensor UUID in lowercase: the state of every sensor the plugin lists for zones, written over the
     * record the last restore read. The state of a sensor missing from the plugin's list is kept untouched. Present while the camera supplies a zones
     * service or carries a restored record.
     */
    motionZonesManagements?: Record<string, MotionZonesManagementState>;
    /**
     * Whether the camera's Microphone is muted, which a camera with the camera capabilities block alone stores and restores. A run without the block
     * drops it.
     */
    microphoneMuted?: boolean;
    /**
     * Whether the camera's Speaker is muted, which a camera with the camera capabilities block alone stores where it has a Speaker and restores. A run
     * without the block drops it.
     */
    speakerMuted?: boolean;
}
/**
 * The events a camera controller emits, which a plugin reads through `api.hap`, as in `hap.CameraControllerEvents.RECORDING_STARTED`. A listener's
 * failure that an event names as a `plugin-failure` problem is published on the camera's channel and printed where nothing subscribes, as
 * {@link CameraControllerCapabilitiesOptions} states.
 *
 * @group Camera
 */
export declare enum CameraControllerEvents {
    /**
     *  Emitted when the mute state or the volume changed. The Apple Home App typically does not set those values
     *  except the mute state. When you adjust the volume in the Camera view it will reset the muted state if it was set previously.
     *  The value of volume has nothing to do with the volume slider in the Camera view of the Home app.
     *  On a camera with the camera capabilities block the library mutes the camera's live sound itself: a muted Microphone sends a view at home or from
     *  away no sound while a recording keeps its sound as Recording Audio Active says, and a listener has nothing to do for the mute.
     *  Each listener is called in turn and the library waits on none: a throw or a rejection is a `plugin-failure` problem on the channel of a camera with
     *  the camera capabilities block and is logged on any other camera, and the next listener is still called.
     */
    MICROPHONE_PROPERTIES_CHANGED = "microphone-change",
    /**
     * Emitted when the mute state or the volume changed. The Apple Home App typically does not set those values
     * except the mute state. When you unmute the device microphone it will reset the mute state if it was set previously.
     * On a camera with the camera capabilities block the library mutes talkback itself: a muted Speaker has the library write no talkback to a sink, and
     * a listener has nothing to do for the mute.
     * Each listener is called in turn and the library waits on none: a throw or a rejection is a `plugin-failure` problem on the channel of a camera with
     * the camera capabilities block and is logged on any other camera, and the next listener is still called.
     */
    SPEAKER_PROPERTIES_CHANGED = "speaker-change",
    /**
     * Emitted once for each change of an operating-mode field, whichever characteristic carried it, with the field, its value and the reason, after the
     * field's side effects. A write or an update that leaves the value as it stands emits nothing. A restore and a factory reset store every field first and
     * then emit once for each, unchanged ones among them, in the order they write the fields, while a characteristic's own change event arrives as each field
     * is stored, which is why a plugin reads the camera's whole state at this event. A field a listener writes to another value while a restore or a reset
     * emits stands, emitted by that write alone. A field written from a characteristic's own change listener while a restore or a reset still stores is
     * emitted at once, the camera's state part restored, and a field later in their order then takes their value and is emitted again. Plugins keep writing a
     * field through its characteristic. A change of `recordingAudioActive` during a recording is emitted as it happens: where it turns off, a camera with
     * the camera capabilities block has ended that recording's sound by then, and a recording delegate must include no audio in the fragments it yields from
     * then on. Each listener is called in turn and the library waits on none: a throw or a rejection is a `plugin-failure` problem on the channel of a camera
     * with the camera capabilities block and is logged on any other camera, the next listener is still called, and the write is answered as it stands.
     */
    OPERATING_MODE_CHANGED = "operating-mode-change",
    /**
     * Emitted once for each change of a video sensor's Camera Multi-Tier RTP Stream Management or Camera WebRTC Stream Management `StreamingEnabled`, with
     * a {@link StreamingEnabledChange} naming the sensor and whether the change is for views at home or from away, with its value and the reason, before the
     * state-change delegate. A write or an update that leaves the value as it stands emits nothing, and a restore and a factory reset emit the value they
     * write. Each listener is called in turn and the library waits on none: a throw or a rejection is a `plugin-failure` problem on the camera's channel and
     * the next listener is still called.
     */
    STREAMING_ENABLED_CHANGED = "streaming-enabled-change",
    /**
     * Emitted with a {@link CameraRecordingStart} as a camera that records from its camera buffer begins to serve a hub's recording, and never for a
     * recording it declines: at the hub's open, before any segment and before the stream of any tier it records on demand is asked for. Each listener
     * is called in turn and the library waits on none: a throw or a rejection is a `plugin-failure` problem on the camera's channel and the next listener
     * is still called.
     */
    RECORDING_STARTED = "recording-started",
    /**
     * Emitted once with a {@link CameraRecordingEnd} for each recording a `recording-started` event told of, as its end is decided and after that event
     * has reached every listener: an end decided inside a `recording-started` listener, a stop or a factory reset made there among them, is emitted as that
     * event returns. The end of a removal reaches its listeners before the controller drops them, which means one made inside a `recording-started`
     * listener is emitted at once, and the listeners of that event after the one that removes the camera hear the end first. Each listener is called in
     * turn and the library waits on none: a throw or a rejection is a `plugin-failure` problem on the camera's channel and the next listener is still
     * called.
     */
    RECORDING_ENDED = "recording-ended",
    /**
     * Emitted with a {@link CameraLiveView} as a live view of a camera with the camera capabilities block starts: a view at home as its session's Start is
     * answered with success, and a view from away as the hub's answer to its session's offer is accepted, whether or not its media connects after. Each
     * listener is called in turn and the library waits on none: a throw or a rejection is a `plugin-failure` problem on the camera's channel and the next
     * listener is still called.
     */
    LIVE_VIEW_STARTED = "live-view-started",
    /**
     * Emitted once with a {@link CameraLiveView} for each view a `live-view-started` event told of, naming the same view, as its session ends: the end of
     * a removal reaches its listeners before the controller drops them. Each listener is called in turn and the library waits on none: a throw or a rejection
     * is a `plugin-failure` problem on the camera's channel and the next listener is still called.
     */
    LIVE_VIEW_ENDED = "live-view-ended",
    /**
     * Emitted once with a {@link CameraSnapshotRefusal} for each snapshot a hub asks of a camera with the camera capabilities block that the library refuses
     * before its snapshot function is called, over the data stream and a resource request alike: while streaming is not allowed, while the user switched off
     * the kind of snapshot the request's reason names, while the camera is out of service, and for a width or a height that is not a positive whole number.
     * It is never emitted for a snapshot the library lets through, whatever the snapshot function then does. Each listener is called in turn and the library
     * waits on none: a throw or a rejection is a `plugin-failure` problem on the camera's channel and the next listener is still called.
     */
    SNAPSHOT_REFUSED = "snapshot-refused"
}
/**
 * A recording a camera serves from its camera buffer, as the `recording-started` event tells of it.
 *
 * @group Camera
 */
export interface CameraRecordingStart {
    /**
     * The video sensor recorded, in lowercase.
     */
    readonly sensorUUID: string;
    /**
     * The video tiers recorded, in the order their sensor lists them.
     */
    readonly tierIds: CameraRecordingTierIds;
    /**
     * The identifier of the hub's recording stream.
     */
    readonly streamId: number;
}
/**
 * How a recording from the camera buffer ended. At the camera's source stated away, a long gap, a changed description or the plugin's signal the
 * recording ends with its segment in progress closed as it stands, sent as its last fragment and marked as the end of the stream, and every other end
 * comes after its last whole segment.
 *
 * - `ended`: the hub acknowledged the recording's end or closed it normally.
 * - `cancelled`: the hub closed it as not allowed, or the camera ended it as recording stopped being allowed or the camera went out of service, at a
 *   factory reset, at the controller's removal or at its replacement. A close of the segment in progress that fails as the source is stated away still
 *   ends the recording `cancelled`, without that segment, its failure raised as a `library-failure` problem.
 * - `gap`: the served tier handed over no picture for the long-gap time of 10 seconds, or of 30 seconds from its source being stated reconnecting,
 *   the recording ending after its segment in progress.
 * - `failed`: a track the recording carries changed its codec description, the recording ending after its segment in progress, a ceiling of the camera
 *   buffer trimmed past the segment in progress, the recording ending after its last whole segment, the recorder failed as it read the camera buffer,
 *   the recording's packets waiting for the hub passed the camera's limit on recorded video, the hub closed the recording for any other reason, which
 *   {@link CameraRecordingEnd.reason} names, the library closed the recording's stream, its connection taking nothing for 12 seconds or the stream
 *   failing as it sent, or its connection closed, or a recording served from an on-demand tier still waited for its first keyframe 30 seconds after the
 *   hub's open. A close of the segment in progress that fails at a changed description still ends the recording `failed`, without that segment, its
 *   failure raised as a `library-failure` problem.
 * - `aborted`: the `AbortSignal` the plugin's `shouldRecord` answered aborted, the recording ending after its segment in progress, and with a close
 *   naming CANCELLED where it had sent no media segment.
 *
 * @group Camera
 */
export type CameraRecordingOutcome = 'ended' | 'cancelled' | 'gap' | 'failed' | 'aborted';
/**
 * The end of a recording from the camera buffer, as the `recording-ended` event tells of it.
 *
 * @group Camera
 */
export interface CameraRecordingEnd extends CameraRecordingStart {
    /**
     * How the recording ended.
     */
    readonly outcome: CameraRecordingOutcome;
    /**
     * The reason the hub named as it closed the recording, absent where its connection closed, the library ended it or the plugin's signal did. A hub's
     * close with the reason TIMEOUT of a recording still open also raises a `recording-timed-out` problem on the camera's channel.
     */
    readonly reason?: HDSProtocolSpecificErrorReason;
    /**
     * The media segments the recording sent, its initialization segment not counted.
     */
    readonly segments: number;
}
/**
 * A live view, as the `live-view-started` and `live-view-ended` events tell of it, told apart by `where`: a view at home, which a session of the video
 * sensor's Camera Multi-Tier RTP Stream Management streams from the one video tier its Start names, or a view from away, which a session of the sensor's
 * Camera WebRTC Stream Management streams from every video tier the sensor offers to viewers.
 *
 * @group Camera
 */
export type CameraLiveView = {
    /**
     * The video sensor viewed, in lowercase.
     */
    readonly sensorUUID: string;
    /**
     * The identifier of the view's session.
     */
    readonly sessionIdentifier: string;
} & ({
    /**
     * A view at home.
     */
    readonly where: 'home';
    /**
     * The video tier the view streams.
     */
    readonly tierId: number;
} | {
    /**
     * A view from away.
     */
    readonly where: 'away';
});
/**
 * A snapshot the library refused before the snapshot function was called, as the `snapshot-refused` event tells of it.
 *
 * @group Camera
 */
export interface CameraSnapshotRefusal {
    /**
     * Why the library refused the snapshot:
     *
     * - `not-allowed`: streaming is not allowed.
     * - `switched-off`: the user switched off the kind of snapshot the request's reason names.
     * - `out-of-service`: the camera is out of service.
     * - `size-refused`: the request names a width or a height that is not a positive whole number.
     */
    readonly cause: 'not-allowed' | 'out-of-service' | 'size-refused' | 'switched-off';
    /**
     * The reason the hub gave for the snapshot, as the snapshot function would have been handed it, absent where the hub gave none.
     */
    readonly reason?: ResourceRequestReason;
}
export declare interface CameraController {
    on(event: 'microphone-change', listener: (muted: boolean, volume: number) => void): this;
    on(event: 'speaker-change', listener: (muted: boolean, volume: number) => void): this;
    on(event: 'operating-mode-change', listener: (change: OperatingModeChange) => void): this;
    on(event: 'streaming-enabled-change', listener: (change: StreamingEnabledChange) => void): this;
    on(event: 'recording-started', listener: (start: CameraRecordingStart) => void): this;
    on(event: 'recording-ended', listener: (end: CameraRecordingEnd) => void): this;
    on(event: 'live-view-started', listener: (view: CameraLiveView) => void): this;
    on(event: 'live-view-ended', listener: (view: CameraLiveView) => void): this;
    on(event: 'snapshot-refused', listener: (refusal: CameraSnapshotRefusal) => void): this;
    emit(event: 'microphone-change', muted: boolean, volume: number): boolean;
    emit(event: 'speaker-change', muted: boolean, volume: number): boolean;
    emit(event: 'operating-mode-change', change: OperatingModeChange): boolean;
    emit(event: 'streaming-enabled-change', change: StreamingEnabledChange): boolean;
    emit(event: 'recording-started', start: CameraRecordingStart): boolean;
    emit(event: 'recording-ended', end: CameraRecordingEnd): boolean;
    emit(event: 'live-view-started', view: CameraLiveView): boolean;
    emit(event: 'live-view-ended', view: CameraLiveView): boolean;
    emit(event: 'snapshot-refused', refusal: CameraSnapshotRefusal): boolean;
}
/**
 * Everything needed to expose a HomeKit Camera.
 *
 * Its options are read as it is constructed. A camera whose options change while it runs is constructed again with the new options and handed to
 * {@link Accessory.replaceController}, which keeps its pairing, its services and the user's settings.
 *
 * @group Camera
 */
export declare class CameraController extends EventEmitter implements SerializableController<CameraControllerServiceMap, CameraControllerState> {
    private stateChangeDelegate?;
    /**
     * The legacy streaming of a camera without the camera capabilities block, kept for the controller's life: the plugin's streaming delegate and options,
     * and the count of its legacy streams. A camera with the block holds none, which is why every legacy read narrows on this one field.
     */
    private readonly legacy?;
    /**
     * The camera's {@link CameraRecordingOptions} and {@link CameraRecordingDelegate}, kept for the controller's life as the multi-tier options are. A
     * controller removed and configured again rebuilds the same recording services. They stay the plugin's own objects, because nothing validates them, and
     * the management built from them is {@link CameraController.recordingManagement}.
     */
    private readonly recording?;
    /**
     * The recording of a camera with the camera capabilities block, from its camera buffer, kept for the controller's life as the recording options are:
     * each recorded sensor, with its prebuffer and each recorded tier's, 0 for a tier on demand, its UUID in lowercase, its recorded tiers and its served
     * tier, and the plugin's shouldRecord, each validated and settled when the controller is constructed. It is absent for a camera that records nothing.
     */
    private readonly bufferRecording?;
    /**
     * The recorder of each sensor a camera that records from its camera buffer records, by the sensor's UUID in lowercase, in the sensors' order, made with
     * each configuration's recording management.
     */
    private readonly bufferRecorders;
    /**
     * The Motion Detected the camera's one motion listener was added to at the configure, which each recorder reads as its recording ends where the camera
     * records a tier on demand: absent on a camera without the library's motion sensor, a doorbell with the block and none among them, which reads as no
     * motion.
     */
    private recordedMotion?;
    /**
     * The keepers of a camera with the camera capabilities block, made at each configuration ahead of its recording management, one for each video tier the
     * library holds itself: every keeper; those of the tiers the camera records, whose recording reason its sensor's recorder drives, in that sensor's lists, each the
     * served tier's first where it stands in it: every recorded tier's, the buffered tiers' and the on-demand tiers'; and those of the tiers marked
     * `keepRunning`, which the controller raises while the user's switch allows streaming and the camera is in service, its accessory published and its
     * source not stated away.
     */
    private keepers;
    /**
     * The sensor option, kept for the controller's life as the recording options are. A controller removed and configured again rebuilds the same
     * sensors.
     */
    private readonly sensorOptions?;
    /**
     * The video sensor inventory the plugin supplies, validated when the controller is constructed.
     */
    private readonly sensorRegistry?;
    /**
     * The camera's multi-tier streaming: the plugin's delegate and session bound beside each sensor's tier set as the options boundary built it, `strict`
     * among what it carries, in the registry's order, which the constructor keeps for the controller's life. Every configuration builds its managements
     * from them, one after a removal included, and a later change to the plugin's entries never reaches one.
     */
    private readonly streaming?;
    /**
     * The snapshot function of a camera with the camera capabilities block, kept for the controller's life as the multi-tier options are, which every
     * snapshot of the camera calls.
     */
    private readonly snapshot?;
    /**
     * The controller of each call of the snapshot function whose fetch has not settled, which the controller's removal aborts. A fetch adds its call before
     * the function is called and takes it out as it settles, whichever way: nothing aborts a call's signal once its snapshot is answered or refused.
     */
    private readonly snapshotCalls;
    /**
     * The multi-tier stream record the last restore read, which `serialize` writes each management's state over. A sensor missing from the plugin's
     * inventory keeps its state.
     */
    private restoredMultiTierStreamManagements?;
    /**
     * The camera's WebRTC streaming, which every camera with the camera capabilities block holds, kept for the controller's life as the multi-tier options
     * are: the camera's one engine, which answers every sensor's WebRTC service from the stream tiers that service advertises and holds the voice setting,
     * and the bound the constructor validated, never the plugin's own object.
     */
    private readonly webrtc?;
    /**
     * The WebRTC stream record the last restore read, which `serialize` writes each management's state over. A sensor missing from the plugin's inventory
     * keeps its state.
     */
    private restoredWebRTCStreamManagements?;
    /**
     * The camera's motion zones, kept for the controller's life as the multi-tier options are: each zoned sensor's `motionZones` function by its UUID in
     * lowercase, taken apart from its entry as the camera was constructed. A later change to the plugin's entries reaches no configuration.
     */
    private readonly motionZones?;
    /**
     * The motion zones record the last restore read, which `serialize` writes each management's state over. A sensor missing from the plugin's list keeps
     * its state.
     */
    private restoredMotionZonesManagements?;
    private readonly legacyMode;
    /**
     * @private
     */
    streamManagements: RTPStreamManagement[];
    /**
     * The {@link RecordingManagement} which is responsible for handling HomeKit Secure Video.
     * This property is present on a camera that records, one that gives the `recording` option or the camera capabilities block whose own `recording`
     * option is not `false`, and its `options` read undefined on a camera with the block, which records from its camera buffer.
     */
    recordingManagement?: RecordingManagement;
    /**
     * Each video sensor's multi-tier stream management, keyed by its sensor UUID in lowercase, in the registry's order.
     */
    private readonly multiTierStreamManagements;
    /**
     * Each video sensor's tier table, keyed by its sensor UUID in lowercase, as its multi-tier management takes it. The WebRTC engine joins a sensor's tiers
     * through it for a view from away, each keeper holds its tier through it, and each sensor's recorder reads its served tier's camera buffer through it.
     */
    private readonly tierTables;
    /**
     * Each video sensor's WebRTC stream management, keyed by its sensor UUID in lowercase, in the registry's order.
     */
    private readonly webRTCStreamManagements;
    /**
     * Each listed video sensor's motion zones management, keyed by its sensor UUID in lowercase, in the registry's order.
     */
    private readonly motionZonesManagements;
    /**
     * The recordings a camera with the camera capabilities block serves, one feed per configuration, which its recording stream adds to and its clips upload
     * from.
     */
    private servedRecordings?;
    /**
     * The HKSV3 recording management of a camera with the camera capabilities block. It is built and dropped with the policy it subscribes, and it is reset
     * before the feed at every reset and dropped before it at every removal, the order the camera's lifecycle keeps.
     */
    private cmafRecordingManagement?;
    /**
     * Every part the controller creates or adopts and releases at its removal, released in reverse order. The policy is registered first: it is
     * released last, after every part that queries it.
     */
    private ownership;
    /**
     * The owner of the operating mode, which every gate queries. A removed controller disposes it and starts over with a new one.
     */
    private operatingMode;
    private microphoneService?;
    private speakerService?;
    private microphoneMuted;
    private microphoneVolume;
    private speakerMuted;
    private speakerVolume;
    motionService?: MotionSensor;
    private motionServiceExternallySupplied;
    /**
     * The owner of the motion sensor's Contributing Sensors on a camera with the camera capabilities block.
     */
    private motionAttribution?;
    occupancyService?: OccupancySensor;
    private occupancyServiceExternallySupplied;
    /**
     * The context of the accessory the controller is configured on, as the accessory last handed it, and none once the controller is removed.
     */
    private accessoryContext?;
    /**
     * How this configuration of a camera with the camera capabilities block reports, reading the camera's accessory from the context the controller holds,
     * and none on a camera without the block. A removal retires it, which means the parts its configuration built keep their camera for their last lines. The
     * removal also makes the next configuration's.
     */
    private reporter?;
    /**
     * Whether the plugin last stated the camera's source away, held for the controller's life, through every factory reset, unpublish and removal, since
     * the plugin's source does not change with them.
     */
    private sourceAway;
    /**
     * Whether this configuration's restore has completed, which the first context carrying a username marks: the recording management reports an adopted
     * recording state once per configuration.
     */
    private restoreCompleted;
    /**
     * Builds a camera's controller in the form its options take, which the camera capabilities block decides, and throws a `TypeError` naming the member
     * for options that do not hold that form. A camera with the block is refused first for each of the block's own members its documentation names, its
     * `recording` read in the order of its shape, its sensor, its `prebuffer` and each tier's use, before the block's snapshot function and its
     * `shouldRecord` after it, then for a top-level `recording`, `delegate`, `streamingOptions` or `cameraStreamCount` beside the block, then for a
     * `legacyMode` of `true`, and last for a `sensors.motion` that is missing or `false`, unless the camera is a doorbell, and once every refusal has passed
     * it tells of each tier used for nothing and then reads the specification's minimums, as the block's `strict` says. A camera without the block is
     * refused for a missing `delegate`, then a missing `streamingOptions`, then a top-level `recording` without its legacy recording options.
     *
     * @param options - The camera's options, in the form the camera capabilities block decides.
     * @param legacyMode - Whether the accessory carries its own audio services, which keeps a camera without the block from publishing its Microphone and
     * its Speaker. A camera with the block always publishes its Microphone and takes none.
     */
    constructor(options: CameraControllerOptions, legacyMode?: boolean);
    /**
     * Whether the user's switches allow the camera to record: recording is active, the camera is on and it is not manually disabled, through the recording
     * management's Active, HomeKit Camera Active and Manually Disabled. HomeKit Camera Active and Manually Disabled read as allowing it where the camera
     * does not carry them, and the recording management's Active reads off where the camera carries none. A camera that does not record reads `false`.
     * It reads those switches alone, on a camera with the camera capabilities block and on one without it, and never whether the camera is in service, its
     * accessory published and its source not stated away, which means a camera with the block that is out of service reads `true` where its switches allow recording
     * while the library records nothing for it. Inside an `operating-mode-change` listener it reads the camera's whole state at each change, a restore's and
     * a factory reset's among them, since those store every switch before they raise the event for any.
     */
    get recordingAllowed(): boolean;
    /**
     * Whether the user's switches allow the camera to stream: the camera is on, streaming as a whole is on and the camera is not manually disabled, through
     * HomeKit Camera Active, the global Streaming Enabled and Manually Disabled, a switch the camera does not carry reading as allowing it. It reads those
     * switches alone, on a camera with the camera capabilities block and on one without it, and never whether the camera is in service, its accessory
     * published and its source not stated away, which means a camera with the block that is out of service reads `true` where its switches allow streaming while the
     * library runs none of its own streams. Inside an `operating-mode-change` listener it reads the camera's whole state at each change, a restore's and a
     * factory reset's among them, since those store every switch before they raise the event for any.
     */
    get streamingAllowed(): boolean;
    /**
     * Whether a camera with the camera capabilities block that records needs a motion sensor, which the constructor reads before any subclass field is set: a
     * hub starts a camera's recordings at motion, and a doorbell, whose press starts them, overrides this to answer `false`. A camera with the block that
     * records nothing needs none, whatever this answers.
     *
     * @returns Whether the constructor refuses a camera with the block that records and gives no motion sensor.
     */
    protected motionSensorRequired(): boolean;
    /**
     * @private
     */
    controllerId(): ControllerIdentifier;
    /**
     * Call this method if you want to forcefully suspend an ongoing streaming session.
     * On a camera without the camera capabilities block, call it where the RTP server or the media encoding meets an unexpected error. On a camera with the
     * block, a failing tier is told through `TierStream.fail`, and this method ends the one view a `live-view-started` event named.
     * The legacy stream holding the identifier tells its delegate STOP for it, a multi-tier or WebRTC session under it ends, and an identifier no session
     * holds is ignored.
     *
     * @param sessionId - id of the current ongoing streaming session
     */
    forceStopStreamingSession(sessionId: SessionIdentifier): void;
    /**
     * The newest keyframe of a video sensor's best running tier on a camera with the camera capabilities block, as a movie of that one picture with its
     * width, height and age, for a snapshot a plugin takes on its own. Nothing is started for it: a tier that is not running keeps no keyframe, and a plugin
     * that wants a keyframe at every call marks a tier `keepRunning`. The movie's bytes are the library's, handed again while that keyframe is the newest.
     * A plugin reads them and never changes them. A tier whose newest keyframe lacks any of HEVC's video, sequence and picture parameter sets, in the
     * keyframe and in its stream's description alike, answers none, and so does a tier whose newest keyframe is a recording's lead-up, and the next tier
     * that runs answers in its place.
     *
     * @param sensorUUID - The video sensor's UUID, in any case, or none for the camera's first sensor.
     * @returns The keyframe, or `undefined` for a camera without the block, a sensor the camera does not have, a camera not configured and a sensor none of
     * whose tiers runs with a newest keyframe a decoder can read that is no recording's lead-up.
     */
    latestKeyframe(sensorUUID?: string): CameraKeyframe | undefined;
    static generateSynchronisationSource(): number;
    /**
     * Raises or clears motion on the camera's motion sensor. On a camera with the camera capabilities block it is the way to name the video sensors that saw
     * the motion on a camera of several: it writes the motion sensor's {@link Characteristic.ContributingSensors} before
     * {@link Characteristic.MotionDetected}, the same Motion Detected a plugin may write itself, and motion that names none, a direct write's among it,
     * belongs to every video sensor. On a camera without the block it writes Motion Detected alone, because such a camera has no video sensors to name. A
     * camera with no motion sensor changes nothing and tells of each call once: a camera with the block raises a `value-refused` problem on its channel,
     * printed where nothing subscribes, and any other camera warns.
     *
     * On a camera with the block the motion it reports passes the same guard as any write of Motion Detected, which holds motion back while the motion
     * sensor's {@link Characteristic.MotionEnabled} is off. Raising motion then writes nothing while clearing it always passes, and the library clears
     * standing motion itself as Motion Enabled turns off.
     *
     * @param detected - Whether motion is detected.
     * @param sensorUUIDs - The UUIDs of the video sensors that saw the motion, read only on a camera with the capabilities block.
     */
    updateMotionDetected(detected: boolean, sensorUUIDs?: readonly string[]): void;
    /**
     * States, for the camera as a whole, that its source is away, back or reconnecting, as {@link CameraSourceState} words it. The statement may come before
     * the controller is configured, holds through every factory reset, unpublish and removal, and does nothing on a camera without the camera capabilities
     * block, whose streams are its plugin's own.
     *
     * While the source is away the camera is out of service: the library asks the plugin for no stream and raises no `tier-failed` problem, ends every view and
     * recording and withdraws every start still pending, refuses every snapshot without calling the snapshot function, a resource request's with the
     * communication failure and one over the data stream as busy, refuses every recording a hub asks for in the answer to its open, as busy, and fails a
     * view's Setup Endpoints at home and its Solicit Offer from away with the communication failure, while each multi-tier stream service's Status Active
     * follows the user's switches alone. The recording serves its segment in progress before it ends. A clip a hub is uploading finishes with the segments
     * its recording served, and a hub's Start for a recording already served opens a clip while the source is away; the recording's own end is told as
     * `cancelled`, an event of the recording stream and not of the clip, while the user's switches, an unpublish, a reset and a removal end every clip. The
     * source's state moves no motion or occupancy sensor's Status Active, which follows HomeKit Camera Active alone. A plugin shows a camera it cannot
     * reach in its own way. Stated available, the camera is in service again while its accessory is published, and each tier the library holds is raised at
     * once: each tier marked keepRunning, and each buffered tier the camera records, a tier on demand raised at a hub's next open. Stated
     * recovering while away, the source is back.
     *
     * Stated recovering while not away, the source is reconnecting and its streams fall silent meanwhile: every tier whose stream is running is held through
     * the reconnect for up to 30 seconds, whoever holds it, a tier the library holds raising no `tier-stalled` problem, its views and an open recording
     * waiting on it, and the tier's next picture ends the wait. A tier that hands over no picture by then fails with one `stream-failed` problem, an open
     * recording told of the gap, each view on it staying open and asking for it again, and a tier the library holds raises `tier-failed` and is asked for
     * again. A tier that has handed over no picture yet is left to the bound on its first picture, and a second statement during the wait stretches nothing.
     * A value that is none of the source's states throws a `TypeError`, on every camera.
     *
     * @param state - The source's state.
     */
    updateSourceState(state: CameraSourceState): void;
    /**
     * Mutes or unmutes the camera's Microphone, writing its Mute, and raises no `microphone-change` event, since the plugin made the change. A camera that
     * publishes no Microphone ignores the call.
     *
     * On a camera with the camera capabilities block the library mutes the camera's live sound itself, whether the plugin or a HomeKit controller muted it:
     * a muted Microphone sends a view at home or from away no sound, while a recording keeps its sound as Recording Audio Active says, and the camera keeps
     * the mute across a restart. Mute is written there only where it holds another value. A camera without the block writes Mute at each call, and its
     * plugin mutes its own streams.
     *
     * @param muted - Whether the Microphone is muted.
     */
    setMicrophoneMuted(muted?: boolean): void;
    setMicrophoneVolume(volume: number): void;
    /**
     * Mutes or unmutes the camera's Speaker, writing its Mute, and raises no `speaker-change` event, since the plugin made the change. A camera that publishes
     * no Speaker ignores the call.
     *
     * On a camera with the camera capabilities block the library mutes talkback itself, whether the plugin or a HomeKit controller muted it: a muted Speaker
     * has the library write no talkback packet to a sink and start none, at home and from away, a sink already started stays started, and the camera keeps
     * the mute across a restart. Mute is written there only where it holds another value. A camera without the block writes Mute at each call, and its
     * plugin mutes its own talkback.
     *
     * @param muted - Whether the Speaker is muted.
     */
    setSpeakerMuted(muted?: boolean): void;
    setSpeakerVolume(volume: number): void;
    private muteMicrophone;
    private muteSpeaker;
    private emitMicrophoneChange;
    private emitSpeakerChange;
    /**
     * @private
     */
    constructServices(): CameraControllerServiceMap;
    /**
     * @private
     */
    initWithServices(serviceMap: CameraControllerServiceMap): void | CameraControllerServiceMap;
    /**
     * The services the plugin supplies as its own, which a restored map leaves out even where one is a saved service the plugin handed back: each
     * sensor the plugin supplied. The accessory keeps these at a restore, and removes every other service the map drops.
     * @private
     */
    pluginSuppliedServices(): Service[];
    /**
     * The keys of the services the camera keeps from a run with the capabilities block, which its accessory removes once a paired controller has read them:
     * the Camera Capabilities key, for a camera without the block whose map holds a service under it, and none for a camera with the block or a map without
     * one. The camera holds no reference to such a service, which is why its accessory can remove it outside a configure.
     * @param serviceMap - The camera's service map, as its accessory holds it.
     * @private
     */
    keptCapabilityKeys(serviceMap: CameraControllerServiceMap): string[];
    /**
     * Builds the Camera Capabilities service a camera without the capabilities block keeps from a run with the block, for an accessory whose last run served
     * one and that holds none at its publish, as one the start built anew holds none: for a camera without the block whose map holds no service under that
     * service's key, the service listing no video sensors, put under the key in the map handed, which is then ordered to lead with it as every map the
     * camera builds does. The accessory adds the service, and removes it once a paired controller has read it, as it removes the one a restore keeps.
     * @param serviceMap - The camera's service map, as its accessory holds it, changed in place.
     * @returns The service, or `undefined` for a camera with the block and for a map that holds one.
     * @private
     */
    buildKeptCapabilities(serviceMap: CameraControllerServiceMap): CameraCapabilities | undefined;
    /**
     * The type of every service the camera builds with an empty subtype, by the rules its construct and its restore share: each sensor its options build, its
     * Microphone and Speaker where it publishes them, the recording services where it records, the capabilities block's own services where it has the block,
     * and the HKSV3 recording services where it records with the block. A camera without the block builds a Camera Capabilities service only at its
     * accessory's publish, where the accessory's last run served one, and otherwise adopts the one a run with the block saved: a replacement builds none. The
     * accessory refuses a replacement that would add one of these beside a service of the same type it already holds, before the running camera leaves.
     * @private
     */
    serviceTypesWithoutSubtype(): WithUUID<typeof Service>[];
    protected _initWithServices(serviceMap: CameraControllerServiceMap): {
        serviceMap: CameraControllerServiceMap;
        updated: boolean;
    };
    private reconcileRecordingServices;
    private capabilityReconcilers;
    private capabilityServiceKeys;
    private microphoneWanted;
    private speakerWanted;
    private reconcileMicrophone;
    private reconcileSpeaker;
    private reconcileMotionSensor;
    private reconcileOccupancySensor;
    private reconcileSensor;
    private unlinkReplacedSensors;
    private reconcileCapabilityKeys;
    private unclaimedCapabilityKeys;
    protected migrateFromDoorbell(serviceMap: ControllerServiceMap): boolean;
    protected retrieveEventTriggerOptions(): Set<EventTriggerOption>;
    /**
     * @private
     */
    configureServices(): void;
    private keepRunning;
    private createStreamManagement;
    private createMicrophoneService;
    private createSpeakerService;
    private createRecordingManagement;
    private createKeepers;
    private createBufferRecordingManagement;
    private createCMAFRecordingManagement;
    private createGlobalOperatingMode;
    private bindCameraCapabilities;
    private createMultiTierStreamManagement;
    private createWebRTCStreamManagement;
    private createMotionZonesManagement;
    private sensorStreamTiers;
    private multiTierStreamManagementOptions;
    private webRTCStreamManagementOptions;
    private motionZonesManagementOptions;
    private readonly streamingEnabledChanged;
    private readonly liveViewStarted;
    private readonly liveViewEnded;
    private createOperatingModePolicy;
    private createReporter;
    /**
     * @private
     */
    handleControllerRemoved(): void;
    /**
     * @private
     */
    handleAccessoryContext(context: ControllerAccessoryContext): void;
    private warnOfUnreadResolutions;
    private serviceChanged;
    /**
     * @private
     */
    handleFactoryReset(): void;
    /**
     * @private
     */
    serialize(): CameraControllerState | undefined;
    /**
     * @private
     */
    deserialize(serialized: CameraControllerState): void;
    /**
     * @private
     */
    setupStateChangeDelegate(delegate?: StateChangeDelegate): void;
    /**
     * @private
     */
    handleSnapshotRequest(height: number, width: number, accessoryName?: string, reason?: ResourceRequestReason, signal?: AbortSignal): Promise<Buffer>;
    private snapshotGate;
    private snapshotRefused;
    private snapshotKindOff;
    private pictureSizeGate;
    private legacySnapshotGate;
    private fetchSnapshot;
    private snapshotBound;
    private fetchFromFunction;
    private fetchFromHandler;
}
