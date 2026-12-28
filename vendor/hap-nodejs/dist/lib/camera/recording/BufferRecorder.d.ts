import type { CameraBufferRecordingOptions, CameraRecordingDelegate, CameraRecordingEnd, CameraRecordingStart, CameraRecordingTierIds } from '../../controller/index.js';
import type { TierKeeper } from '../buffer/TierKeeper.js';
import type { CameraReporter } from '../diagnostics/CameraReporter.js';
import type { OperatingModePolicy } from '../OperatingModePolicy.js';
import type { RecordingPacket } from '../RecordingManagement.js';
import type { ValidatedVideoSensors } from '../StreamingOptions.js';
import type { TierTable } from '../TierTable.js';
import { HDSProtocolSpecificErrorReason } from '../../datastream/DataStreamServer.js';
/**
 * Validates a camera's recording from its camera buffer, its shouldRecord the one member left to read, and settles it beside each recorded sensor the
 * options boundary settled.
 * @param options - The block's recording option, absent when the block gives none.
 * @param sensors - Each recorded sensor as the options boundary settled it, in the sensors' order: its prebuffer and each recorded tier's, its UUID in
 * lowercase, its recorded tiers and its served tier.
 * @returns The recorded sensors and the shouldRecord the option gives, if any.
 * @throws TypeError for a shouldRecord that is not a function.
 */
export declare function validateBufferRecordingOptions(options: CameraBufferRecordingOptions | undefined, sensors: ValidatedVideoSensors['recorded']): BufferRecording;
/**
 * The plugin's shouldRecord as every recorder of one configuration asks it, made with that configuration: whether the plugin lets a recording the library
 * would serve open, asked on the spot with the start `recording-started` would carry, and answered true where the plugin gives no shouldRecord. False
 * declines it, a signal goes to the open as it stands, which declines one that has aborted already and lets any other through until it aborts, and every
 * other answer lets it through. The answer is read as a signal before it is read as a boolean. An answer that is none of true, false and an AbortSignal is
 * the plugin's failure, reported as a plugin-failure problem once for the configuration, whichever recorder met it first, and a promise among such answers
 * has its rejection reported as one too, which means none goes unhandled. A throw is reported as one at each call, each with its own error.
 * @param shouldRecord - The plugin's shouldRecord, absent where the recording option gives none.
 * @param reporter - The camera's reporter, through which each failure is the plugin's.
 * @returns The consent each recorder of the configuration asks.
 */
export declare function recordingConsent(shouldRecord: BufferRecording['shouldRecord'], reporter: CameraReporter): (start: CameraRecordingStart) => boolean | AbortSignal;
/**
 * The keepers of the tiers a camera records, each the tier's one keeper whatever other reason holds it, in the lists the recorder drives their
 * recording reason by, each the served tier's first where it stands in it and then in the sensor's order: every recorded tier's, a tier no viewer is
 * offered among them, the buffered tiers', which the user's switch holds, and the on-demand tiers', which a hub's open raises.
 */
export interface RecordedKeepers {
    readonly buffered: readonly TierKeeper[];
    readonly every: readonly TierKeeper[];
    readonly onDemand: readonly TierKeeper[];
}
/**
 * What a recorded sensor's recorder is made with, at the camera controller, its composition root: the callbacks of its recording events, the keepers that
 * hold its recorded tiers, the reader of Motion Detected, the policy whose recording state and in-service fact drive the keepers' recording reason, its
 * sensor, its recorded tiers, its served tier, its prebuffer and each recorded tier's, the camera's reporter, the plugin's consent, and the lookup the
 * sensor's tier table, which holds the served tier's buffer, is reached through, since the tables are built after the recorder.
 */
