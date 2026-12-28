import { Buffer } from 'node:buffer';
/**
 * The status of a WebRTC Solicit Offer write.
 */
export declare const WebRTCSolicitOfferStatus: {
    readonly SUCCESS: 0;
    readonly PRIVACY_MODE_ACTIVE: 1;
    readonly ERROR: 2;
};
export type WebRTCSolicitOfferStatus = (typeof WebRTCSolicitOfferStatus)[keyof typeof WebRTCSolicitOfferStatus];
/**
 * The status of a command on a WebRTC session, which the Provide Answer, Streaming Control, Reoffer and Update Session responses carry.
 */
export declare const WebRTCStreamingStatus: {
    readonly SUCCESS: 0;
    readonly UNKNOWN_SESSION_IDENTIFIER: 1;
    readonly BUSY: 2;
    readonly ERROR: 3;
};
export type WebRTCStreamingStatus = (typeof WebRTCStreamingStatus)[keyof typeof WebRTCStreamingStatus];
/**
 * The command a WebRTC Streaming Control write carries.
 */
export declare const WebRTCStreamingCommand: {
    readonly END: 1;
};
export type WebRTCStreamingCommand = (typeof WebRTCStreamingCommand)[keyof typeof WebRTCStreamingCommand];
/**
 * The options of a WebRTC offer.
 */
export interface WebRTCOfferOptions {
    /**
     * Whether the controller requests end-to-end media encryption for the session. A Solicit Offer or Reoffer write that carries no options reads as false.
     */
    sframeEnabled: boolean;
}
/**
 * One ICE candidate of a WebRTC session.
 */
export interface WebRTCICECandidate {
    /**
     * The RFC 8825-compliant ICE candidate.
     */
    candidate: string;
    /**
     * The media stream identification tag of the media stream the candidate is associated with, absent when there is none.
     */
    sdpMid?: string;
    /**
     * The zero-based index of the media description (RFC 8866) the candidate is associated with, absent when there is none.
     */
    sdpMLineIndex?: number;
}
/**
 * One SFrame key.
 */
export interface SFrameKeyData {
    /**
     * The raw key data.
     */
    key: Buffer;
    /**
     * The SFrame key ID.
     */
    kid: bigint;
}
/**
 * The ID of one SFrame key.
 */
export interface SFrameKID {
    /**
     * The SFrame key ID.
     */
    kid: bigint;
}
/**
 * A write to WebRTC Solicit Offer, which solicits a streaming offer.
 */
export interface WebRTCSolicitOfferRequest {
    /**
     * The offer's options.
     */
    options: WebRTCOfferOptions;
}
/**
 * The write response of WebRTC Solicit Offer, a union on its status: only a success carries the offer.
 */
export type WebRTCSolicitOfferResponse = {
    /**
     * The status.
     */
    status: typeof WebRTCSolicitOfferStatus.SUCCESS;
    /**
     * The UUID identifying the session.
     */
    sessionIdentifier: string;
    /**
     * The RFC 8866-compliant SDP offer.
     */
    sdpOffer: string;
    /**
     * The ICE candidates the offer does not carry.
     */
    additionalCandidates: WebRTCICECandidate[];
    /**
     * The SFrame key of the session's media.
     */
    sframeConfiguration?: SFrameKeyData;
} | {
    /**
     * The status.
     */
    status: typeof WebRTCSolicitOfferStatus.PRIVACY_MODE_ACTIVE | typeof WebRTCSolicitOfferStatus.ERROR;
};
/**
 * A write to WebRTC Provide Answer, which carries the answer to a session's offer.
 */
export interface WebRTCProvideAnswerRequest {
    /**
     * The UUID identifying the session.
     */
    sessionIdentifier: string;
    /**
     * The RFC 8866-compliant SDP answer.
     */
    sdpAnswer: string;
    /**
     * The ICE candidates the answer does not carry.
     */
    additionalCandidates: WebRTCICECandidate[];
}
/**
 * The write response of WebRTC Provide Answer, WebRTC Streaming Control and WebRTC Update Session, whose tables are the same.
 */
export interface WebRTCSessionStatusResponse {
    /**
     * The UUID identifying the session.
     */
    sessionIdentifier: string;
    /**
     * The command's status.
     */
    status: WebRTCStreamingStatus;
}
/**
 * A write to WebRTC Streaming Control, which controls a session's stream.
 */
export interface WebRTCStreamingControlRequest {
    /**
     * The UUID identifying the session.
     */
    sessionIdentifier: string;
    /**
     * The command.
     */
    command: WebRTCStreamingCommand;
}
/**
 * A write to WebRTC Reoffer, which renegotiates an existing session.
 */
export interface WebRTCReofferRequest {
    /**
     * The UUID identifying the session.
     */
    sessionIdentifier: string;
    /**
     * The RFC 8866-compliant SDP offer.
     */
    sdpOffer: string;
    /**
     * The offer's options.
     */
    options: WebRTCOfferOptions;
}
/**
 * The write response of WebRTC Reoffer, a union on its status: only a success carries the answer.
 */
