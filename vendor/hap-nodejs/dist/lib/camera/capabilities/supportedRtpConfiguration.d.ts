import type { SRTPCryptoSuites } from './setupEndpoints.js';
/**
 * Encodes the Supported RTP Configuration value for the suites a camera supports, in their order.
 * @param cryptoSuites - The supported SRTP crypto suites, at least one.
 * @returns The base64 TLV8 value.
 */
export declare function encodeSupportedRTPConfiguration(cryptoSuites: readonly SRTPCryptoSuites[]): string;
/**
 * Decodes a Supported RTP Configuration value into the suites it lists, in their order.
 * @param value - The base64 TLV8 value.
 * @returns The SRTP crypto suites.
 */
export declare function decodeSupportedRTPConfiguration(value: string): SRTPCryptoSuites[];