export interface BufferRecorderOptions {
    /**
     * The plugin's shouldRecord as {@link recordingConsent} makes it for the camera's configuration, asked with the start the recorder would tell of before
     * the open is answered, once the camera is in service and, where the served tier is buffered, its buffer is ready. A signal opens the recording until it
     * aborts, which ends it, and one that has aborted already declines it. A recording whose call stopped the recorder, the camera leaving service even for
     * a moment, recording turned off, the camera switched off or manually disabled, or the camera reset or removed, is refused whatever the answer.
     */
    readonly consent: (start: CameraRecordingStart) => boolean | AbortSignal;
    /**
     * Tells of a recording's end as it is decided, and of one decided while its start is told once that telling returns, a removal's alone told at once.
     */
    readonly ended: (end: CameraRecordingEnd) => void;
    /**
     * The keepers of the sensor's recorded tiers, by how each tier's stream is supplied: a buffered tier's held while the user's switch allows recording and the
     * camera is in service, and an on-demand tier's raised at a hub's open and held while a recording is open or Motion Detected reads raised.
     */
    readonly keepers: RecordedKeepers;
    /**
     * Reads whether Motion Detected reads raised, not raised on a camera without the library's motion sensor, which the hold of a tier on demand reads as a
     * recording ends.
     */
    readonly motion: () => boolean;
    /**
     * The camera's operating-mode policy, whose recording state and in-service fact the keepers' recording reason follows, whose in-service fact an open
     * reads, and whose Recording Audio Active each recording reads as it opens, a turn off during it ending its sound for the rest of it.
     */
    readonly policy: OperatingModePolicy;
    /**
     * How far back each recording reaches on the served tier, in milliseconds: the served tier's prebuffer, which is the camera's, 0 where every tier the
     * sensor records is on demand.
     */
    readonly prebuffer: number;
    /**
     * Each recorded tier's prebuffer in milliseconds by its identifier, 0 for a tier on demand, which each video level reaches by.
     */
    readonly prebuffers: ReadonlyMap<number, number>;
    /**
     * The camera's reporter, through which the recorder raises the problems of its recordings on the camera's channel.
     */
    readonly reporter: CameraReporter;
    /**
     * The video sensor recorded, in lowercase.
     */
    readonly sensorUUID: string;
    /**
     * Tells of a recording the recorder begins to serve.
     */
    readonly started: (start: CameraRecordingStart) => void;
    /**
     * The served tier, the sensor's best buffered recorded tier, or its best recorded tier where none is buffered, whose buffer a hub's recording is served
     * from and which alone decides a recording.
     */
    readonly served: number;
    /**
     * The video tiers recorded, as the options boundary settled them, which the recording events carry.
     */
    readonly tierIds: CameraRecordingTierIds;
    /**
     * Finds a sensor's tier table.
     */
    readonly tierTable: (sensorUUID: string) => TierTable | undefined;
}
/**
 * A recorded sensor as the options boundary settles it: its prebuffer and each recorded tier's, 0 for a tier on demand, its UUID in lowercase, its
 * recorded tiers and its served tier.
 */
export type RecordedSensor = Pick<BufferRecorderOptions, 'prebuffer' | 'prebuffers' | 'sensorUUID' | 'served' | 'tierIds'>;
/**
 * A camera's recording from its camera buffer as its constructor settles it: each recorded sensor, in the sensors' order, and the plugin's shouldRecord,
 * which every sensor's recorder asks.
 */
export interface BufferRecording {
    readonly sensors: readonly RecordedSensor[];
    readonly shouldRecord?: CameraBufferRecordingOptions['shouldRecord'];
}
/**
 * What a video level's packet carries beside its bytes: the level's tier, and on the packet that ends its run, carrying no bytes, where the run ends on the
 * recording's picture timeline in the level's timescale.
 */
export interface RecorderLevel {
    /**
     * The level's tier.
     */
    readonly tierId: number;
    /**
     * Where the level's run ends on the recording's picture timeline, in the level's timescale, present only on the packet that ends the run.
     */
    readonly end?: bigint;
}
/**
 * A packet the recorder yields: a recording packet, and for a media segment the wall clock its first picture was taken at, which the recording's
 * producer reference time box is anchored at. The initialization segment and the end marker carry none. A video level's packet carries its level, and the
 * recording stream hands it to the served recording beside the hub's stream and never to the hub.
 */
export interface RecorderPacket extends RecordingPacket {
    /**
     * The wall clock the segment's first picture was taken at, dated on its run's clock, in whole milliseconds since the Unix epoch.
     */
    readonly wallClock?: number;
    /**
     * What a video level's packet carries, present only on one.
     */
    readonly level?: RecorderLevel;
}
/**
 * A video level's packet: its initialization segment, a fragment, or the end of its run, which carries no bytes.
 */
