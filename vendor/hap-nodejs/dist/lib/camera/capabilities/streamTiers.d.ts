/**
 * The video codecs the stream tier characteristics' wire format numbers, of which a camera's stream tiers take HEVC alone.
 *
 * It is a separate set from {@link VideoCodecType}, the RTP stream configuration's, which numbers H.264 0 where this one numbers it 1: the two are
 * different wire vocabularies, and each keeps its own numbering.
 */
export declare const TieredVideoCodecType: {
    /**
     * Advanced Video Coding (AVC).
     */
    readonly H264: 1;
    /**
     * High Efficiency Video Coding (HEVC).
     */
    readonly H265: 2;
};
export type TieredVideoCodecType = (typeof TieredVideoCodecType)[keyof typeof TieredVideoCodecType];
/**
 * The quality class of a video stream tier or of a camera video stream capability. A plugin reads it through `api.hap`, as in `hap.CameraVideoQuality.HIGH`.
 * @enum
 * @group Camera
 */
export declare const CameraVideoQuality: {
    /**
     * The 4K stream of a camera that offers a 2K stream as High at the same time; any other camera does not use it.
     */
    readonly HIGHEST: 1;
    /**
     * The high quality stream: 4K, 2K or 1080p, depending on the hardware.
     */
    readonly HIGH: 2;
    /**
     * The medium quality stream: 1080p when the High stream is 2K or 4K, and 720p otherwise.
     */
    readonly MEDIUM: 3;
    /**
     * The lowest quality stream: 360p at 15 frames per second, or 240p at 30.
     */
    readonly LOW: 4;
};
export type CameraVideoQuality = (typeof CameraVideoQuality)[keyof typeof CameraVideoQuality];
/**
 * The values of {@link CameraVideoQuality}, which the capabilities codec reads as well.
 */
export declare const CAMERA_VIDEO_QUALITY_VALUES: ReadonlySet<number>;
/**
 * The audio codec an audio stream tier advertises. The RTP stream configuration numbers Opus 3 as well.
 */
export declare const TieredAudioCodecType: {
    /**
     * Opus.
     */
    readonly OPUS: 3;
};
export type TieredAudioCodecType = (typeof TieredAudioCodecType)[keyof typeof TieredAudioCodecType];
/**
 * The sample rate of an audio stream tier.
 *
 * It is a separate set from {@link AudioSamplerate}, the RTP stream configuration's, which numbers 8 kHz 0, and from {@link AudioRecordingSamplerate},
 * the recording configuration's, which matches it through 32 kHz but numbers 48 kHz 5 where this one numbers it 4.
 */
export declare const TieredAudioSampleRate: {
    readonly KHZ_16: 1;
    readonly KHZ_24: 2;
    readonly KHZ_32: 3;
    readonly KHZ_48: 4;
};
export type TieredAudioSampleRate = (typeof TieredAudioSampleRate)[keyof typeof TieredAudioSampleRate];
/**
 * The bit depth of an audio stream tier.
 */
export declare const TieredAudioBitDepth: {
    readonly BITS_8: 1;
    readonly BITS_16: 2;
    readonly BITS_24: 3;
};
export type TieredAudioBitDepth = (typeof TieredAudioBitDepth)[keyof typeof TieredAudioBitDepth];
/**
 * One video stream tier a camera offers.
 */
export interface VideoStreamTier {
    /**
     * The tier's identifier, which an RTP Streaming Control start names.
     */
    identifier: number;
    /**
     * The tier's quality class.
     */
    quality: CameraVideoQuality;
    /**
     * The target average bitrate, in kbps.
     */
    targetAverageBitrate: number;
    /**
     * The width of the video frames, in pixels.
     */
    width: number;
    /**
     * The height of the video frames, in pixels.
     */
    height: number;
    /**
     * The frame rate, in frames per second.
     */
    frameRate: number;
}
/**
 * The value of Supported Video Stream Tiers, and of WebRTC Supported Video Stream Tiers, which shares its shape: the parameters a camera supports for
 * streaming video.
 */
export interface SupportedVideoStreamTiersPayload {
    /**
     * The video codec.
     */
    codec: TieredVideoCodecType;
    /**
     * The payload type, as RFC 3551 defines it.
     */
    payloadType: number;
    /**
     * One entry per supported tier.
     */
    tiers: VideoStreamTier[];
}
/**
 * One audio stream tier a camera offers.
 */
export interface AudioStreamTier {
    /**
     * The tier's identifier, which an RTP Streaming Control start names.
     */
    identifier: number;
    /**
     * The target average bitrate, in bits per second where a video tier's is in kbps.
     */
    targetAverageBitrate: number;
    /**
     * The sample rate.
     */
    sampleRate: TieredAudioSampleRate;
    /**
     * The bit depth.
     */
    bitDepth: TieredAudioBitDepth;
    /**
     * The packet time, in milliseconds.
     */
    packetTime: number;
    /**
     * The number of channels.
     */
    numberOfChannels: number;
}
/**
 * The value of Supported Audio Stream Tiers, and of WebRTC Supported Audio Stream Tiers, which shares its shape: the parameters a camera supports for
 * streaming audio.
 */
export interface SupportedAudioStreamTiersPayload {
    /**
     * The audio codec.
     */
    codec: TieredAudioCodecType;
    /**
     * The payload type, as RFC 3551 defines it.
     */
    payloadType: number;
    /**
     * One entry per supported tier.
     */
    tiers: AudioStreamTier[];
}
/**
 * Encodes a Supported Video Stream Tiers value.
 * @param payload - The value's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeSupportedVideoStreamTiers(payload: SupportedVideoStreamTiersPayload): string;
/**
 * Decodes a Supported Video Stream Tiers value.
 * @param value - The base64 characteristic value.
 * @returns The value's model.
 */
export declare function decodeSupportedVideoStreamTiers(value: string): SupportedVideoStreamTiersPayload;
/**
 * Encodes a Supported Audio Stream Tiers value.
 * @param payload - The value's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeSupportedAudioStreamTiers(payload: SupportedAudioStreamTiersPayload): string;
/**
 * Decodes a Supported Audio Stream Tiers value.
 * @param value - The base64 characteristic value.
 * @returns The value's model.
 */
export declare function decodeSupportedAudioStreamTiers(value: string): SupportedAudioStreamTiersPayload;
