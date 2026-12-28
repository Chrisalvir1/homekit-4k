import type { Resolution } from './RTPStreamManagement.js';
import { Buffer } from 'node:buffer';
/**
 * The TLV types of a Video Codec Configuration, the value a legacy camera's Supported Video Stream Configuration and Supported Video Recording
 * Configuration each carry.
 */
export declare const VideoCodecConfigurationTypes: {
    readonly CODEC_TYPE: 1;
    readonly CODEC_PARAMETERS: 2;
    readonly ATTRIBUTES: 3;
};
/**
 * The TLV types of one size's Video Attributes.
 */
export declare const VideoAttributesTypes: {
    readonly IMAGE_WIDTH: 1;
    readonly IMAGE_HEIGHT: 2;
    readonly FRAME_RATE: 3;
};
/**
 * The bytes of a Video Codec Configuration Apple's devices read: its first TLV item alone, which R15 section 15.1.1 caps at 255 bytes. A size whose entry
 * ends past them reaches no device, though the items after carry it whole.
 */
export declare const VIDEO_CODEC_CONFIGURATION_READ_LENGTH = 255;
/**
 * The video resolutions an IP camera must support, each as its width and height: R15 section 10.4.4.1, Table 10-2.
 */
export declare const REQUIRED_VIDEO_RESOLUTIONS: readonly (readonly [width: number, height: number])[];
/**
 * A Video Codec Configuration and the sizes of it Apple's devices do not read.
 */
export interface EncodedVideoCodecConfiguration {
    /**
     * Each size whose entry does not end within the bytes Apple's devices read, in the list's order.
     */
    readonly unread: readonly Resolution[];
    /**
     * The Video Codec Configuration's value.
     */
    readonly value: Buffer;
}
/**
 * Encodes a Video Codec Configuration: the codec type, the codec parameters the caller encodes for its own list, and an entry of Video Attributes for each
 * size, in the order given. It answers the value and each size whose entry does not end within the first
 * {@link VIDEO_CODEC_CONFIGURATION_READ_LENGTH} bytes, which no Apple device reads.
 * @param codecType - The codec type.
 * @param codecParameters - The encoded codec parameters.
 * @param resolutions - Each size and its frame rate.
 * @returns The value and the sizes no device reads.
 */
export declare function encodeVideoCodecConfiguration(codecType: number, codecParameters: Buffer, resolutions: readonly Resolution[]): EncodedVideoCodecConfiguration;
/**
 * The order a stream list too long for Apple's devices to read whole is sent in, which leads with the sizes a device selects: first each size of
 * {@link REQUIRED_VIDEO_RESOLUTIONS} the list offers, once, its entry of the highest frame rate, in the list's order; then 320x240 at 15 fps, which an
 * Apple Watch selects, where the list offers it and it does not lead already; then every other entry in the list's order. No entry is added, dropped or
 * changed, of an entry stated more than once the first statement alone moves, and the list given is left as it is.
 * @param resolutions - The list as the plugin gives it.
 * @returns A new list of the same entries in the order sent.
 */
export declare function readableOrder(resolutions: readonly Resolution[]): Resolution[];
