import type { CameraView } from '../camera-ui/CameraUiAdapter.ts';
import type { SessionView } from '../sessions/SessionManager.ts';
import type { BuildInfo } from '../version/VersionManager.ts';
import type { LogRecord } from '../types/diagnostics.ts';
import type { VideoEvidence, VideoSessionPlan, VideoSourceInspection } from '../types/media.ts';
export interface VideoDiagnosticSnapshot {
  latestCaptureSummary?: { ES: string; EN: string };
  mediaLabJobs: MediaLabJob[];
  mediaLabSamples: VideoMediaLabSampleSummary[];
  sources: Array<{ cameraId: string; sources: VideoSourceInspection[] }>;
  plans: VideoSessionPlan[];
  evidence: Record<string, VideoEvidence[]>;
}
export type VideoMediaLabSampleSummary = Pick<import('../camera-ui/CameraUiAdapter.ts').VideoMediaLabSample,
  'sessionId' | 'cameraId' | 'sourceId' | 'format' | 'codec' | 'startedAt' | 'durationMs' | 'videoOnly' | 'status' |
  'failureStage' | 'cleanupError' | 'error' | 'packetCount' | 'fragmentCount' | 'fmp4Track' | 'fmp4SampleCount' |
  'h264AccessUnitCount' | 'h264IncompleteAccessUnits' | 'h264LostPackets' | 'hevcAccessUnitCount' |
  'hevcIncompleteAccessUnits' | 'hevcLostPackets' | 'hevcPacketizationTypes' | 'fixtureId' | 'sourceAuCount' |
  'outputAuCount' | 'matchedAuCount' | 'mismatchedAuCount' | 'mismatchCount' | 'unmatchedAuCount' | 'incompleteAuCount' |
  'lostPacketCount' | 'matchRatio' | 'consecutiveMatchCount' | 'matchDurationMs' | 'distinctMatchedAuCount' |
  'hasAlignedKeyframe' | 'firstMatchedSourceIndex' | 'firstMatchedOutputIndex' | 'sourceSequenceDigest' |
  'outputSequenceDigest' | 'bitstreamEvidence' | 'pipelineTrace' | 'classification' | 'displaySummary' | 'stageTimings'> &
  { processingTraceState: 'NOT_EXPOSED'; reason: string };
export interface MediaLabJob {
  jobId: string;
  cameraId: string;
  sourceId: string;
  format: 'RTP' | 'FMP4';
  stage?: string;
  state: 'RUNNING' | 'COMPLETE' | 'FAILED';
  startedAt: string;
  completedAt?: string;
  sessionId?: string;
  classification?: string;
  error?: string;
}
export interface AdminSnapshot {
  overview: { name: string; phase: 3; state: 'NATIVE_VIDEO_ENGINE'; cameraUiVersion: string | null; sdkVersion: string | null;
    electronVersion: string | null; opensslVersion: string | null; nativeChaCha20Poly1305: boolean;
    emptyState?: string; nodeVersion: string;
    hapInspection?: { state: string; initialized: boolean; available: boolean; cryptoProvider: 'NATIVE' | 'PORTABLE' | 'UNAVAILABLE';
      hapVersion?: string; symbols: readonly string[] };
    platform: string; architecture: string; cameras: number; activeSessions: number };
  cameras: CameraView[];
  videoDiagnostics: VideoDiagnosticSnapshot;
  sessions: SessionView[];
  diagnostics: LogRecord[];
  versions: BuildInfo & { updateStatus: 'NOT_CONFIGURED' };
  featureFlags: unknown;
}
