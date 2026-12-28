import type { CameraStreamingDelegate } from '../controller/CameraController.js';
import type { ControllerServiceMap, StateChangeDelegate } from '../controller/Controller.js';
import type { CameraRTPStreamManagement } from '../definitions/index.js';
import type { ResourceRequestReason } from './StreamingOptions.js';
import { Buffer } from 'node:buffer';
import { SRTPCryptoSuites } from './capabilities/setupEndpoints.js';
import RTPProxy from './RTPProxy.js';
declare enum StreamingStatus {
    AVAILABLE = 0,
    IN_USE = 1,// Session is marked IN_USE after the first setup request
    UNAVAILABLE = 2
}
/**
 * @group Camera
 */
export declare enum VideoCodecType {
    H264 = 0
}
/**
 * @group Camera
 */
export declare enum H264Profile {
    BASELINE = 0,
    MAIN = 1,
    HIGH = 2
}
/**
 * @group Camera
 */
export declare enum H264Level {
    LEVEL3_1 = 0,
    LEVEL3_2 = 1,
    LEVEL4_0 = 2
}
/**
 * @group Camera
 */
export declare enum VideoCodecPacketizationMode {
    NON_INTERLEAVED = 0
}
/**
 * @group Camera
 */
export declare enum AudioBitrate {
    VARIABLE = 0,
    CONSTANT = 1
}
/**
 * @group Camera
 */
export declare enum AudioSamplerate {
    KHZ_8 = 0,
    KHZ_16 = 1,
    KHZ_24 = 2
}
export { SRTPCryptoSuites } from './capabilities/setupEndpoints.js';
/**
 * @group Camera
 */
export type CameraStreamingOptions = CameraStreamingOptionsBase & (CameraStreamingOptionsLegacySRTP | CameraStreamingOptionsSupportedCryptoSuites);
/**
 * @group Camera
 */
export interface CameraStreamingOptionsBase {
    proxy?: boolean;
    disable_audio_proxy?: boolean;
    video: VideoStreamingOptions;
    /**
     * "audio" is optional and only needs to be declared if audio streaming is supported.
     * If defined the Microphone service will be added and Microphone volume control will be made available.
     * If not defined hap-nodejs will expose a default codec in order for the video stream to work
     */
    audio?: AudioStreamingOptions;
}
/**
 * @group Camera
 */
export interface CameraStreamingOptionsLegacySRTP {
    srtp: boolean;
}
/**
 * @group Camera
 */
export interface CameraStreamingOptionsSupportedCryptoSuites {
    supportedCryptoSuites: SRTPCryptoSuites[];
}
/**
 * @group Camera
 */
export interface VideoStreamingOptions {
    codec: H264CodecParameters;
    /**
     * Each size the camera streams, as its width, height and frame rate. Apple's devices read only the first 255 bytes of the list as HAP-NodeJS encodes it,
     * which hold 14 to 16 sizes as the profiles, the levels and a CVO ID take more or less of them. HAP-NodeJS sends a list that fits as it is given, and a
     * longer one in this order: each size R15 requires that the list offers, once at its highest frame rate, then 320x240 at 15 fps, which an Apple Watch
     * selects, then every other size in the list's order. The camera warns of every size no device reads.
     */
    resolutions: Resolution[];
    cvoId?: number;
}
/**
 * @group Camera
 */
export interface H264CodecParameters {
    levels: H264Level[];
    profiles: H264Profile[];
}
/**
 * @group Camera
 */
export type Resolution = [number, number, number];
/**
 * @group Camera
 */
export interface AudioStreamingOptions {
    codecs: AudioStreamingCodec[];
    twoWayAudio?: boolean;
    comfort_noise?: boolean;
}
/**
 * @group Camera
 */
export interface AudioStreamingCodec {
    type: AudioStreamingCodecType | string;
    audioChannels?: number;
    bitrate?: AudioBitrate;
    samplerate: AudioStreamingSamplerate[] | AudioStreamingSamplerate;
}
/**
 * @group Camera
 */
