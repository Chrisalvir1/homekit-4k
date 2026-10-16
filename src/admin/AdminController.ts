import type { AdminSnapshot } from './AdminModels.ts';
import type { CameraUiAdapter } from '../camera-ui/CameraUiAdapter.ts';
import type { SessionManager } from '../sessions/SessionManager.ts';
import type { Diagnostics } from '../diagnostics/Diagnostics.ts';
import type { FeatureFlagStore } from '../config/FeatureFlagStore.ts';
import type { VersionManager } from '../version/VersionManager.ts';
import type { DiagnosticBundleExporter } from '../diagnostics/DiagnosticBundleExporter.ts';
import { runtimeMetadata } from '../camera-ui/RuntimeMetadata.ts';
import type { InspectableHapAdapter } from '../hap/HapAdapter.ts';
export class AdminController {
  readonly runtime = runtimeMetadata();
  private downloadUrl = '';
  constructor(private readonly host: CameraUiAdapter, private readonly sessions: SessionManager,
    private readonly diagnostics: Diagnostics, private readonly flags: FeatureFlagStore,
    private readonly version: VersionManager, private readonly exporter: DiagnosticBundleExporter,
    private readonly hap?: InspectableHapAdapter) {}
  async snapshot(): Promise<AdminSnapshot> {
    const cameras = this.host.snapshot();
    const sessions = this.sessions.snapshot();
    let featureFlags: unknown;
    try { featureFlags = await this.flags.snapshot(); }
    catch (error) { this.diagnostics.error(error); featureFlags = { state: 'UNAVAILABLE', defaults: 'OFF' }; }
    return { overview: { name: 'HOMEKIT 4K ADMIN — by Chrisalvir', phase: 2, state: 'CAMERA_UI_INTEGRATION',
      ...this.runtime, emptyState: cameras.length ? undefined : 'No cameras assigned', platform: process.platform, architecture: process.arch,
      hapInspection: this.hap ? { state: this.hap.state, initialized: this.hap.initialized,
        available: this.hap.available, cryptoProvider: this.hap.cryptoProvider,
        hapVersion: this.hap.version, symbols: [...this.hap.capabilities] } : undefined,
      cameras: cameras.length, activeSessions: sessions.length }, cameras, sessions,
      diagnostics: this.diagnostics.snapshot(), versions: this.version.snapshot(), featureFlags };
  }
  async exportBundle(): Promise<void> {
    const bundle = await this.exporter.export(await this.snapshot(), this.diagnostics.limited.snapshot());
    this.downloadUrl = await this.host.download(bundle.filePath, bundle.filename);
  }
  getDownloadUrl(): string { return this.downloadUrl; }
}
