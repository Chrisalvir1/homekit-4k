import { Buffer } from 'node:buffer';
/**
 * The command a Buffer Upload Command write carries.
 */
export declare const BufferUploadCommandType: {
    readonly START: 1;
    readonly START_AND_STOP: 2;
    readonly STOP: 3;
};
export type BufferUploadCommandType = (typeof BufferUploadCommandType)[keyof typeof BufferUploadCommandType];
/**
 * What a stopped upload does with its clip.
 */
export declare const BufferUploadStopAction: {
    readonly PAUSE: 1;
    readonly FINALIZE: 2;
};
export type BufferUploadStopAction = (typeof BufferUploadStopAction)[keyof typeof BufferUploadStopAction];
/**
 * The activity a Buffer Activity Command asks of the buffer.
 */
export declare const BufferActivity: {
    readonly SHOULD_RECORD: 1;
    readonly SHOULD_NOT_RECORD: 2;
};
export type BufferActivity = (typeof BufferActivity)[keyof typeof BufferActivity];
/**
 * The command a Buffer Event Command write carries.
 */
export declare const BufferEventCommandType: {
    readonly QUERY: 1;
    readonly ACKNOWLEDGE: 2;
};
export type BufferEventCommandType = (typeof BufferEventCommandType)[keyof typeof BufferEventCommandType];
/**
 * The type of an event in the camera event queue.
 */
export declare const CameraBufferEventType: {
    readonly CMAF_SESSION_START: 1;
    readonly CMAF_SESSION_STOP: 2;
    readonly MOTION: 3;
    readonly CMAF_ERROR: 4;
};
export type CameraBufferEventType = (typeof CameraBufferEventType)[keyof typeof CameraBufferEventType];
/**
 * The error a CMAF error event reports.
 */
export declare const CMAFError: {
    readonly NONE: 0;
    readonly UNKNOWN: 1;
    readonly CANNOT_FIND_HOST: 2;
    readonly CERT_CONNECTION_FAILURE: 3;
    readonly CANNOT_CERTIFY: 4;
    readonly INVALID_STATE: 5;
    readonly REQUIRES_RETRY: 6;
    readonly NO_RESPONSE: 7;
    readonly MAX_SESSION_TIME_EXCEEDED: 8;
    readonly CANCELED: 9;
    readonly MP4_ERROR: 10;
    readonly CONNECTION_FAILED: 11;
    readonly TIMEOUT: 12;
    readonly OUT_OF_RESOURCES: 13;
    readonly INVALID_DATA: 14;
    readonly HTTP_BAD_REQUEST: 15;
    readonly HTTP_INVALID_TOKEN: 16;
    readonly HTTP_CAMERA_ZONE_DISABLED: 17;
    readonly HTTP_MISMATCHED_TOKEN: 18;
    readonly HTTP_NOT_FOUND: 19;
    readonly HTTP_INIT_MISSING: 20;
    readonly HTTP_UNSUPPORTED_MEDIA_TYPE: 21;
    readonly HTTP_BLOCKED: 22;
    readonly HTTP_CERTIFICATE_EXPIRED: 23;
    readonly HTTP_INTERNAL_SERVER_ERROR: 24;
    readonly HTTP_SERVICE_UNAVAILABLE: 25;
    readonly HTTP_CAMERA_ZONE_DOES_NOT_EXIST: 26;
};
export type CMAFError = (typeof CMAFError)[keyof typeof CMAFError];
/**
 * A write to Buffer Upload Command, which asks for a recording from the buffer. The spec does not say which optional fields each command carries, which is why
 * the codec requires none of them.
 */
export interface BufferUploadCommandRequest {
    /**
     * The session's identifier. The spec's description calls it a UUID while its table types it uint64, and it is carried as the uint64 the table states.
     */
    sessionID: bigint;
    /**
     * The command.
     */
    command: BufferUploadCommandType;
    /**
     * The timestamp the uploaded clip begins at.
     */
    start?: bigint;
    /**
     * The timestamp the uploaded clip stops at.
     */
    stop?: bigint;
    /**
     * What the stopped upload does with its clip.
     */
    stopAction?: BufferUploadStopAction;
}
/**
 * The write response of Buffer Upload Command.
 */
export interface BufferUploadCommandResponse {
    /**
     * The ID of the uploaded clip.
     */
    clipID: bigint;
}
/**
 * A write to Buffer Activity Command, which asks the buffer to perform an activity.
 */