export declare enum AudioStreamingCodecType {
    PCMU = "PCMU",
    PCMA = "PCMA",
    AAC_ELD = "AAC-eld",
    OPUS = "OPUS",
    MSBC = "mSBC",
    AMR = "AMR",
    AMR_WB = "AMR-WB"
}
/**
 * @group Camera
 */
export declare enum AudioStreamingSamplerate {
    KHZ_8 = 8,
    KHZ_16 = 16,
    KHZ_24 = 24
}
/**
 * @group Camera
 */
export type StreamSessionIdentifier = string;
/**
 * @group Camera
 */
export interface SnapshotRequest {
    height: number;
    width: number;
    /**
     * An optional {@link ResourceRequestReason}. The client decides if it wants to send this value. It is typically
     * only sent in the context of HomeKit Secure Video Cameras.
     * This value might be used by a `CameraStreamingDelegate` for informational purposes.
     * When `handleSnapshotRequest` is called, it is already checked if the respective reason is allowed in the current camera configuration.
     */
    reason?: ResourceRequestReason;
}
/**
 * @group Camera
 */
export interface PrepareStreamRequest {
    sessionID: StreamSessionIdentifier;
    sourceAddress: string;
    targetAddress: string;
    addressVersion: 'ipv4' | 'ipv6';
    audio: Source;
    video: Source;
}
/**
 * @group Camera
 */
export interface Source {
    port: number;
    srtpCryptoSuite: SRTPCryptoSuites;
    srtp_key: Buffer;
    srtp_salt: Buffer;
    proxy_rtp?: number;
    proxy_rtcp?: number;
}
/**
 * @group Camera
 */
export interface PrepareStreamResponse {
    /**
     * Any value set to this optional property will overwrite the automatically determined local address,
     * which is sent as RTP endpoint to the iOS device.
     */
    addressOverride?: string;
    video: SourceResponse | ProxiedSourceResponse;
    audio?: SourceResponse | ProxiedSourceResponse;
}
/**
 * @group Camera
 */
export interface SourceResponse {
    port: number;
    ssrc: number;
    srtp_key?: Buffer;
    srtp_salt?: Buffer;
}
/**
 * @group Camera
 */
export interface ProxiedSourceResponse {
    proxy_pt: number;
    proxy_server_address: string;
    proxy_server_rtp: number;
    proxy_server_rtcp: number;
}
/**
 * @group Camera
 */
export declare enum StreamRequestTypes {
    RECONFIGURE = "reconfigure",
    START = "start",
    STOP = "stop"
}
/**
 * @group Camera
 */
export type StreamingRequest = StartStreamRequest | ReconfigureStreamRequest | StopStreamRequest;
/**
 * @group Camera
 */
export interface StartStreamRequest {
    sessionID: StreamSessionIdentifier;
    type: StreamRequestTypes.START;
    video: VideoInfo;
    audio: AudioInfo;
}
/**
 * @group Camera
 */
export interface ReconfigureStreamRequest {
    sessionID: StreamSessionIdentifier;
    type: StreamRequestTypes.RECONFIGURE;
    video: ReconfiguredVideoInfo;
}
/**
 * @group Camera
 */
export interface StopStreamRequest {
    sessionID: StreamSessionIdentifier;
    type: StreamRequestTypes.STOP;
}
/**
 * @group Camera
 */
export interface AudioInfo {
    codec: AudioStreamingCodecType;
    channel: number;
    bit_rate: number;
    sample_rate: AudioStreamingSamplerate;
    packet_time: number;
    pt: number;
    ssrc: number;
    max_bit_rate: number;
    rtcp_interval: number;
    comfort_pt: number;
    comfortNoiseEnabled: boolean;
}
/**
 * @group Camera
 */
export interface VideoInfo {
    codec: VideoCodecType;
    profile: H264Profile;
    level: H264Level;
    packetizationMode: VideoCodecPacketizationMode;
    cvoId?: number;
    width: number;
    height: number;
    fps: number;
    pt: number;
    ssrc: number;
    max_bit_rate: number;
    rtcp_interval: number;
    mtu: number;
}
/**
 * @group Camera
 */
export interface ReconfiguredVideoInfo {
    width: number;
    height: number;
    fps: number;
    max_bit_rate: number;
    rtcp_interval: number;
}
/**
 * @group Camera
 */
