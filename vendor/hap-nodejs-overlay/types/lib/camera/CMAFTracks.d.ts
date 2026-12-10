import type { Buffer } from "node:buffer";

export interface CMAFTrack {
  id: number;
  kind: "video" | "audio";
  name: string;
  timescale: number;
  codecs?: string;
  width?: number;
  height?: number;
  channels?: number;
  init: Buffer;
  defaultSampleDuration: number;
  defaultSampleFlags: number;
}

export interface CMAFTrackSegment {
  track: CMAFTrack;
  data: Buffer;
  duration: number;
  samples: number;
  startsWithSync: boolean;
}

export declare function splitInitSegment(init: Buffer): CMAFTrack[];
export declare function producerTime(segment: Buffer): Date | undefined;
export declare function splitMediaSegment(segment: Buffer, tracks: CMAFTrack[]): CMAFTrackSegment[];
