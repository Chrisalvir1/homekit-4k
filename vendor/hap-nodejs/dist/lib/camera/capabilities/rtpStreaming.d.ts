/**
 * The command an RTP Streaming Control write carries.
 */
export declare const RTPStreamingCommand: {
    readonly END: 1;
    readonly START: 2;
};
export type RTPStreamingCommand = (typeof RTPStreamingCommand)[keyof typeof RTPStreamingCommand];
/**
 * The status of an RTP Streaming Control command.
 */
export declare const RTPStreamingStatus: {
    readonly SUCCESS: 0;
    readonly UNKNOWN_SESSION_IDENTIFIER: 1;
    /**
     * An end for a stream that is not started.
     */
    readonly NO_SUCH_STREAM: 2;
    readonly BUSY: 3;
    readonly ERROR: 4;
};
export type RTPStreamingStatus = (typeof RTPStreamingStatus)[keyof typeof RTPStreamingStatus];
/**
 * A write to RTP Streaming Control, a union on its command: only a start names the tiers and SSRCs of the stream, as the spec sends them only with one.
 */
export type RTPStreamingControlRequest = {
    /**
     * The UUID identifying the session, the one written to Setup Endpoints.
     */
    sessionIdentifier: string;
    /**
     * The command.
     */
    command: typeof RTPStreamingCommand.END;
} | {
    /**
     * The UUID identifying the session, the one written to Setup Endpoints.
     */
    sessionIdentifier: string;
    /**
     * The command.
     */
    command: typeof RTPStreamingCommand.START;
    /**
     * The identifier of the video tier to stream, one that Supported Video Stream Tiers advertises.
     */
    videoTier: number;
    /**
     * The SSRC of the video RTP stream.
     */
    videoSSRC: number;
    /**
     * The identifier of the audio tier to stream, one that Supported Audio Stream Tiers advertises.
     */
    audioTier: number;
    /**
     * The SSRC of the audio RTP stream.
     */
    audioSSRC: number;
};
/**
 * The status of an RTP Streaming Control command, which both its write response and the next read of the characteristic carry.
 */
export interface RTPStreamingControlResponse {
    /**
     * The UUID identifying the session, the one the command named.
     */
    sessionIdentifier: string;
    /**
     * The command's status.
     */
    status: RTPStreamingStatus;
}
/**
 * Encodes an RTP Streaming Control write.
 * @param request - The write's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeRTPStreamingControlRequest(request: RTPStreamingControlRequest): string;
/**
 * Decodes an RTP Streaming Control write. An end ignores any tier or SSRC field it carries.
 * @param value - The base64 characteristic value.
 * @returns The write's model.
 */
export declare function decodeRTPStreamingControlRequest(value: string): RTPStreamingControlRequest;
/**
 * Encodes the status of an RTP Streaming Control command.
 * @param response - The status's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeRTPStreamingControlResponse(response: RTPStreamingControlResponse): string;
/**
 * Decodes the status of an RTP Streaming Control command.
 * @param value - The base64 characteristic value.
 * @returns The status's model.
 */
export declare function decodeRTPStreamingControlResponse(value: string): RTPStreamingControlResponse;
