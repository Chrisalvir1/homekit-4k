import type { Buffer } from 'node:buffer';
/**
 * The value a controller writes to Camera Key, which the accessory never serves back.
 */
export interface CameraKeyPayload {
    /**
     * The key data.
     */
    key: Buffer;
    /**
     * The key number.
     */
    keyNumber: bigint;
}
/**
 * The value of Camera Key ID: the identifier of the accessory's key.
 */
export interface CameraKeyIDPayload {
    /**
     * The key's identifier.
     */
    keyID: bigint;
}
/**
 * A write to Camera Client CSR, which asks for a certificate signing request.
 */
export interface CameraClientCSRRequest {
    /**
     * The nonce, a random 32-byte string.
     */
    nonce: Buffer;
}
/**
 * The write response of Camera Client CSR.
 */
export interface CameraClientCSRResponse {
    /**
     * The certificate signing request, in DER format.
     */
    csr: Buffer;
    /**
     * The elliptic curve signature of the nonce, made with the CSR's private key.
     */
    nonceSignature: Buffer;
}
/**
 * A write to Camera Client Certificate, which provides the client certificate.
 */
export interface CameraClientCertificateRequest {
    /**
     * The issued client certificate, in DER format.
     */
    clientCertificate: Buffer;
    /**
     * The certificate authority of the client certificate, in DER format.
     */
    ca: Buffer;
}
/**
 * The value of Camera Client Certificate Status.
 */
export interface CameraClientCertificateStatusPayload {
    /**
     * Whether the client certificate is expiring or has expired, which means it needs an update.
     */
    needsUpdate: boolean;
}
/**
 * Encodes a Camera Key value.
 * @param payload - The value's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeCameraKey(payload: CameraKeyPayload): string;
/**
 * Decodes a Camera Key value.
 * @param value - The base64 characteristic value.
 * @returns The value's model.
 */
export declare function decodeCameraKey(value: string): CameraKeyPayload;
/**
 * Encodes a Camera Key ID value.
 * @param payload - The value's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeCameraKeyID(payload: CameraKeyIDPayload): string;
/**
 * Decodes a Camera Key ID value.
 * @param value - The base64 characteristic value.
 * @returns The value's model.
 */
export declare function decodeCameraKeyID(value: string): CameraKeyIDPayload;
/**
 * Encodes a Camera Client CSR write.
 * @param request - The write's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeCameraClientCSRRequest(request: CameraClientCSRRequest): string;
/**
 * Decodes a Camera Client CSR write.
 * @param value - The base64 characteristic value.
 * @returns The write's model.
 */
export declare function decodeCameraClientCSRRequest(value: string): CameraClientCSRRequest;
/**
 * Encodes the write response of Camera Client CSR.
 * @param response - The response's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeCameraClientCSRResponse(response: CameraClientCSRResponse): string;
/**
 * Decodes the write response of Camera Client CSR.
 * @param value - The base64 characteristic value.
 * @returns The response's model.
 */
export declare function decodeCameraClientCSRResponse(value: string): CameraClientCSRResponse;
/**
 * Encodes a Camera Client Certificate write.
 * @param request - The write's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeCameraClientCertificateRequest(request: CameraClientCertificateRequest): string;
/**
 * Decodes a Camera Client Certificate write.
 * @param value - The base64 characteristic value.
 * @returns The write's model.
 */
export declare function decodeCameraClientCertificateRequest(value: string): CameraClientCertificateRequest;
/**
 * Encodes a Camera Client Certificate Status value.
 * @param payload - The value's model.
 * @returns The base64 characteristic value.
 */
export declare function encodeCameraClientCertificateStatus(payload: CameraClientCertificateStatusPayload): string;
/**
 * Decodes a Camera Client Certificate Status value.
 * @param value - The base64 characteristic value.
 * @returns The value's model.
 */
export declare function decodeCameraClientCertificateStatus(value: string): CameraClientCertificateStatusPayload;
