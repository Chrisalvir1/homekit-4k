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
import type { VideoMediaLabSample } from '../camera-ui/CameraUiAdapter.ts';
export class AdminController {
  readonly runtime = runtimeMetadata();
  private downloadUrl = '';
  private readonly mediaSamples: VideoMediaLabSample[] = [];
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
    }))), plans: this.video?.snapshot() ?? [], evidence: this.video?.evidence.snapshot() ?? {},
    mediaLabSamples: this.mediaSamples.map(sample => structuredClone(sample)) };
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
  async loadVideoCamera(cameraIdOrName: string): Promise<string> {
    const camera = await this.host.resolveCamera(cameraIdOrName);
    if (!camera) throw new Error('Camera.UI camera was not found');
    return camera.id;
  }
  async probeVideoSource(cameraId: string, sourceId: string): Promise<void> {
    if (!this.video || !this.host.videoSources(cameraId).some(source => source.sourceId === sourceId)) throw new Error('Unknown camera source');
    await this.video.inspectCamera(cameraId, { probeSourceId: sourceId, refresh: true });
  }
  async captureVideoMediaSample(cameraId: string, sourceId: string, format: 'RTP' | 'FMP4'): Promise<VideoMediaLabSample> {
    if (!this.video) throw new Error('NativeVideoEngine is unavailable');
    const camera = this.host.snapshot().find(candidate => candidate.id === cameraId);
    if (!camera || !this.host.videoSources(cameraId).some(source => source.sourceId === sourceId)) throw new Error('Unknown camera source');
    const inspection = (await this.video.inspectCamera(cameraId, { probeSourceId: sourceId, refresh: true }))
      .find(source => source.sourceId === sourceId);
    if (inspection?.probeStatus !== 'AVAILABLE' || !inspection.codec?.value) throw new Error('Se requiere primero una sonda de video disponible');
    const normalized = inspection.codec.value.toUpperCase();
    if (normalized !== 'H264' && normalized !== 'HEVC' && normalized !== 'H265') throw new Error('El códec sondeado no es H.264 ni HEVC');
    const sample = await this.host.captureVideoMediaSample(cameraId, sourceId, format, normalized === 'H264' ? 'h264' : 'hevc');
    this.mediaSamples.unshift(sample); this.mediaSamples.splice(32);
    this.diagnostics.logger.log({ severity: sample.status === 'COMPLETE' ? 'INFO' : 'WARN', component: 'video', stage: 'media-lab-sample',
      sessionId: sample.sessionId, cameraId, message: 'Bounded video-only Camera.UI media sample completed', details: {
        sourceId, format, codec: sample.codec.toUpperCase(), status: sample.status, packetCount: sample.packetCount,
        fragmentCount: sample.fragmentCount, fmp4Track: sample.fmp4Track, fmp4SampleCount: sample.fmp4SampleCount,
        fmp4SampleBytes: sample.fmp4SampleBytes, fmp4SampleDigest: sample.fmp4SampleDigest,
        h264AccessUnitCount: sample.h264AccessUnitCount, h264IncompleteAccessUnits: sample.h264IncompleteAccessUnits,
        h264LostPackets: sample.h264LostPackets, bitstreamComparison: sample.bitstreamComparison,
        pipelineTrace: sample.pipelineTrace, classification: sample.classification,
        failureStage: sample.failureStage, stageTimings: sample.stageTimings,
        cleanupError: sample.cleanupError, error: sample.error,
      } });
    return structuredClone(sample);
  }
  async exportBundle(): Promise<void> {
    const bundle = await this.exporter.export(await this.snapshot(), this.diagnostics.limited.snapshot());
    this.downloadUrl = await this.host.download(bundle.filePath, bundle.filename);
  }
  getDownloadUrl(): string { return this.downloadUrl; }
}
