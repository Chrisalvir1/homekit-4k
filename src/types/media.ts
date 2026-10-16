export const StreamProcessingMode = {
  VERIFIED_PASSTHROUGH: 'VERIFIED_PASSTHROUGH',
  REMUX_REPACKETIZATION: 'REMUX_REPACKETIZATION',
  VIDEO_TRANSCODING: 'VIDEO_TRANSCODING',
  AUDIO_ONLY_TRANSCODING: 'AUDIO_ONLY_TRANSCODING',
  UNKNOWN_NOT_VERIFIED: 'UNKNOWN_NOT_VERIFIED',
} as const;
export type StreamProcessingMode = typeof StreamProcessingMode[keyof typeof StreamProcessingMode];
export const VIDEO_SOURCE_ROLES = ['DEFAULT', 'HIGH', 'MEDIUM', 'LOW'] as const;
export type VideoSourceRole = typeof VIDEO_SOURCE_ROLES[number];
export const VIDEO_ROUTES = ['CLASSIC_CAMERA', 'MULTI_TIER_RTP', 'WEBRTC', 'SECURE_VIDEO'] as const;
export type VideoRoute = typeof VIDEO_ROUTES[number];
export type VideoCodec = 'H264' | 'HEVC' | 'VP8' | 'VP9' | 'AV1' | 'JPEG' | 'RAW' | 'UNKNOWN';
export type MetadataProvenance = 'DECLARED' | 'PROBED' | 'OBSERVED' | 'VERIFIED';
export type EvidenceValue<T> = { value: T; provenance: MetadataProvenance; observedAt?: string };
export interface VideoSourceInspection {
  sourceId: string;
  role: VideoSourceRole;
  roles?: readonly VideoSourceRole[];
  codec?: EvidenceValue<VideoCodec>;
  width?: EvidenceValue<number>;
  height?: EvidenceValue<number>;
  fps?: EvidenceValue<number>;
  bitrate?: EvidenceValue<number>;
  profile?: EvidenceValue<string>;
  level?: EvidenceValue<string>;
  pixelFormat?: EvidenceValue<string>;
  inspectedAt: string;
  probeStatus: 'NOT_REQUESTED' | 'AVAILABLE' | 'UNAVAILABLE' | 'FAILED' | 'TIMED_OUT';
  warnings: string[];
}
export interface VideoRouteCapabilities {
  route: VideoRoute;
  /** Only populate from an implemented, documented target capability. */
  supportedCodecs?: readonly VideoCodec[];
  implementationReady: boolean;
  source: string;
}
export interface VideoRequirement {
  cameraId: string;
  requestedRole: VideoSourceRole;
  requestedRoute: VideoRoute;
  routeCapabilities?: VideoRouteCapabilities;
  allowVideoTranscoding?: boolean;
}
export interface VideoDecision {
  cameraId: string;
  sourceId?: string;
  requestedRole: VideoSourceRole;
  requestedRoute: VideoRoute;
  selectedRoute?: VideoRoute;
  selectedRole?: VideoSourceRole;
  processing: StreamProcessingMode;
  allowed: boolean;
  requiresConsent: boolean;
  reasonCode: 'ROUTE_NOT_READY' | 'NO_SOURCE' | 'SOURCE_SELECTED' | 'CODEC_UNKNOWN' | 'WHY_INCOMPATIBLE' | 'TRANSCODING_REQUIRED' | 'EVIDENCE_INSUFFICIENT';
  reason: string;
  recommendedAlternatives: string[];
  evidence: readonly VideoEvidence[];
  input: VideoSourceInspection | null;
  generatedAt: string;
}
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
export type VideoEvidence =
  | { sessionId: string; observedAt: string; kind: 'DECLARATION'; detail: string }
  | { sessionId: string; observedAt: string; kind: 'PROBE'; codec?: VideoCodec; profile?: string; level?: string }
  | { sessionId: string; observedAt: string; kind: 'PROCESSING_TRACE'; operation: 'PACKET_COPY' | 'BITSTREAM_FILTER' | 'REMUX' | 'RTP_REPACKETIZATION' | 'DECODER' | 'ENCODER' }
  | { sessionId: string; observedAt: string; kind: 'SOURCE_OUTPUT_COMPARISON'; fixtureId: string; outputFormat: 'RTP' | 'FMP4';
      codec: 'H264' | 'HEVC'; status: 'VERIFIED' | 'OBSERVED' | 'MISMATCHED' | 'NOT_AVAILABLE'; sourceAuCount: number; outputAuCount: number;
      matchedAuCount: number; mismatchedAuCount: number; mismatchCount: number; unmatchedAuCount: number;
      incompleteAuCount: number; lostPacketCount: number; matchRatio: number;
      consecutiveMatchCount: number; matchDurationMs: number; distinctMatchedAuCount: number;
      hasAlignedKeyframe: boolean;
      sourceSequenceDigest: string; outputSequenceDigest: string; processingTraceState: 'NOT_EXPOSED' | 'OBSERVED'; reason: string }
  | { sessionId: string; observedAt: string; kind: 'BITSTREAM_COMPARISON'; normalization: readonly ('CONTAINER' | 'ANNEX_B_LENGTH_PREFIX' | 'PARAMETER_SET_PLACEMENT' | 'TIMESTAMPS' | 'RTP_PACKETIZATION' | 'FRAGMENTATION')[]; inputAccessUnitDigest: string; outputAccessUnitDigest: string; matchedAccessUnits: number };
export interface MediaDecision {
  allowed: boolean;
  processing: StreamProcessingMode;
  requiresConsent: boolean;
  reason: string;
}

export interface VideoSessionPlan {
  sessionId: string;
  cameraId: string;
  sourceId?: string;
  route: VideoRoute;
  decision: VideoDecision;
  audioEnabled: false;
  state: 'CREATED' | 'PREPARING' | 'READY' | 'STREAMING' | 'STOPPING' | 'STOPPED' | 'FAILED';
  createdAt: string;
  endTime?: string;
  errors: { code: string; message: string; timestamp: string }[];
  warnings: string[];
}
