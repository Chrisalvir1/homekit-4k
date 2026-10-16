import type { CameraView } from '../camera-ui/CameraUiAdapter.ts';
import type { SessionView } from '../sessions/SessionManager.ts';
import type { BuildInfo } from '../version/VersionManager.ts';
import type { LogRecord } from '../types/diagnostics.ts';
export interface AdminSnapshot {
  overview: { name: string; phase: 2; state: 'CAMERA_UI_INTEGRATION'; cameraUiVersion: string | null; sdkVersion: string | null;
    electronVersion: string | null; opensslVersion: string | null; nativeChaCha20Poly1305: boolean;
    emptyState?: string; nodeVersion: string;
    hapInspection?: { state: string; initialized: boolean; available: boolean; cryptoProvider: 'NATIVE' | 'PORTABLE' | 'UNAVAILABLE';
      hapVersion?: string; symbols: readonly string[] };
    platform: string; architecture: string; cameras: number; activeSessions: number };
  cameras: CameraView[];
  sessions: SessionView[];
  diagnostics: LogRecord[];
  versions: BuildInfo & { updateStatus: 'NOT_CONFIGURED' };
  featureFlags: unknown;
}