export type LevelPacket = RecorderPacket & {
    readonly level: RecorderLevel;
};
/**
 * The recorder's answer to a hub's recording open, decided once before the recording management answers the open: a refusal, carrying the reason the
 * open's answer names, or an admission, carrying the function that serves the recording from what the decision read, called once the open is answered
 * with the stream's signal, which a close aborts, the route of the hub's own close of that stream, which hands the recorder the reason the hub named, the
 * function the stream's close takes the recording's last video level packets through, between the loop's abort and the served recording's end, and the
 * route of a level packet the stream's stamp refuses.
 */
export type RecordingAdmission = {
    readonly admitted: false;
    readonly reason: HDSProtocolSpecificErrorReason;
} | {
    readonly admitted: true;
    readonly closing: () => readonly LevelPacket[];
    readonly hubClosed: (reason: HDSProtocolSpecificErrorReason | undefined) => void;
    readonly levelRefused: (tierId: number, error: unknown) => void;
    readonly serve: (signal?: AbortSignal) => AsyncIterable<RecorderPacket>;
};
/**
 * The recorder of a camera that records from its camera buffer: the recording delegate its recording management serves a hub's recording through, from
 * the served tier, the best buffered recorded tier, or the best recorded tier where none is buffered, which alone decides a recording, and the driver of
 * the recording reason of each recorded tier's keeper, which holds the tier: a buffered tier while the user's switch allows recording and the camera is
 * in service, its accessory published and its source not stated away, and a tier on demand from a hub's open while a recording is open or Motion Detected
 * reads raised. Each keeper is raised in turn, the served tier's first where it is among them, and released alike. The recorder reads which keepers to
 * raise and release from its lists, each settled where the keepers are made, and the served tier's readiness and each level's reach from the settled
 * prebuffers.
 *
 * A buffered tier's recording reason follows the policy's `recordingInService`, recording allowed and the camera in service: read once as
 * {@link configure} subscribes it and raised when it reads true, raised at each move to true and released at each move to false, at a reset and at a
 * removal. A tier on demand has its recording reason raised by the open the recorder serves, after `recording-started` is told and while the recording
 * is still the open one, asking for each stream at once where its keeper waits to ask again, and the recorder releases it where no recording is open and
 * Motion Detected does not read raised: in a later turn after a recording's end, and at Motion Detected's fall, where it releases no buffered tier. A
 * move of `recordingInService` to false, a reset and a removal release every recorded tier. Neither the recording state nor a configuration reaches the
 * recorder through the delegate's calls, which do nothing.
 *
 * The recorder decides a hub's open once, through {@link admit}, before the recording management answers it, and each open it declines is refused in that
 * answer as busy: no stream opens and no recording event is told. An open on a camera out of service is refused with no problem, and where the served
 * tier is buffered one on a buffer that is not ready with one `recording-declined` problem. An open the recorder would serve asks the plugin's
 * shouldRecord, where it gives one, with the start `recording-started` would carry, before any stream of a tier on demand is asked for, and one it
 * declines, answering false or a signal that has aborted already, is refused with no problem, as is one whose call stopped the recorder whatever it
 * answered: the camera left service, even for a moment, recording was turned off, the camera was switched off or manually disabled, or the camera was
 * reset or removed. A signal it answers otherwise ends the recording as it aborts. An open it admits begins a recording once it is answered, told of
 * through `recording-started` with that same start, which yields an initialization segment of the picture and, unless Recording Audio Active reads off as
 * the recording opens, the sound, and then segments, those the buffer holds whole at once and each later one at the end of a fragment, once the fragment
 * holding its closing keyframe has ended and the sound timed inside the segment has arrived, or its newest picture stands `SOUND_WAIT` past that keyframe,
 * the bound on how long a stream whose sound has stopped holds a segment back, or within `SOUND_WAIT` of the buffer's longest reach, read at each picture
 * too, which keeps a held segment's place out of the buffer's trim whatever a fragment's length. A recording served from a tier on demand on a buffer that
 * is not ready waits through every failure of its stream for the stream's first decodable keyframe, its lead-up's where the stream brings one, and opens
 * on it, and the failsafe ends a recording still waiting `DELEGATE_CALL_TIMEOUT` after the hub's open, whatever its stream does. A recording served from a
 * buffered tier opens at once and never waits, which is why no failsafe is armed for it. Recording Audio Active turned off during a recording ends its
 * sound at once and for the rest of it, even where the setting turns on again, each segment written from then on carrying none, and turned on it takes
 * effect at the next recording.
 *
 * An admitted recording writes each recorded tier but the served one beside it as a video level from that tier's own buffer, video only and never sent to
 * a hub, which the recording stream hands to the served recording: a level begins at its first keyframe dated at or after the served run's opening
 * keyframe, less half its own picture, cuts its own segments by the served writer's keyframe rule, reaches by its own tier's prebuffer, is placed once on
 * the served picture timeline and carried on by its own decode times, joins when it can where its buffer is empty, unready, failing or not yet started
 * by a tier on demand, makes no admission decision and ends no recording, and each run of it that ends while its recording goes on is told on one
 * `level-ended` debug event naming its tier and its cause.
 *
 * A recording ends once, its `recording-ended` emitted as the end is decided: at the hub's acknowledgment or close, a close telling the reason the hub
 * named and a close with the reason TIMEOUT raising one `recording-timed-out` problem; at the recording stream's own close, HomeKit Camera Active turned
 * off closing it as not allowed ahead of the recorder's own stop, its connection staying full for the close wait or its loop failing, and at its
 * connection's close; and at an end the recorder makes itself: recording no longer allowed or the camera going out of service, a reset or a removal, a
 * long gap, a change of a carried track's description, a ceiling's trim past its place, a throw from its own reading of the buffer, which takes its place
 * off, its queue passing the camera's limit on recorded video, the failsafe's end of a recording still waiting, and the abort of the signal its plugin's
 * shouldRecord answered, in the microtask after the abort, or at once where the signal has aborted as the start's telling returns. An end the stream
 * caused, the camera's source stated away while recording is still allowed and the accessory published, a long gap or a change of a carried track's
 * description, and the end the plugin's signal asks for after the abort, close the segment in progress as it stands, as a run's end closes it, a segment
 * held for its sound with what follows it, and send it as the recording's last fragment, marked as the end of the stream, with nothing after it. Every
 * other end drops that segment, a held one with it, and every other end the recorder makes itself, one of those that finds no segment to send among
 * them, yields the end marker after a media segment, and before any, whatever the supply, a close naming a reason.
 *
 * Every listener hears a recording's start before its end. An end decided while `recording-started` is told, a stop or a factory reset made in one of
 * its listeners among them, keeps that moment for its debug event and any problem, and its `recording-ended` is told as the event returns, before
 * anything after it. A removal's end alone is told at once, since the controller drops its listeners before the event returns: the listeners of the
 * start after the one that removes the camera hear the end first.
 */
