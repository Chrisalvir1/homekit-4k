import type { Buffer } from "node:buffer";

export declare const CMAF_ENCRYPTION_METHOD = "AES-256-GCM";

export interface CMAFContentKey {
  id: string;
  uri: string;
  key: Buffer;
}

export declare function deriveContentKey(cameraKey: Buffer, keyNumber: bigint, ratchet?: number): CMAFContentKey;
export declare function sealObject(key: CMAFContentKey, data: Buffer): Buffer;
export declare function sealTimestamp(key: CMAFContentKey, date: Date): string;