export type WebRTCReofferResponse = {
    /**
     * The UUID identifying the session.
     */
    sessionIdentifier: string;
    /**
     * The status.
     */
    status: typeof WebRTCStreamingStatus.SUCCESS;
    /**
     * The RFC 8866-compliant SDP answer.
     */
    sdpAnswer: string;
    /**
     * The SFrame key of the session's media.
     */
    sframeConfiguration?: SFrameKeyData;
} | {
    /**
     * The UUID identifying the session.
     */
    sessionIdentifier: string;
    /**
     * The status.
     */
    status: typeof WebRTCStreamingStatus.UNKNOWN_SESSION_IDENTIFIER | typeof WebRTCStreamingStatus.BUSY | typeof WebRTCStreamingStatus.ERROR;
};
/**
 * A write to WebRTC Update Session, which updates the receive keys of an existing session.
 */
export interface WebRTCUpdateSessionRequest {
    /**
     * The UUID identifying the session.
     */
    sessionIdentifier: string;
    /**
     * The SFrame receive keys to add.
     */
    receiveKeysToAdd: SFrameKeyData[];
    /**
     * The SFrame key IDs of the receive keys to remove.
     */
    receiveKIDsToRemove: SFrameKID[];
}
/**
 * Encodes a WebRTC Solicit Offer write.
 * @param request - The write's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeWebRTCSolicitOfferRequest(request: WebRTCSolicitOfferRequest): string;
/**
 * Decodes a WebRTC Solicit Offer write. A write without its Options field, the empty value among them, reads as not requesting SFrame.
 * @param value - The base64 characteristic value.
 * @returns The write's model.
 */
export declare function decodeWebRTCSolicitOfferRequest(value: string): WebRTCSolicitOfferRequest;
/**
 * Encodes the write response of WebRTC Solicit Offer.
 * @param response - The response's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeWebRTCSolicitOfferResponse(response: WebRTCSolicitOfferResponse): string;
/**
 * Decodes the write response of WebRTC Solicit Offer. A status other than success ignores any other field it carries.
 * @param value - The base64 characteristic value.
 * @returns The response's model.
 */
export declare function decodeWebRTCSolicitOfferResponse(value: string): WebRTCSolicitOfferResponse;
/**
 * Encodes a WebRTC Provide Answer write.
 * @param request - The write's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeWebRTCProvideAnswerRequest(request: WebRTCProvideAnswerRequest): string;
/**
 * Decodes a WebRTC Provide Answer write.
 * @param value - The base64 characteristic value.
 * @returns The write's model.
 */
export declare function decodeWebRTCProvideAnswerRequest(value: string): WebRTCProvideAnswerRequest;
/**
 * Encodes the write response of WebRTC Provide Answer, WebRTC Streaming Control or WebRTC Update Session.
 * @param response - The response's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeWebRTCSessionStatusResponse(response: WebRTCSessionStatusResponse): string;
/**
 * Decodes the write response of WebRTC Provide Answer, WebRTC Streaming Control or WebRTC Update Session.
 * @param value - The base64 characteristic value.
 * @returns The response's model.
 */
export declare function decodeWebRTCSessionStatusResponse(value: string): WebRTCSessionStatusResponse;
/**
 * Encodes a WebRTC Streaming Control write.
 * @param request - The write's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeWebRTCStreamingControlRequest(request: WebRTCStreamingControlRequest): string;
/**
 * Decodes a WebRTC Streaming Control write.
 * @param value - The base64 characteristic value.
 * @returns The write's model.
 */
export declare function decodeWebRTCStreamingControlRequest(value: string): WebRTCStreamingControlRequest;
/**
 * Encodes a WebRTC Reoffer write.
 * @param request - The write's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeWebRTCReofferRequest(request: WebRTCReofferRequest): string;
/**
 * Decodes a WebRTC Reoffer write. A write without its Options field reads as not requesting SFrame, while its Session Identifier and SDP Offer are
 * required.
 * @param value - The base64 characteristic value.
 * @returns The write's model.
 */
export declare function decodeWebRTCReofferRequest(value: string): WebRTCReofferRequest;
/**
 * Encodes the write response of WebRTC Reoffer.
 * @param response - The response's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeWebRTCReofferResponse(response: WebRTCReofferResponse): string;
/**
 * Decodes the write response of WebRTC Reoffer. A status other than success ignores any answer or SFrame field it carries.
 * @param value - The base64 characteristic value.
 * @returns The response's model.
 */
export declare function decodeWebRTCReofferResponse(value: string): WebRTCReofferResponse;
/**
 * Encodes a WebRTC Update Session write.
 * @param request - The write's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeWebRTCUpdateSessionRequest(request: WebRTCUpdateSessionRequest): string;
/**
 * Decodes a WebRTC Update Session write.
 * @param value - The base64 characteristic value.
 * @returns The write's model.
 */
export declare function decodeWebRTCUpdateSessionRequest(value: string): WebRTCUpdateSessionRequest;