export interface RTPStreamManagementState {
    id: number;
    active: boolean;
}
/**
 * @group Camera
 */
export declare class RTPStreamManagement {
    private readonly id;
    private readonly delegate;
    readonly service: CameraRTPStreamManagement;
    private stateChangeDelegate?;
    requireProxy: boolean;
    disableAudioProxy: boolean;
    supportedCryptoSuites: SRTPCryptoSuites[];
    videoOnly: boolean;
    readonly supportedRTPConfiguration: string;
    readonly supportedVideoStreamConfiguration: string;
    readonly supportedAudioStreamConfiguration: string;
    /**
     * Each size of the stream's video list no Apple device reads, in the order the list is sent.
     * @private
     */
    readonly unreadVideoResolutions: readonly Resolution[];
    private activeConnection?;
    private readonly activeConnectionClosedListener;
    sessionIdentifier?: StreamSessionIdentifier;
    private prepareCut?;
    /**
     * @private
     */
    streamStatus: StreamingStatus;
    private ipVersion?;
    selectedConfiguration: string;
    /**
     * @private
     */
    audioProxy?: RTPProxy;
    /**
     * @private
     */
    videoProxy?: RTPProxy;
    /**
     * Answers whether streaming is disabled, when the owner of the operating mode supplies it. Without it, the management reads its own `Active`.
     */
    private readonly streamingDisabled?;
    /**
     * Every listener the management adds to its service, which it may have adopted, released at its destroy: a management built later over the same service
     * is the only one that answers it.
     */
    private readonly listeners;
    constructor(id: number, options: CameraStreamingOptions, delegate: CameraStreamingDelegate, service?: CameraRTPStreamManagement, streamingDisabled?: () => boolean);
    /**
     * The key a stream's service carries in the camera's service map.
     * @param index - The stream's index.
     * @returns `streamManagement` followed by the index.
     * @private
     */
    static serviceKey(index: number): string;
    /**
     * Reconciles the stream services of a restored service map: a stream below the count is adopted from its saved service or created and inserted, and
     * every saved stream whose index is at or past the count is deleted, whatever gaps the saved indexes leave. The map keeps no stream the camera does
     * not run, none at all for a count of 0.
     * @param serviceMap - The camera's service map, changed in place.
     * @param count - The number of streams the camera runs.
     * @param create - Builds a stream's management over its saved service, or over a new one when it is given none.
     * @returns Whether the map changed.
     * @private
     */
    static reconcile(serviceMap: ControllerServiceMap, count: number, create: (index: number, service?: CameraRTPStreamManagement) => RTPStreamManagement): boolean;
    /**
     * Ends the stream's session: a live session's delegate is told STOP for the stream it prepared, and a stream without one releases what it holds.
     */
    forceStop(): void;
    getService(): CameraRTPStreamManagement;
    handleFactoryReset(): void;
    /**
     * Ends a live session, telling its delegate STOP, releases every answer Setup Endpoints holds and then, the session ended, every listener the management
     * added to its service, which a later management may adopt.
     */
    destroy(): void;
    private constructService;
    private setupServiceHandlers;
    private handleSessionClosed;
    private streamingIsDisabled;
    private _handleSelectedStreamConfigurationWrite;
    private _handleStartStream;
    private _handleStartStreamInner;
    private handleReconfigureStream;
    private parseReconfigureStream;
    private _handleStopStream;
    private forwardStreamRequest;
    private handleSetupEndpoints;
    private generateSetupEndpointResponse;
    private _updateStreamStatus;
    private static _supportedVideoStreamConfiguration;
    private checkForLegacyAudioCodecRepresentation;
    private _supportedAudioStreamConfiguration;
    private releaseSetupEndpointsAnswers;
    private resetSelectedStreamConfiguration;
    /**
     * @private
     */
    serialize(): RTPStreamManagementState;
    /**
     * @private
     */
    deserialize(serialized: RTPStreamManagementState): void;
    /**
     * @private
     */
    setupStateChangeDelegate(delegate?: StateChangeDelegate): void;
}
