import type { CameraView } from '../camera-ui/CameraUiAdapter.ts';
import type { SessionView } from '../sessions/SessionManager.ts';
import type { BuildInfo } from '../version/VersionManager.ts';
import type { LogRecord } from '../types/diagnostics.ts';
import type { AccessoryView } from '../accessories/CameraAccessoryManager.ts';
import type { VideoEvidence, VideoSessionPlan, VideoSourceInspection } from '../types/media.ts';
export interface VideoDiagnosticSnapshot {
  runId: string;
  latestCaptureSummary?: { ES: string; EN: string };
  mediaLabJobs: MediaLabJob[];
  mediaLabAttempts: MediaLabAttempt[];
  mediaLabSamples: VideoMediaLabSampleSummary[];
  sources: Array<{ cameraId: string; sources: VideoSourceInspection[] }>;
  plans: VideoSessionPlan[];
  evidence: Record<string, VideoEvidence[]>;
}
export type VideoMediaLabSampleSummary = Pick<import('../camera-ui/CameraUiAdapter.ts').VideoMediaLabSample,
  'sessionId' | 'cameraId' | 'sourceId' | 'format' | 'codec' | 'startedAt' | 'durationMs' | 'videoOnly' | 'status' |
  'failureStage' | 'cleanupError' | 'error' | 'packetCount' | 'fragmentCount' | 'fmp4Track' | 'fmp4SampleCount' | 'videoInfo' | 'measuredFps' |
  'h264AccessUnitCount' | 'h264IncompleteAccessUnits' | 'h264LostPackets' | 'hevcAccessUnitCount' |
  'hevcIncompleteAccessUnits' | 'hevcLostPackets' | 'hevcPacketizationTypes' | 'fixtureId' | 'sourceAuCount' |
  'runId' | 'attemptId' | 'provenanceState' | 'fixtureFilename' | 'fixtureFileSha256' | 'fixtureManifestSha256' |
  'fixtureManifestGitBlobId' | 'manifestCommit' | 'generatorVersion' | 'generationRecipeDigest' | 'ffmpegVersion' |
  'outputAuCount' | 'matchedAuCount' | 'mismatchedAuCount' | 'mismatchCount' | 'unmatchedAuCount' | 'incompleteAuCount' |
  'lostPacketCount' | 'matchRatio' | 'consecutiveMatchCount' | 'matchDurationMs' | 'distinctMatchedAuCount' |
  'hasAlignedKeyframe' | 'firstMatchedSourceIndex' | 'firstMatchedOutputIndex' | 'sourceSequenceDigest' |
  'outputSequenceDigest' | 'bitstreamEvidence' | 'pipelineTrace' | 'classification' | 'displaySummary' | 'stageTimings'> &
  { processingTraceState: 'NOT_EXPOSED'; reason: string };
export interface MediaLabJob {
  jobId: string;
  attemptId: string;
  runId: string;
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
export interface MediaLabAttempt {
  attemptId: string; runId: string; cameraId: string; sourceId: string; fixtureId?: string; format: 'RTP' | 'FMP4'; codec?: 'H264' | 'HEVC';
  sessionId?: string; startedAt: string; completedAt?: string;
  result: 'RUNNING' | 'PASS' | 'FAIL' | 'UNKNOWN' | 'TIMEOUT' | 'ABORTED';
  classification: string;
  provenanceState: 'VERIFIED' | 'FAILED' | 'NOT_APPLICABLE';
  fixtureFilename?: string; fixtureFileSha256?: string; fixtureManifestSha256?: string; fixtureManifestGitBlobId?: string;
  manifestCommit?: string; generatorVersion?: string; generationRecipeDigest?: string; ffmpegVersion?: string;
  sourceSequenceDigest?: string; outputSequenceDigest?: string; sourceAuCount?: number; outputAuCount?: number;
  matchedAuCount?: number; mismatchedAuCount?: number; incompleteAuCount?: number; lostPacketCount?: number;
  consecutiveMatchCount?: number; matchDurationMs?: number; distinctMatchedAuCount?: number; hasAlignedKeyframe?: boolean;
  processingTraceState?: 'NOT_EXPOSED';
  bitstreamEvidence?: NonNullable<import('../camera-ui/CameraUiAdapter.ts').VideoMediaLabSample['bitstreamEvidence']>;
  mediaEvidence?: Record<string, unknown>;
  pipelineTrace?: 'NOT_EXPOSED_BY_CAMERA_UI';
  sampleStatus?: 'COMPLETE' | 'FAILED';
  failureStage?: string;
  stageTimings?: import('../camera-ui/CameraUiAdapter.ts').MediaLabStageTiming[];
  provenanceReconstruction?: { state: 'RETAINED_ARTIFACT_MATCHES_CANONICAL'; method: 'POST_HOC_FIXTURE_ID_AND_SHA256'; validatedAt: string };
  sourceOutputState?: 'OBSERVED' | 'NOT_CAPTURED';
  failureReason?: string;
}
export interface AdminSnapshot {
  overview: { name: string; phase: 4; state: 'NATIVE_AUDIO_ENGINE'; cameraUiVersion: string | null; sdkVersion: string | null;
    electronVersion: string | null; opensslVersion: string | null; nativeChaCha20Poly1305: boolean;
    emptyState?: string; nodeVersion: string;
    hapInspection?: { state: string; initialized: boolean; available: boolean; cryptoProvider: 'NATIVE' | 'PORTABLE' | 'UNAVAILABLE';
      hapVersion?: string; symbols: readonly string[] };
    platform: string; architecture: string; cameras: number; activeSessions: number };
  audioDiagnostics: ReturnType<import('../audio/NativeAudioEngine.ts').NativeAudioEngine['snapshot']> | null;
  cameras: CameraView[];
  videoDiagnostics: VideoDiagnosticSnapshot;
  sessions: SessionView[];
  diagnostics: LogRecord[];
  versions: BuildInfo & { updateStatus: 'NOT_CONFIGURED' };
  featureFlags: unknown;
  accessories: AccessoryView[];
  mqtt: import('../mqtt/MqttPtzBridge.ts').MqttBridgeStatus | null;
}