export declare class BufferRecorder implements CameraRecordingDelegate, Disposable {
    private readonly options;
    private recording?;
    private hold?;
    private stops;
    /**
     * Makes a recorder, which holds nothing until it is configured.
     * @param options - The recorder's options.
     */
    constructor(options: BufferRecorderOptions);
    private get servedName();
    /**
     * Subscribes the policy's `recordingInService`, which at each move to false stops the recorder and then releases every recorded keeper's recording
     * reason, and raises the buffered keepers' reason at each move to true and now when the user's switch allows recording and the camera is in service
     * already. A keeper of a tier on demand is raised by a hub's open alone, and nothing here raises it. A move to false while `recordingPublished` still
     * reads true, recording allowed and the accessory published, is the camera's source stated away: the stop serves the segment in progress before the
     * recording's end, and every other move drops it. A keeper's raise calls the plugin's tierDemandStarted in the same turn, and a release calls what a
     * start registered, which means plugin code inside either can move `recordingInService`: each keeper is raised only while it reads true and released
     * only while it reads false, read at that keeper rather than once before the loop, which means a start that states the source away has no later keeper
     * raised, and a listener of the recording's end that turns recording on again inside the stop has none released. The move itself is read as it stands
     * rather than as the value told: a camera records each sensor through a recorder of its own, each subscribed in turn, and a listener of one recorder's
     * end can turn recording on again before the next recorder hears of the move to false. It subscribes Recording Audio Active too, whose turn off ends the
     * open recording's sound at once.
     */
    configure(): void;
    updateRecordingActive(): void;
    updateRecordingConfiguration(): void;
    /**
     * Decides a hub's recording open, which the recording management asks before it answers the open: refused as busy while the camera is out of service,
     * where the served tier is buffered while its buffer is not ready, or where the plugin's shouldRecord answers false or a signal that has aborted, or its
     * call stopped the recorder, and otherwise admitted with the function that serves the recording from what the decision read, the signal the plugin
     * answered among it, and the route of the hub's own close of the stream.
     * The decision is made once and the recorder holds nothing until it is served, which means a declined open starts no stream of a tier on demand.
     * @param streamId - The hub's recording stream.
     * @returns The refusal, or the admission, its serving function and its route of the hub's close.
     */
    admit(streamId: number): RecordingAdmission;
    /**
     * Serves a hub's recording from the served tier's buffer as {@link admit} decides it, for a caller that asks the delegate alone: the recording's packets
     * for an open it admits, each video level's packets among them, each marked by its `level`, and a throw of the refusal for one it refuses.
     * @param streamId - The hub's recording stream.
     * @param signal - The stream's signal, which a close aborts.
     * @returns The recording's packets, each video level's among them.
     * @throws HDSProtocolError carrying the refusal's reason, busy, for an open the recorder refuses.
     */
    handleRecordingStreamRequest(streamId: number, signal?: AbortSignal): AsyncIterable<RecordingPacket>;
    private serve;
    private tellStarted;
    private tellHeld;
    private listen;
    private pluginAborted;
    private raiseOnDemand;
    private takePlaces;
    private tierName;
    private capped;
    private levelRoutes;
    /**
     * Ends the recording the hub acknowledged, and does nothing for one already ended.
     * @param streamId - The hub's recording stream.
     */
    acknowledgeStream(streamId: number): void;
    /**
     * Ends the recording a close names, by the close's reason, and does nothing for one already ended. The library's own closes and the connection's reach
     * the recorder here, and the end they make carries no reason, while a hub's own close of an admitted stream takes the admission's route, whose end
     * carries the reason the hub named.
     * @param streamId - The hub's recording stream.
     * @param reason - The close's reason, absent for the connection's close.
     */
    closeRecordingStream(streamId: number, reason: HDSProtocolSpecificErrorReason | undefined): void;
    /**
     * Ends a recording that has opened at the long gap, after its segment in progress closed as it stands and sent as its last fragment, which the served
     * tier's keeper alone tells of once the long-gap time passes since the last picture it read from the tier's buffer, while the buffer still holds the
     * run. That order rests on the keeper reading each picture first, inside the buffer's take and before the tier's demand moves its own clock on, and on a
     * reconnect telling each keeper before each tier table: at the deadline the keeper's clock and the demand's share, the gap is told before the demand's
     * end empties the buffer. A recording that still waits is left waiting, since it has sent no video a gap could describe, and its failsafe ends it at its
     * own time.
     */
    lapsed(): void;
    /**
     * Takes each edge of Motion Detected, which the camera's one listener hands the recorder: its fall releases the recording reason of each keeper of a
     * tier on demand where no recording is open, and a buffered keeper's is never released here. A fall while a recording is open does nothing, the end of
     * that recording reading Motion Detected later.
     * @param detected - Whether Motion Detected now reads raised.
     */
    motionChanged(detected: boolean): void;
    /**
     * Ends an open recording as cancelled, dropping its segment in progress, and releases every recorded keeper's recording reason, at a factory reset.
     */
    reset(): void;
    [Symbol.dispose](): void;
    private stop;
    private closeSegment;
    private release;
    private closed;
    private end;
    private refused;
    private declinedCause;
    private declinedSentence;
}
