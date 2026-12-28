import type { Buffer } from 'node:buffer';
import type { KeyObject } from 'node:crypto';
/**
 * The length of the nonce a hub writes to Camera Client CSR, in bytes.
 */
export declare const NONCE_LENGTH = 32;
/**
 * A certificate signing request with the signature of the nonce it answers, and the key that signed them.
 */
export interface SigningRequest {
    /**
     * The request, in DER format.
     */
    csr: Buffer;
    /**
     * The nonce's signature, ECDSA over SHA-256 of the nonce in the fixed-width 64-byte form.
     */
    nonceSignature: Buffer;
    /**
     * The private key the request asks a hub to certify, made for this request alone.
     */
    privateKey: KeyObject;
}
/**
 * Builds the RFC 2986 certificate signing request a hub certifies, in the shape the hubs accept: version 0, a subject of one common name, the key's
 * SubjectPublicKeyInfo, an empty attribute set, and the request signed with ECDSA and SHA-256 in the DER form X.509 carries. Each call makes a fresh P-256
 * key: the key signs exactly its own request and the one nonce of the call that made it, and never anything a caller chooses later.
 * @param nonce - The nonce the hub wrote, which must be {@link NONCE_LENGTH} bytes long.
 * @param subject - The common name of the request's subject.
 * @returns The request, the nonce's signature and the private key.
 */
export declare function createSigningRequest(nonce: Uint8Array, subject: string): Promise<SigningRequest>;
