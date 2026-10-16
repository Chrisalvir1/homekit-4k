import { readFileSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { AdminSnapshot, MediaLabJob, VideoMediaLabSampleSummary } from './AdminModels.ts';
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
import { SourceBitstreamExtractor, type SourceBitstream } from '../media/SourceBitstreamExtractor.ts';
import { NativePassthroughVerifier } from '../media/NativePassthroughVerifier.ts';
import type { VideoEvidence } from '../types/media.ts';
import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';
import { withTimeout } from '../sessions/resilience.ts';
const fixtureSpecifications: Record<string, { codec: 'h264' | 'hevc'; width: number; height: number; fps: number }> = {
  'h264-720p': { codec: 'h264', width: 1280, height: 720, fps: 30 },
  'h264-1080p': { codec: 'h264', width: 1920, height: 1080, fps: 30 },
  'h264-2k': { codec: 'h264', width: 2560, height: 1440, fps: 30 },
  'hevc-1080p': { codec: 'hevc', width: 1920, height: 1080, fps: 30 },
  'hevc-2k': { codec: 'hevc', width: 2560, height: 1440, fps: 30 },
  'hevc-4k': { codec: 'hevc', width: 3840, height: 2160, fps: 24 },
};
export class AdminController {
  readonly runtime = runtimeMetadata();
  private downloadUrl = '';
  private readonly mediaSamples: VideoMediaLabSample[] = [];
  private readonly mediaLabJobs: MediaLabJob[] = [];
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
    const mediaLabJobs = this.mediaLabJobs.map(job => structuredClone(job));
    const mediaLabSamples: VideoMediaLabSampleSummary[] = this.mediaSamples.map(sample => ({
      sessionId: sample.sessionId, cameraId: sample.cameraId, sourceId: sample.sourceId, format: sample.format, codec: sample.codec,
      startedAt: sample.startedAt, durationMs: sample.durationMs, videoOnly: sample.videoOnly, status: sample.status,
      failureStage: sample.failureStage, cleanupError: sample.cleanupError, error: sample.error,
      packetCount: sample.packetCount, fragmentCount: sample.fragmentCount, fmp4Track: sample.fmp4Track,
      fmp4SampleCount: sample.fmp4SampleCount,
      h264AccessUnitCount: sample.h264AccessUnitCount, h264IncompleteAccessUnits: sample.h264IncompleteAccessUnits,
      h264LostPackets: sample.h264LostPackets, hevcAccessUnitCount: sample.hevcAccessUnitCount,
      hevcIncompleteAccessUnits: sample.hevcIncompleteAccessUnits, hevcLostPackets: sample.hevcLostPackets,
      hevcPacketizationTypes: sample.hevcPacketizationTypes ? { ...sample.hevcPacketizationTypes } : undefined,
      fixtureId: sample.fixtureId, sourceAuCount: sample.sourceAuCount, outputAuCount: sample.outputAuCount,
      matchedAuCount: sample.matchedAuCount, mismatchedAuCount: sample.mismatchedAuCount,
      mismatchCount: sample.mismatchCount,
      unmatchedAuCount: sample.unmatchedAuCount, incompleteAuCount: sample.incompleteAuCount,
      lostPacketCount: sample.lostPacketCount, matchRatio: sample.matchRatio,
      consecutiveMatchCount: sample.consecutiveMatchCount, matchDurationMs: sample.matchDurationMs,
      distinctMatchedAuCount: sample.distinctMatchedAuCount, hasAlignedKeyframe: sample.hasAlignedKeyframe,
      firstMatchedSourceIndex: sample.firstMatchedSourceIndex, firstMatchedOutputIndex: sample.firstMatchedOutputIndex,
      sourceSequenceDigest: sample.sourceSequenceDigest, outputSequenceDigest: sample.outputSequenceDigest,
      bitstreamEvidence: sample.bitstreamEvidence ? structuredClone(sample.bitstreamEvidence) : undefined,
      processingTraceState: 'NOT_EXPOSED', reason: sample.bitstreamEvidence?.reason ?? sample.error ?? 'No source-to-output comparison was captured.',
      pipelineTrace: sample.pipelineTrace, classification: sample.classification,
      displaySummary: sample.displaySummary ? { ...sample.displaySummary } : undefined,
      stageTimings: sample.stageTimings ? structuredClone(sample.stageTimings) : undefined,
    }));
    const videoDiagnostics = { latestCaptureSummary: mediaLabSamples[0]?.displaySummary,
    mediaLabJobs, mediaLabSamples,
    sources: await Promise.all(cameras.map(async camera => ({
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
  async loadVideoCamera(cameraIdOrName: string): Promise<string> {
    const camera = await this.host.resolveCamera(cameraIdOrName);
    if (!camera) throw new Error('Camera.UI camera was not found');
    return camera.id;
  }
  async probeVideoSource(cameraId: string, sourceId: string): Promise<void> {
    if (!this.video || !this.host.videoSources(cameraId).some(source => source.sourceId === sourceId)) throw new Error('Unknown camera source');
    await this.video.inspectCamera(cameraId, { probeSourceId: sourceId, refresh: true });
  }
  /** Enqueue an explicit bounded video-only capture and return before Camera.UI's 10-second Admin RPC deadline. */
  startVideoMediaSample(cameraId: string, sourceId: string, format: 'RTP' | 'FMP4', fixturePath?: string): string {
    if (!this.video) throw new Error('NativeVideoEngine is unavailable');
    if (!this.host.snapshot().some(camera => camera.id === cameraId) ||
      !this.host.videoSources(cameraId).some(source => source.sourceId === sourceId)) throw new Error('Unknown camera source');
    if (format !== 'RTP' && format !== 'FMP4') throw new Error('Invalid video media sample format');
    if (this.mediaLabJobs.some(job => job.cameraId === cameraId && job.sourceId === sourceId && job.state === 'RUNNING')) {
      throw new Error('A media sample is already running for this source');
    }
    const job: MediaLabJob = { jobId: randomUUID(), cameraId, sourceId, format, state: 'RUNNING', startedAt: new Date().toISOString() };
    this.mediaLabJobs.unshift(job);
    this.mediaLabJobs.splice(16);
    this.diagnostics.logger.log({ severity: 'INFO', component: 'video', stage: 'media-lab-queued',
      cameraId, message: 'Bounded video-only Camera.UI media sample queued', details: { jobId: job.jobId, sourceId, format } });
    void Promise.resolve().then(() => this.captureVideoMediaSample(cameraId, sourceId, format, fixturePath, stage => { job.stage = stage; })).then(sample => {
      job.state = sample.status === 'COMPLETE' ? 'COMPLETE' : 'FAILED';
      if (sample.failureStage) job.stage = sample.failureStage;
      else delete job.stage;
      job.completedAt = new Date().toISOString(); job.sessionId = sample.sessionId; job.classification = sample.classification;
      if (sample.status !== 'COMPLETE') job.error = new SecretRedactor().text(sample.error ?? 'Video sample did not complete').slice(0, 300);
    }).catch(error => {
      job.state = 'FAILED'; job.completedAt = new Date().toISOString();
      job.error = new SecretRedactor().text(error instanceof Error ? error.message : 'Video sample failed').slice(0, 300);
      this.diagnostics.error(error);
      this.diagnostics.logger.log({ severity: 'ERROR', component: 'video', stage: 'media-lab-queue', cameraId,
        message: 'Bounded video-only Camera.UI media sample failed', details: { jobId: job.jobId, sourceId, format, error: job.error } });
    });
    return job.jobId;
  }
  async captureVideoMediaSample(cameraId: string, sourceId: string, format: 'RTP' | 'FMP4', fixturePath?: string,
    onStage?: (stage: string) => void): Promise<VideoMediaLabSample> {
    if (!this.video) throw new Error('NativeVideoEngine is unavailable');
    const camera = this.host.snapshot().find(candidate => candidate.id === cameraId);
    const source = this.host.videoSources(cameraId).find(candidate => candidate.sourceId === sourceId);
    if (!camera || !source) throw new Error('Unknown camera source');
    const fixture = fixturePath?.trim() ? await this.readLocalFixture(fixturePath, onStage) : undefined;
    const declared = source.declaredCodec?.trim().toUpperCase();
    const declaredCodec = declared === 'H264' ? 'h264' : declared === 'HEVC' || declared === 'H265' ? 'hevc' : undefined;
    if (declared && !declaredCodec) throw new Error('La fuente declara un códec distinto de H.264 o HEVC');
    let codec: 'h264' | 'hevc';
    let parserCodecBasis: NonNullable<VideoMediaLabSample['parserCodecBasis']>;
    if (fixture) {
      // The selected, hash-verified fixture determines parser selection in the controlled lab.
      // A host declaration is only a consistency check; neither one is processing evidence.
      if (declaredCodec && fixture.codec !== declaredCodec) throw new Error('El códec del fixture no coincide con la declaración de la fuente Camera.UI');
      codec = declaredCodec ?? fixture.codec;
      parserCodecBasis = declaredCodec ? 'HOST_DECLARATION' : 'FIXTURE';
    } else {
      onStage?.('SOURCE_PROBE');
      const inspection = (await this.video.inspectCamera(cameraId, { probeSourceId: sourceId, refresh: true }))
        .find(candidate => candidate.sourceId === sourceId);
      if (inspection?.probeStatus !== 'AVAILABLE' || !inspection.codec?.value) throw new Error('Se requiere primero una sonda de video disponible');
      const normalized = inspection.codec.value.toUpperCase();
      if (normalized !== 'H264' && normalized !== 'HEVC' && normalized !== 'H265') throw new Error('El códec sondeado no es H.264 ni HEVC');
      codec = normalized === 'H264' ? 'h264' : 'hevc';
      parserCodecBasis = 'PROBE';
    }
    onStage?.(format === 'RTP' ? 'RTP_SESSION_CREATE' : 'SESSION_CREATE');
    const sample = await this.host.captureVideoMediaSample(cameraId, sourceId, format, codec, 5_000, fixture,
      stage => onStage?.(stage));
    sample.parserCodecBasis = parserCodecBasis;
    if (fixture && this.video && sample.bitstreamEvidence) {
      const evidence: VideoEvidence = { sessionId: sample.sessionId, observedAt: new Date().toISOString(), kind: 'SOURCE_OUTPUT_COMPARISON',
        fixtureId: fixture.fixtureId, outputFormat: format, codec: fixture.codec === 'h264' ? 'H264' : 'HEVC',
        status: sample.bitstreamEvidence.comparison === 'MATCHED' ? 'VERIFIED' : sample.bitstreamEvidence.comparison,
        sourceAuCount: sample.sourceAuCount ?? 0, outputAuCount: sample.outputAuCount ?? 0,
        matchedAuCount: sample.matchedAuCount ?? 0, mismatchedAuCount: sample.mismatchedAuCount ?? 0,
        mismatchCount: sample.mismatchCount ?? sample.mismatchedAuCount ?? 0, unmatchedAuCount: sample.unmatchedAuCount ?? 0,
        incompleteAuCount: sample.incompleteAuCount ?? 0, lostPacketCount: sample.lostPacketCount ?? 0,
        matchRatio: sample.matchRatio ?? 0, consecutiveMatchCount: sample.consecutiveMatchCount ?? 0,
        matchDurationMs: sample.matchDurationMs ?? 0, distinctMatchedAuCount: sample.distinctMatchedAuCount ?? 0,
        hasAlignedKeyframe: sample.hasAlignedKeyframe ?? false,
        sourceSequenceDigest: sample.sourceSequenceDigest ?? '', outputSequenceDigest: sample.outputSequenceDigest ?? '',
        processingTraceState: 'NOT_EXPOSED', reason: sample.bitstreamEvidence.reason };
      this.video.evidence.add(evidence);
      const verdict = new NativePassthroughVerifier().verify(this.video.evidence.forSession(sample.sessionId), sample.sessionId);
      sample.classification = verdict.mode;
      sample.bitstreamEvidence.reason = verdict.reason;
    }
    this.mediaSamples.unshift(sample); this.mediaSamples.splice(32);
    this.diagnostics.logger.log({ severity: sample.status === 'COMPLETE' ? 'INFO' : 'WARN', component: 'video', stage: 'media-lab-sample',
      sessionId: sample.sessionId, cameraId, message: 'Bounded video-only Camera.UI media sample completed', details: {
        sourceId, format, codec: sample.codec.toUpperCase(), status: sample.status, packetCount: sample.packetCount,
        fragmentCount: sample.fragmentCount, fmp4Track: sample.fmp4Track, fmp4SampleCount: sample.fmp4SampleCount,
        fmp4SampleBytes: sample.fmp4SampleBytes, fmp4SampleDigest: sample.fmp4SampleDigest,
        h264AccessUnitCount: sample.h264AccessUnitCount, h264IncompleteAccessUnits: sample.h264IncompleteAccessUnits,
        h264LostPackets: sample.h264LostPackets, hevcAccessUnitCount: sample.hevcAccessUnitCount,
        hevcIncompleteAccessUnits: sample.hevcIncompleteAccessUnits, hevcLostPackets: sample.hevcLostPackets,
        hevcPacketizationTypes: sample.hevcPacketizationTypes,
        fixtureId: sample.fixtureId, sourceAuCount: sample.sourceAuCount, outputAuCount: sample.outputAuCount,
        parserCodecBasis: sample.parserCodecBasis,
        matchedAuCount: sample.matchedAuCount, mismatchedAuCount: sample.mismatchedAuCount,
        mismatchCount: sample.mismatchCount, unmatchedAuCount: sample.unmatchedAuCount,
        incompleteAuCount: sample.incompleteAuCount, matchRatio: sample.matchRatio,
        consecutiveMatchCount: sample.consecutiveMatchCount, matchDurationMs: sample.matchDurationMs,
        distinctMatchedAuCount: sample.distinctMatchedAuCount, lostPacketCount: sample.lostPacketCount,
        hasAlignedKeyframe: sample.hasAlignedKeyframe,
        firstMatchedSourceIndex: sample.firstMatchedSourceIndex, firstMatchedOutputIndex: sample.firstMatchedOutputIndex,
        sourceSequenceDigest: sample.sourceSequenceDigest, outputSequenceDigest: sample.outputSequenceDigest,
        bitstreamEvidence: sample.bitstreamEvidence, processingTraceState: sample.bitstreamEvidence?.processingTraceState ?? 'NOT_EXPOSED',
        reason: sample.bitstreamEvidence?.reason,
        pipelineTrace: sample.pipelineTrace, classification: sample.classification,
        failureStage: sample.failureStage, stageTimings: sample.stageTimings,
        cleanupError: sample.cleanupError, error: sample.error,
      } });
    return structuredClone(sample);
  }
  private async readLocalFixture(inputPath: string, onStage?: (stage: string) => void): Promise<SourceBitstream> {
    let path: string;
    try {
      onStage?.('FIXTURE_REALPATH');
      path = await withTimeout(() => realpath(inputPath), 4_000);
    }
    catch { throw new Error('No se pudo abrir el fixture local; revisa la ruta en .lab-artifacts.'); }
    if (!path.split(sep).includes('.lab-artifacts') || !path.toLowerCase().endsWith('.mp4')) {
      throw new Error('El fixture debe ser un MP4 local dentro de un directorio .lab-artifacts.');
    }
    const fixtureId = basename(path).replace(/\.mp4$/iu, '').toLowerCase(); const expected = fixtureSpecifications[fixtureId];
    if (!expected) throw new Error('El archivo no corresponde a uno de los seis fixtures de video sintético admitidos.');
    let bytes: Buffer;
    try {
      onStage?.('FIXTURE_STAT');
      const info = await withTimeout(() => stat(path), 4_000);
      // Only six bounded synthetic fixtures are accepted. A synchronous bounded
      // read avoids a Camera.UI helper-runtime hang observed with fs/promises on
      // local plugin files; the fixture is at most a few MiB and this is an
      // explicit lab action, never part of normal plugin startup or streaming.
      if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error('bounds');
      onStage?.('FIXTURE_READ_BYTES');
      bytes = readFileSync(path);
    } catch { throw new Error('El fixture no es un archivo normal legible o excede el límite local.'); }
    let expectedSha256: unknown;
    try {
      onStage?.('FIXTURE_READ_MANIFEST');
      const manifestPath = join(dirname(path), 'fixture-manifest.json');
      const manifestInfo = await withTimeout(() => stat(manifestPath), 4_000);
      if (!manifestInfo.isFile() || manifestInfo.size > 64 * 1024) throw new Error('manifest bounds');
      const manifestText = readFileSync(manifestPath, 'utf8');
      const manifest = JSON.parse(manifestText) as { fixtures?: Array<{ fixtureId?: unknown; sha256?: unknown }> };
      expectedSha256 = manifest.fixtures?.find(entry => entry.fixtureId === fixtureId)?.sha256;
    } catch { throw new Error('Falta el manifiesto local de los fixtures sintéticos. Genera de nuevo la matriz de prueba.'); }
    onStage?.('FIXTURE_HASH');
    if (typeof expectedSha256 !== 'string' || createHash('sha256').update(bytes).digest('hex') !== expectedSha256) {
      throw new Error('El archivo no coincide con el fixture sintético verificado en su manifiesto local.');
    }
    let fixture: SourceBitstream;
    try {
      onStage?.('FIXTURE_EXTRACT');
      fixture = SourceBitstreamExtractor.extract(fixtureId, bytes, expected.fps);
    }
    catch { throw new Error('No se pudo extraer de forma segura el bitstream del fixture sintético.'); }
    if (fixture.codec !== expected.codec || fixture.width !== expected.width || fixture.height !== expected.height ||
      Math.abs(fixture.fps - expected.fps) > 0.1) throw new Error('El fixture no coincide con la matriz sintética esperada.');
    return fixture;
  }
  async exportBundle(): Promise<void> {
    const bundle = await this.exporter.export(await this.snapshot(), this.diagnostics.limited.snapshot());
    this.downloadUrl = await this.host.download(bundle.filePath, bundle.filename);
  }
  getDownloadUrl(): string { return this.downloadUrl; }
}
