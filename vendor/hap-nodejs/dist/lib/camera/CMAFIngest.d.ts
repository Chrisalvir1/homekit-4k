import type { BufferUploadCommandRequest, CMAFError } from "./SecureVideoTypes.js";
import type { CMAFContentKey } from "./CMAFEncryption.js";
import type { CMAFTrack, CMAFTrackSegment } from "./CMAFTracks.js";
import type { CMAFRecordingDelegate, SecureVideoIngestCredentials, SecureVideoUserAgent } from "../controller/SecureVideoController.js";

export interface CMAFIngestContext {
  userAgent(): string;
  credentials(): SecureVideoIngestCredentials;
  nextSessionNumber(): bigint;
  contentKey(): CMAFContentKey | undefined;
  sensorUUID(): string;
  reportSessionStart(cmafSessionId: bigint): void;
  reportSessionStop(cmafSessionId: bigint): void;
  reportError(cmafSessionId: bigint, error: CMAFError, detail?: string): void;
  diagnostic?: (stage: string, details: Record<string, string | number | boolean>) => void;
}

export interface CMAFSessionData {
  key?: CMAFContentKey;
  sensorUUID?: string;
  start?: Date;
}

export declare function formatDuration(seconds: number): string;
export declare function formatUserAgent(agent: SecureVideoUserAgent): string;
export declare function buildMultivariantPlaylist(tracks: CMAFTrack[], segments: CMAFTrackSegment[][], sessionData?: CMAFSessionData): string;
export declare function buildMediaPlaylist(track: CMAFTrack, targetDuration: number, durations?: number[], key?: CMAFContentKey): string;
export declare function mapStatus(status: number): CMAFError;

export declare class CMAFIngest {
  constructor(delegate: CMAFRecordingDelegate, context: CMAFIngestContext);
  handleUploadCommand(request: BufferUploadCommandRequest): bigint;
  destroy(): void;
}
