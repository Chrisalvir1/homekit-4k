import type { CameraVideoQuality } from './streamTiers.js';
import { Buffer } from 'node:buffer';
/**
 * The specification version a camera's Version characteristics carry, beside Camera Capabilities and every other service that names it. A hub reads the
 * Camera Capabilities service with this version as the sign that the camera implements the specification, and a value that lists no video sensors
 * states that the camera has none to offer.
 */
export declare const CAMERA_SPECIFICATION_VERSION = "17.99";
/**
 * The version of the Camera Capabilities data, the Version field of its value, the one the hubs accept.
 */
export declare const CAMERA_CAPABILITIES_DATA_VERSION = 1;
/**
 * The type of a camera sensor.
 */
export declare const CameraSensorType: {
    readonly UNKNOWN: 0;
    readonly PRIMARY: 1;
    readonly GENERIC: 255;
};
export type CameraSensorType = (typeof CameraSensorType)[keyof typeof CameraSensorType];
/**
 * What a camera sensor is meant to watch. A plugin reads it through `api.hap`, as in `hap.CameraSensorIntent.MAIN`.
 * @enum
 * @group Camera
 */
export declare const CameraSensorIntent: {
    readonly UNKNOWN: 0;
    readonly MAIN: 1;
    readonly PACKAGE: 2;
    readonly GENERIC: 255;
};
export type CameraSensorIntent = (typeof CameraSensorIntent)[keyof typeof CameraSensorIntent];
/**
 * The values of {@link CameraSensorIntent}, which the options boundary reads as well.
 */
export declare const CAMERA_SENSOR_INTENT_VALUES: ReadonlySet<number>;
/**
 * The dimensions of a camera sensor, in pixels of sensor space, whose top-left corner is pixel (0, 0).
 * @group Camera
 */
export interface SensorDimensions {
    /**
     * The width, in pixels.
     */
    width: number;
    /**
     * The height, in pixels.
     */
    height: number;
}
/**
 * One video configuration a camera sensor supports.
 */
export interface CameraVideoStreamCapabilities {
    /**
     * The UUID identifying this video configuration, an identifier space apart from the stream tiers' uint32 identifiers.
     */
    identifier: string;
    /**
     * The configuration's quality class. The spec names no enumeration for this field, which is why it reads the stream tiers' quality classes.
     */
    videoQuality: CameraVideoQuality;
    /**
     * The width, in pixels.
     */
    width: number;
    /**
     * The height, in pixels.
     */
    height: number;
    /**
     * The frame rate, in frames per second.
     */
    framesPerSecond: number;
    /**
     * The average bit rate, in kbps.
     */
    averageBitRate: number;
    /**
     * The peak bit rate, in kbps.
     */
    peakBitRate: number;
}
/**
 * The configuration of one camera sensor.
 */
export interface SensorConfiguration {
    /**
     * The sensor's dimensions.
     */
    sensorDimensions: SensorDimensions;
    /**
     * The sensor's UUID.
     */
    sensorUUID: string;
    /**
     * The sensor's type. A sensor labelled Primary comes first in the order the camera controller's `cameraCapabilities.videoSensors` option documents.
     */
    sensorType: CameraSensorType;
    /**
     * What the sensor is meant to watch.
     */
    sensorIntent: CameraSensorIntent;
    /**
     * One entry per video configuration the sensor supports.
     */
    videoStreamCapabilities: CameraVideoStreamCapabilities[];
}
/**
 * The value of Camera Capabilities, which advertises what a camera can do. The spec's Camera Sensors TLV8 holds only its list, which is why the list is carried here
 * directly.
 */
export interface CameraCapabilitiesPayload {
    /**
     * The version of the capabilities data.
     */
    version: number;
    /**
     * One entry per camera sensor.
     */
    cameraSensors: SensorConfiguration[];
}
/**
 * One sensor that contributed to the motion currently detected.
 */
export interface ContributingSensor {
    /**
     * The sensor's UUID.
     */
    sensorUUID: string;
}
/**
 * The value of Contributing Sensors: the sensors that contributed to the motion currently detected.
 */
export interface ContributingSensorsPayload {
    /**
     * One entry per contributing sensor.
     */
    sensorList: ContributingSensor[];
}
/**
 * Encodes one Sensor Configuration TLV8, the entry a Camera Capabilities value lists per sensor.
 * @param sensor - The sensor's configuration.
 * @returns The encoded TLV8.
 */
export declare function encodeSensorConfiguration(sensor: SensorConfiguration): Buffer;
/**
 * Encodes a Camera Capabilities value.
 * @param payload - The value's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeCameraCapabilities(payload: CameraCapabilitiesPayload): string;
/**
 * Decodes a Camera Capabilities value.
 * @param value - The base64 characteristic value.
 * @returns The value's model.
 */
export declare function decodeCameraCapabilities(value: string): CameraCapabilitiesPayload;
/**
 * Encodes a Sensor UUID value, the sixteen bytes of the UUID that names the sensor a stream service serves.
 * @param sensorUUID - The sensor's UUID, in upper or lower case.
 * @returns The base64 characteristic value.
 */
export declare function sensorUUIDValue(sensorUUID: string): string;
/**
 * Encodes a Contributing Sensors value.
 * @param payload - The value's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeContributingSensors(payload: ContributingSensorsPayload): string;
/**
 * Decodes a Contributing Sensors value.
 * @param value - The base64 characteristic value.
 * @returns The value's model.
 */
export declare function decodeContributingSensors(value: string): ContributingSensorsPayload;
