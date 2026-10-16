export const StreamProcessingMode = {
  VERIFIED_PASSTHROUGH: 'VERIFIED_PASSTHROUGH',
  REMUX_REPACKETIZATION: 'REMUX_REPACKETIZATION',
  VIDEO_TRANSCODING: 'VIDEO_TRANSCODING',
  AUDIO_ONLY_TRANSCODING: 'AUDIO_ONLY_TRANSCODING',
  UNKNOWN_NOT_VERIFIED: 'UNKNOWN_NOT_VERIFIED',
} as const;
export type StreamProcessingMode = typeof StreamProcessingMode[keyof typeof StreamProcessingMode];
export interface StreamCapabilities {
  sourceId: string;
  roles?: ('DEFAULT' | 'HIGH' | 'MEDIUM' | 'LOW')[];
  videoCodec?: string;
  audioCodec?: string;
  audioCodecs?: string[];
  width?: number;
  height?: number;
  fps?: number;
  bitrate?: number;
  audioSampleRate?: number;
  channels?: number;
  talkbackDeclared?: boolean;
  profile?: string;
  level?: string;
  provenance: 'HOST_DECLARATION' | 'MEASUREMENT';
}
export interface StreamEvidence {
  sessionId: string;
  observedAt: string;
  kind: 'HOST_DECLARATION' | 'PROCESSING_TRACE' | 'BITSTREAM_COMPARISON';
  detail: string;
}
export interface MediaDecision {
  allowed: boolean;
  processing: StreamProcessingMode;
  requiresConsent: boolean;
  reason: string;
}
