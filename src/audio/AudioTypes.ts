export type AudioCodec = 'PCMA' | 'PCMU' | 'AAC' | 'OPUS' | 'PCM' | 'UNKNOWN';
export const audioRoutes = ['CLASSIC_CAMERA_AUDIO', 'MULTI_TIER_RTP_AUDIO', 'WEBRTC_AUDIO', 'SECURE_VIDEO_AUDIO', 'HKSV_RECORDING_AUDIO'] as const;
export type AudioRoute = typeof audioRoutes[number];
export type AudioClassification = 'AUDIO_PASSTHROUGH_VERIFIED' | 'AUDIO_REPACKETIZATION' | 'AUDIO_TRANSCODING' |
  'AUDIO_ONLY_TRANSCODING' | 'CLOCK_RATE_MISMATCH' | 'AUDIO_MISSING' | 'UNKNOWN_NOT_VERIFIED';
export interface AudioSourceInspection {
  sourceId: string; codec: AudioCodec; sampleRate?: number; channels?: number;
  rtpClockRate?: number; payloadType?: number; profile?: string;
  provenance: 'DECLARED' | 'PROBED' | 'OBSERVED'; warnings: string[];
}
export interface AudioTarget {
  route: AudioRoute; codec: 'OPUS' | 'AAC'; sampleRate: number; channels: 1 | 2;
  rtpClockRate?: number; packetDurationMs?: number; bitrate: number;
  profile?: 'AAC_LC' | 'AAC_ELD'; capabilitySource: string; laboratoryOnly: boolean;
}
export interface AudioTranscodePlan {
  input: AudioSourceInspection; output: AudioTarget; decode: boolean; resample: boolean;
  encode: boolean; plannedProcessing: 'TRANSCODE' | 'COPY_CANDIDATE' | 'UNKNOWN';
  video: 'KEEP_EXISTING_VIDEO_POLICY';
}
export interface LiveAudioPlan extends AudioTranscodePlan { kind: 'LIVE'; allowed: boolean; reason: string }
export interface RecordingAudioPlan extends AudioTranscodePlan { kind: 'RECORDING'; allowed: boolean; reason: string }
export interface AudioPacketObservation {
  sequenceNumber: number; timestamp: number; payloadType: number; ssrc: number;
  packetDurationMs: number; receivedAtMs: number;
}
export interface AudioClockEvidence {
  /** A passing status only covers RTP packet/clock continuity, not audio fidelity or real-time pacing. */
  verificationScope: 'RTP_TIMESTAMP_CONTINUITY_ONLY';
  status: 'VERIFIED' | 'CLOCK_RATE_MISMATCH' | 'SEQUENCE_GAP' | 'TIMESTAMP_DISCONTINUITY' | 'UNKNOWN_NOT_VERIFIED';
  clockRate: number; packetCount: number; firstTimestamp?: number; lastTimestamp?: number;
  expectedTimestampDelta: number; observedTimestampDelta: number; payloadDurationMs: number;
  wallClockDurationMs: number; sequenceGaps: number; reorderedPackets: number;
  timestampErrors: number;
  /** First bounded timestamp anomalies; retained to diagnose observed clock mismatches. */
  timestampAnomalies: Array<{ packetIndex: number; previousSequenceNumber: number; sequenceNumber: number;
    expectedDeltaTicks: number; observedDeltaTicks: number }>;
  timestampAnomaliesTruncated: boolean;
  /** Informational receive-window delta; callback scheduling can differ from media time. Not part of status. */
  durationDriftMs: number;
}
