import type { CameraView } from '../camera-ui/CameraUiAdapter.ts';
import type { SessionView } from '../sessions/SessionManager.ts';
import type { BuildInfo } from '../version/VersionManager.ts';
import type { LogRecord } from '../types/diagnostics.ts';
import type { VideoEvidence, VideoSessionPlan, VideoSourceInspection } from '../types/media.ts';
export interface VideoDiagnosticSnapshot {
  sources: Array<{ cameraId: string; sources: VideoSourceInspection[] }>;
  plans: VideoSessionPlan[];
  evidence: Record<string, VideoEvidence[]>;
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
