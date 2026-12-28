import { Buffer } from 'node:buffer';
/**
 * @group Camera
 */
export declare enum SRTPCryptoSuites {
    AES_CM_128_HMAC_SHA1_80 = 0,
    AES_CM_256_HMAC_SHA1_80 = 1,
    NONE = 2
}
export declare const SRTP_CRYPTO_SUITES_VALUES: ReadonlySet<number>;
/**
 * The status a Setup Endpoints answer carries.
 */
export declare enum SetupEndpointsStatus {
    SUCCESS = 0,
    /**
     * Every stream the service offers is in use.
     */
    BUSY = 1,
    ERROR = 2
}
/**
 * The address and RTP ports of one end of a streaming session: the controller's in a Setup Endpoints write, the accessory's in its answer.
 */
export interface SetupEndpointsAddress {
    /**
     * The IP version of the address, which the answer's address shares with the write's.
     */
    addressVersion: 'ipv4' | 'ipv6';
    /**
     * The IP address.
     */
    address: string;
    /**
     * The port that receives the video RTP stream.
     */
    videoRTPPort: number;
    /**
     * The port that receives the audio RTP stream, present even when audio and video share one port.
     */
    audioRTPPort: number;
}
/**
 * The SRTP crypto suite and keys of one stream of a session.
 */
export interface SRTPParameters {
    /**
     * The crypto suite.
     */
    cryptoSuite: SRTPCryptoSuites;
    /**
     * The master key: 16 bytes for AES_CM_128_HMAC_SHA1_80, 32 for AES_256_CM_HMAC_SHA1_80, and zero-length for the Disabled suite.
     */
    masterKey: Buffer;
    /**
     * The master salt: 14 bytes, and zero-length for the Disabled suite.
     */
    masterSalt: Buffer;
}
/**
 * A write to Setup Endpoints: the controller's end of a streaming session and the SRTP parameters of each stream.
 */
export interface SetupEndpointsRequest {
    /**
     * The UUID identifying the session.
     */
    sessionIdentifier: string;
    /**
     * The controller's address and ports.
     */
    controllerAddress: SetupEndpointsAddress;
    /**
     * The SRTP parameters of the video stream.
     */
    videoSRTPParameters: SRTPParameters;
    /**
     * The SRTP parameters of the audio stream.
     */
    audioSRTPParameters: SRTPParameters;
}
/**
 * The answer a read of Setup Endpoints carries, a union on its status: only a success names the accessory's end of the session, and a busy or an error
 * names the session it answers when there is one, an error answering a read before any write naming none.
 */
export type SetupEndpointsResponse = {
    /**
     * The status.
     */
    status: SetupEndpointsStatus.SUCCESS;
    /**
     * The UUID identifying the session, the one the write named.
     */
    sessionIdentifier: string;
    /**
     * The accessory's address and ports, its IP version the write's.
     */
    accessoryAddress: SetupEndpointsAddress;
    /**
     * The SRTP parameters of the video stream.
     */
    videoSRTPParameters: SRTPParameters;
    /**
     * The SRTP parameters of the audio stream.
     */
    audioSRTPParameters: SRTPParameters;
    /**
     * The SSRC of the video RTP stream.
     */
    videoSSRC: number;
    /**
     * The SSRC of the audio RTP stream.
     */
    audioSSRC: number;
} | {
    /**
     * The status.
     */
    status: SetupEndpointsStatus.BUSY | SetupEndpointsStatus.ERROR;
    /**
     * The UUID identifying the session, the one the write named, absent from an answer to a read before any write.
     */
    sessionIdentifier?: string;
};
/**
 * Decodes a Setup Endpoints write, checking every field before the caller changes any state.
 * @param value - The base64 characteristic value.
 * @returns The write's model.
 */
export declare function decodeSetupEndpointsRequest(value: string): SetupEndpointsRequest;
/**
 * Encodes a Setup Endpoints answer.
 * @param response - The answer's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeSetupEndpointsResponse(response: SetupEndpointsResponse): string;
export declare const SETUP_ENDPOINTS_ERROR: string;
/**
 * Encodes a Setup Endpoints write, as a controller sends it.
 * @param request - The write's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeSetupEndpointsRequest(request: SetupEndpointsRequest): string;
/**
 * Decodes a Setup Endpoints answer, as a controller reads it.
 * @param value - The base64 characteristic value.
 * @returns The answer's model.
 */
export declare function decodeSetupEndpointsResponse(value: string): SetupEndpointsResponse;
