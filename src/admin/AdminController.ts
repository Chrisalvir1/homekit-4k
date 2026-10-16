import type { AdminSnapshot } from './AdminModels.ts';
import type { CameraUiAdapter } from '../camera-ui/CameraUiAdapter.ts';
import type { SessionManager } from '../sessions/SessionManager.ts';
import type { Diagnostics } from '../diagnostics/Diagnostics.ts';
import type { FeatureFlagStore } from '../config/FeatureFlagStore.ts';
import type { VersionManager } from '../version/VersionManager.ts';
import type { DiagnosticBundleExporter } from '../diagnostics/DiagnosticBundleExporter.ts';
import { runtimeMetadata } from '../camera-ui/RuntimeMetadata.ts';
import type { InspectableHapAdapter } from '../hap/HapAdapter.ts';
import type { NativeVideoEngine } from '../media/NativeVideoEngine.ts';
export class AdminController {
  readonly runtime = runtimeMetadata();
  private downloadUrl = '';
  constructor(private readonly host: CameraUiAdapter, private readonly sessions: SessionManager,
    private readonly diagnostics: Diagnostics, private readonly flags: FeatureFlagStore,
    private readonly version: VersionManager, private readonly exporter: DiagnosticBundleExporter,
    private readonly hap?: InspectableHapAdapter, private readonly video?: NativeVideoEngine) {}
  async snapshot(): Promise<AdminSnapshot> {
    const cameras = this.host.snapshot();
    const sessions = this.sessions.snapshot();
    let featureFlags: unknown;
    try { featureFlags = await this.flags.snapshot(); }
    catch (error) { this.diagnostics.error(error); featureFlags = { state: 'UNAVAILABLE', defaults: 'OFF' }; }
    const videoDiagnostics = { sources: await Promise.all(cameras.map(async camera => ({
      cameraId: camera.id, sources: this.video ? await this.video.inspectCamera(camera.id) : [],
    }))), plans: this.video?.snapshot() ?? [], evidence: this.video?.evidence.snapshot() ?? {} };
    return { overview: { name: 'HOMEKIT 4K ADMIN — by Chrisalvir', phase: 3, state: 'NATIVE_VIDEO_ENGINE',
      ...this.runtime, emptyState: cameras.length ? undefined : 'No cameras assigned', platform: process.platform, architecture: process.arch,
      hapInspection: this.hap ? { state: this.hap.state, initialized: this.hap.initialized,
        available: this.hap.available, cryptoProvider: this.hap.cryptoProvider,
        hapVersion: this.hap.version, symbols: [...this.hap.capabilities] } : undefined,
      cameras: cameras.length, activeSessions: sessions.length }, cameras, sessions, videoDiagnostics,
      diagnostics: this.diagnostics.snapshot(), versions: this.version.snapshot(), featureFlags };
  }
  async planVideo(cameraId: string, requestedRole: 'DEFAULT' | 'HIGH' | 'MEDIUM' | 'LOW',
    route: 'CLASSIC_CAMERA' | 'MULTI_TIER_RTP' | 'WEBRTC' | 'SECURE_VIDEO'): Promise<void> {
    if (!this.video) throw new Error('NativeVideoEngine is unavailable');
    const plan = await this.video.plan({ cameraId, requestedRole, route });
    this.diagnostics.logger.log({ severity: 'INFO', component: 'video', stage: 'plan', cameraId,
      sessionId: plan.sessionId, message: 'Video-only plan created; no stream opened',
      details: { sourceId: plan.sourceId, route, decision: plan.decision.reasonCode,
        processing: plan.decision.processing } });
  }
  async probeVideoSource(cameraId: string, sourceId: string): Promise<void> {
    if (!this.video || !this.host.videoSources(cameraId).some(source => source.sourceId === sourceId)) throw new Error('Unknown camera source');
    await this.video.inspectCamera(cameraId, { probeSourceId: sourceId, refresh: true });
  }
  async exportBundle(): Promise<void> {
    const bundle = await this.exporter.export(await this.snapshot(), this.diagnostics.limited.snapshot());
    this.downloadUrl = await this.host.download(bundle.filePath, bundle.filename);
  }
  getDownloadUrl(): string { return this.downloadUrl; }
}