export interface BufferActivityCommandRequest {
    /**
     * The NTP timestamp the activity starts at.
     */
    start: bigint;
    /**
     * The activity's duration, in milliseconds.
     */
    duration: bigint;
    /**
     * The activity.
     */
    activity: BufferActivity;
}
/**
 * A write to Buffer Event Command, which fetches or acknowledges events from the camera event queue.
 */
export interface BufferEventCommandRequest {
    /**
     * The command.
     */
    command: BufferEventCommandType;
    /**
     * The sequence number the command names.
     */
    sequenceNumber: bigint;
    /**
     * The command's limit.
     */
    limit?: bigint;
}
/**
 * One event of the camera event queue, a union on its type.
 */
export type CameraBufferEvent = {
    /**
     * The event's sequence number.
     */
    sequenceNumber: bigint;
    /**
     * The event's type.
     */
    type: typeof CameraBufferEventType.CMAF_SESSION_START | typeof CameraBufferEventType.CMAF_SESSION_STOP;
    /**
     * The CMAF session that started or stopped.
     */
    cmafSessionID: bigint;
} | {
    /**
     * The event's sequence number.
     */
    sequenceNumber: bigint;
    /**
     * The event's type.
     */
    type: typeof CameraBufferEventType.MOTION;
    /**
     * Whether motion was active.
     */
    active: boolean;
} | {
    /**
     * The event's sequence number.
     */
    sequenceNumber: bigint;
    /**
     * The event's type.
     */
    type: typeof CameraBufferEventType.CMAF_ERROR;
    /**
     * The CMAF session the error concerns.
     */
    cmafSessionID: bigint;
    /**
     * The error.
     */
    cmafError: CMAFError;
};
/**
 * The write response of Buffer Event Command.
 */
export interface BufferEventCommandResponse {
    /**
     * One entry per event.
     */
    events: CameraBufferEvent[];
}
/**
 * One server certificate of a publishing point.
 */
export interface PublishingPointCertificate {
    /**
     * The certificate, in DER format.
     */
    certificate: Buffer;
}
/**
 * The value of Camera Recording Publishing Point: the URL and server certificates recorded clips are published to.
 */
export interface CameraRecordingPublishingPointPayload {
    /**
     * The CMAF publishing point URL, which the spec has end in a slash.
     */
    url: string;
    /**
     * The server's CA certificates.
     */
    serverCACertificates: PublishingPointCertificate[];
}
/**
 * Encodes a Buffer Upload Command write.
 * @param request - The write's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeBufferUploadCommandRequest(request: BufferUploadCommandRequest): string;
/**
 * Decodes a Buffer Upload Command write.
 * @param value - The base64 characteristic value.
 * @returns The write's model.
 */
export declare function decodeBufferUploadCommandRequest(value: string): BufferUploadCommandRequest;
/**
 * Encodes the write response of Buffer Upload Command.
 * @param response - The response's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeBufferUploadCommandResponse(response: BufferUploadCommandResponse): string;
/**
 * Decodes the write response of Buffer Upload Command.
 * @param value - The base64 characteristic value.
 * @returns The response's model.
 */
export declare function decodeBufferUploadCommandResponse(value: string): BufferUploadCommandResponse;
/**
 * Encodes a Buffer Activity Command write.
 * @param request - The write's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeBufferActivityCommandRequest(request: BufferActivityCommandRequest): string;
/**
 * Decodes a Buffer Activity Command write.
 * @param value - The base64 characteristic value.
 * @returns The write's model.
 */
export declare function decodeBufferActivityCommandRequest(value: string): BufferActivityCommandRequest;
/**
 * Encodes a Buffer Event Command write.
 * @param request - The write's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeBufferEventCommandRequest(request: BufferEventCommandRequest): string;
/**
 * Decodes a Buffer Event Command write.
 * @param value - The base64 characteristic value.
 * @returns The write's model.
 */
export declare function decodeBufferEventCommandRequest(value: string): BufferEventCommandRequest;
/**
 * Encodes the write response of Buffer Event Command.
 * @param response - The response's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeBufferEventCommandResponse(response: BufferEventCommandResponse): string;
/**
 * Decodes the write response of Buffer Event Command.
 * @param value - The base64 characteristic value.
 * @returns The response's model.
 */
export declare function decodeBufferEventCommandResponse(value: string): BufferEventCommandResponse;
/**
 * Encodes a Camera Recording Publishing Point value.
 * @param payload - The value's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeCameraRecordingPublishingPoint(payload: CameraRecordingPublishingPointPayload): string;
/**
 * Decodes a Camera Recording Publishing Point value.
 * @param value - The base64 characteristic value.
 * @returns The value's model.
 */
export declare function decodeCameraRecordingPublishingPoint(value: string): CameraRecordingPublishingPointPayload;
