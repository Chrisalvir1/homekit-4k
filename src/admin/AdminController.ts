import type { NativeAudioEngine } from '../audio/NativeAudioEngine.ts';
import { AudioCapabilityResolver } from '../audio/AudioCapabilityResolver.ts';
import { createHash } from 'node:crypto';
import { audioFixtureManifestBase64 } from '../generated/build-info.ts';
import { readFileSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AdminSnapshot, MediaLabJob, VideoMediaLabSampleSummary } from './AdminModels.ts';
import type { MediaLabAttempt } from './AdminModels.ts';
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
import { verifyFixtureEvidence, FixtureVerificationError, type VerifiedFixtureEvidence } from '../media/FixtureProvenance.ts';
import { buildInfo, fixtureBuildInfo, fixtureManifestBase64 } from '../generated/build-info.ts';
import { NativePassthroughVerifier } from '../media/NativePassthroughVerifier.ts';
import type { VideoEvidence } from '../types/media.ts';
import { brandedHomeKitPlaceholderQr, type CameraAccessoryManager, type PairingView } from '../accessories/CameraAccessoryManager.ts';
import type { HomeKitVideoMode } from '../accessories/AccessoryConfigStore.ts';
import type { MqttPtzBridge } from '../mqtt/MqttPtzBridge.ts';
import type { MqttSettings } from '../mqtt/MqttSettingsStore.ts';
import type { DiagnosticMode } from '../types/diagnostics.ts';
import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';
import { withTimeout } from '../sessions/resilience.ts';
import { TimeoutError } from '../errors/errors.ts';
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
  private readonly logDownloadUrls = new Map<string, string>();
  private readonly mediaSamples: VideoMediaLabSample[] = [];
  private readonly mediaLabJobs: MediaLabJob[] = [];
  private readonly mediaLabAttempts: MediaLabAttempt[] = [];
  readonly mediaLabRunId: string;
  constructor(private readonly host: CameraUiAdapter, private readonly sessions: SessionManager,
    private readonly diagnostics: Diagnostics, private readonly flags: FeatureFlagStore,
    private readonly version: VersionManager, private readonly exporter: DiagnosticBundleExporter,
    private readonly hap?: InspectableHapAdapter, private readonly video?: NativeVideoEngine, runId?: string,
    private readonly audio?: NativeAudioEngine, private readonly accessories?: CameraAccessoryManager,
    private readonly mqtt?: MqttPtzBridge) {
    this.mediaLabRunId = runId ?? `HK4K-PHASE3E-${new Date().toISOString().replace(/[-:.]/gu, '').replace('Z', '')}-${randomUUID()}`;
  }
  async snapshot(): Promise<AdminSnapshot> {
    const cameras = this.host.snapshot();
    const sessions = this.sessions.snapshot();
    let featureFlags: unknown;
    try { featureFlags = await this.flags.snapshot(); }
    catch (error) { this.diagnostics.error(error); featureFlags = { state: 'UNAVAILABLE', defaults: 'OFF' }; }
    const mediaLabJobs = this.mediaLabJobs.map(job => structuredClone(job));
    const mediaLabSamples: VideoMediaLabSampleSummary[] = this.mediaSamples.map(sample => ({
      sessionId: sample.sessionId, cameraId: sample.cameraId, sourceId: sample.sourceId, format: sample.format, codec: sample.codec,
      runId: sample.runId, attemptId: sample.attemptId, provenanceState: sample.provenanceState,
      fixtureFilename: sample.fixtureFilename, fixtureFileSha256: sample.fixtureFileSha256,
      fixtureManifestSha256: sample.fixtureManifestSha256, fixtureManifestGitBlobId: sample.fixtureManifestGitBlobId,
      manifestCommit: sample.manifestCommit, generatorVersion: sample.generatorVersion,
      generationRecipeDigest: sample.generationRecipeDigest, ffmpegVersion: sample.ffmpegVersion,
      startedAt: sample.startedAt, durationMs: sample.durationMs, videoOnly: sample.videoOnly, status: sample.status,
      failureStage: sample.failureStage, cleanupError: sample.cleanupError, error: sample.error,
      packetCount: sample.packetCount, fragmentCount: sample.fragmentCount, fmp4Track: sample.fmp4Track,
      fmp4SampleCount: sample.fmp4SampleCount, videoInfo: sample.videoInfo ? structuredClone(sample.videoInfo) : undefined,
      measuredFps: sample.measuredFps,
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
    const videoDiagnostics = { runId: this.mediaLabRunId, latestCaptureSummary: mediaLabSamples[0]?.displaySummary,
    mediaLabJobs, mediaLabAttempts: this.mediaLabAttempts.map(attempt => structuredClone(attempt)), mediaLabSamples,
    sources: await Promise.all(cameras.map(async camera => ({
      cameraId: camera.id, sources: this.video ? await this.video.inspectCamera(camera.id) : [],
    }))), plans: this.video?.snapshot() ?? [], evidence: this.video?.evidence.snapshot() ?? {} };
    return { overview: { name: 'HOMEKIT 4K ADMIN — by Chrisalvir', phase: 4, state: 'NATIVE_AUDIO_ENGINE',
      ...this.runtime, emptyState: cameras.length ? undefined : 'No cameras assigned', platform: process.platform, architecture: process.arch,
      hapInspection: this.hap ? { state: this.hap.state, initialized: this.hap.initialized,
        available: this.hap.available, cryptoProvider: this.hap.cryptoProvider,
        hapVersion: this.hap.version, symbols: [...this.hap.capabilities] } : undefined,
      cameras: cameras.length, activeSessions: sessions.length + (this.audio?.snapshot().activeJobs ?? 0) }, cameras, sessions, videoDiagnostics, audioDiagnostics: this.audio?.snapshot() ?? null,
      diagnostics: this.diagnostics.snapshot(), versions: this.version.snapshot(), featureFlags,
      accessories: this.accessories ? await this.accessories.snapshot() : [], mqtt: this.mqtt ? await this.mqtt.snapshot() : null };
  }

  async enableHomeKitCamera(cameraId: string, sourceId: string, videoMode?: HomeKitVideoMode): Promise<void> {
    if (!this.accessories) throw new Error('HomeKit accessory publication is unavailable');
    await this.accessories.enable(cameraId, sourceId, videoMode);
  }
  private readonly publicationJobs = new Map<string, Promise<void>>();

  queueHomeKitPublication(cameraId: string, sourceId: string): void {
    if (!this.accessories) throw new Error('HomeKit accessory publication is unavailable');
    if (this.publicationJobs.has(cameraId)) return;
    const job = Promise.resolve().then(() => this.accessories!.enable(cameraId, sourceId, undefined, false, true))
      .catch(error => this.diagnostics.error(error, { cameraId, sourceId, component: 'hap', stage: 'publication-job' }))
      .finally(() => { this.publicationJobs.delete(cameraId); });
    this.publicationJobs.set(cameraId, job);
  }

  async disableHomeKitCamera(cameraId: string): Promise<void> {
    if (!this.accessories) throw new Error('HomeKit accessory publication is unavailable');
    await this.accessories.disable(cameraId);
  }
  async unlinkHomeKitCamera(cameraId: string): Promise<void> {
    if (!this.accessories) throw new Error('HomeKit accessory publication is unavailable');
    await this.accessories.unlink(cameraId);
  }
  async accessoryPairing(cameraId: string): Promise<PairingView | undefined> {
    return this.accessories?.pairing(cameraId);
  }
  async accessoryPairingQr(cameraId: string): Promise<string> {
    const qr = await this.accessories?.pairingQr(cameraId);
    if (qr) return qr;
    const cameraName = this.host.cameraDevice(cameraId)?.name ?? 'HOMEKIT 4K';
    const snapshot = await this.snapshot();
    const cameraView = snapshot.accessories.find(item => item.cameraId === cameraId);
    if (cameraView?.paired) {
      return brandedHomeKitPlaceholderQr(
        'EMPAREJADA',
        [
          'Cámara emparejada con Apple Home',
          'Esta cámara ya está vinculada a tu casa.',
          'Para volver a ver el QR de emparejamiento,',
          'elimina la cámara de la app Casa en tu iPhone o Mac.',
        ],
        'EMPAREJADA',
        cameraName,
        'success',
      );
    }
    return brandedHomeKitPlaceholderQr(
      'CONFIGURANDO',
      [
        'Iniciando accesorio HomeKit...',
        'Publicando cámara automáticamente en Apple Home.',
        'El código QR aparecerá en unos segundos.',
      ],
      'CONFIGURANDO',
      cameraName,
      'info',
    );
  }
  async ptzInfo(cameraId: string) { return this.accessories?.ptzInfo(cameraId); }
  async setPtzEnabled(cameraId: string, enabled: boolean): Promise<void> {
    if (!this.accessories) throw new Error('PTZ integration is unavailable');
    await this.accessories.setPtzEnabled(cameraId, enabled);
    await this.mqtt?.refresh();
  }
  async setPtzPatrolEnabled(cameraId: string, enabled: boolean): Promise<void> {
    if (!this.accessories) throw new Error('PTZ patrol is unavailable');
    await this.accessories.setPtzPatrolEnabled(cameraId, enabled);
    await this.mqtt?.refresh();
  }
  async setPtzPresetIncludedInPatrol(cameraId: string, slot: number, included: boolean): Promise<void> {
    if (!this.accessories) throw new Error('PTZ integration is unavailable');
    await this.accessories.setPtzPresetIncludedInPatrol(cameraId, slot, included);
    await this.mqtt?.refresh();
  }
  async movePtzRelative(cameraId: string, panDelta: number, tiltDelta: number, zoomDelta: number): Promise<void> {
    if (!this.accessories) throw new Error('PTZ integration is unavailable');
    await this.accessories.movePtzRelative(cameraId, panDelta, tiltDelta, zoomDelta);
  }
  async jogPtz(cameraId: string, pan: number, tilt: number, zoom: number): Promise<void> {
    if (!this.accessories) throw new Error('PTZ integration is unavailable');
    await this.accessories.jogPtz(cameraId, pan, tilt, zoom);
  }
  async stopPtz(cameraId: string): Promise<void> {
    if (!this.accessories) throw new Error('PTZ integration is unavailable');
    await this.accessories.stopPtz(cameraId);
  }
  async savePtzPreset(cameraId: string, slot: number, name: string): Promise<void> {
    if (!this.accessories) throw new Error('PTZ integration is unavailable');
    await this.accessories.savePtzPreset(cameraId, slot, name);
    await this.mqtt?.refresh();
  }
  async deletePtzPreset(cameraId: string, slot: number): Promise<void> {
    if (!this.accessories) throw new Error('PTZ integration is unavailable');
    await this.accessories.deletePtzPreset(cameraId, slot);
    await this.mqtt?.refresh();
  }
  async setDefaultPtzPreset(cameraId: string, slot: number): Promise<void> {
    if (!this.accessories) throw new Error('PTZ integration is unavailable');
    await this.accessories.setDefaultPtzPreset(cameraId, slot);
    await this.mqtt?.refresh();
  }
  async moveToPtzPreset(cameraId: string, slot: number): Promise<void> {
    if (!this.accessories) throw new Error('PTZ integration is unavailable');
    await this.accessories.moveToPtzPreset(cameraId, slot);
  }
  async moveToDefaultPtzPreset(cameraId: string): Promise<void> {
    if (!this.accessories) throw new Error('PTZ integration is unavailable');
    await this.accessories.moveToDefaultPtzPreset(cameraId);
  }
  async setSpeakerAlertAudio(cameraId: string, input: string): Promise<void> {
    if (!this.accessories) throw new Error('El altavoz de la cámara no está disponible.');
    const audio = this.accessories.speakerAlertAudio(cameraId);
    if (input.trim()) await audio.import(input);
    else await audio.clear();
  }

  async hasCustomSpeakerAlertAudio(cameraId: string): Promise<boolean> {
    return Boolean(await this.accessories?.speakerAlertAudio(cameraId).read());
  }

  async configureMqtt(settings: Partial<MqttSettings>): Promise<void> {
    if (!this.mqtt) throw new Error('MQTT bridge is unavailable');
    await this.mqtt.configure(settings);
  }
  async mqttSettings() { return this.mqtt?.settings.publicView() ?? null; }
  async clearMqttPassword(settings: Omit<Partial<MqttSettings>, 'password'>): Promise<void> {
    if (!this.mqtt) throw new Error('MQTT bridge is unavailable');
    await this.mqtt.clearPasswordAndConfigure(settings);
  }
  private recordMediaLabAttempt(attempt: MediaLabAttempt): void {
    const index = this.mediaLabAttempts.findIndex(item => item.attemptId === attempt.attemptId);
    if (index >= 0) this.mediaLabAttempts.splice(index, 1);
    this.mediaLabAttempts.unshift(structuredClone(attempt)); this.mediaLabAttempts.splice(128);
    this.diagnostics.logger.log({ severity: ['FAIL', 'TIMEOUT'].includes(attempt.result) ? 'WARN' : 'INFO',
      component: 'video', stage: 'media-lab-attempt', cameraId: attempt.cameraId, sourceId: attempt.sourceId,
      sessionId: attempt.sessionId, errorCode: attempt.result === 'FAIL' ? 'MEDIA_LAB_ATTEMPT_FAILED' : undefined,
      message: `Camera.UI media lab attempt ${attempt.result.toLowerCase()}`,
      details: structuredClone(attempt) });
  }
  startAudioLab(cameraId: string, sourceId: string, fixtureId: string, videoFixtureId: string, recording: boolean, labDirectory: string, recordingBackend: 'RTP_OPUS_MONO' | 'HOST_FMP4_AAC_EXPERIMENTAL' = 'RTP_OPUS_MONO'): string {
    if (!this.audio || !labDirectory.trim()) throw new Error('Audio engine or synthetic lab directory unavailable');
    const manifestBytes = Buffer.from(audioFixtureManifestBase64, 'base64');
    const manifest = JSON.parse(manifestBytes.toString('utf8'));
    const entry = manifest.fixtures.find((f: { fixtureId: string }) => f.fixtureId === fixtureId);
    if (!entry) throw new Error('Unknown audio fixture');
    const target = new AudioCapabilityResolver().laboratoryTarget(recording ? 'HKSV_RECORDING_AUDIO' : 'MULTI_TIER_RTP_AUDIO')!;
    const fixture = { fixtureId, fixtureSha256: entry.fixtureSha256, manifestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
      audioSequenceDigest: entry.audioSequenceDigest, codec: entry.codec, sampleRate: entry.sampleRate, channels: entry.channels,
      sampleCount: entry.sampleCount, durationMs: entry.durationMs, generatorVersion: entry.generatorVersion };
    return this.audio.start({ cameraId, sourceId, fixture, target, videoFixtureId, labDirectory, recordingBackend,
      input: { sourceId, codec: entry.codec, sampleRate: entry.sampleRate, channels: entry.channels,
        rtpClockRate: entry.codec === 'OPUS' ? 48000 : entry.sampleRate, provenance: 'DECLARED', warnings: ['Fixture declaration; checked against host probe before capture.'] } });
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
    const jobId = randomUUID(); const attemptId = randomUUID();
    const job: MediaLabJob = { jobId, attemptId, runId: this.mediaLabRunId, cameraId, sourceId, format, state: 'RUNNING', startedAt: new Date().toISOString() };
    this.mediaLabJobs.unshift(job);
    this.mediaLabJobs.splice(16);
    this.diagnostics.logger.log({ severity: 'INFO', component: 'video', stage: 'media-lab-queued',
      cameraId, message: 'Bounded video-only Camera.UI media sample queued', details: { jobId: job.jobId, attemptId, runId: this.mediaLabRunId, sourceId, format } });
    void Promise.resolve().then(() => this.captureVideoMediaSample(cameraId, sourceId, format, fixturePath, stage => { job.stage = stage; }, attemptId)).then(sample => {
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
    onStage?: (stage: string) => void, attemptId = randomUUID()): Promise<VideoMediaLabSample> {
    const startedAt = new Date().toISOString();
    const requestedFixtureId = fixturePath?.trim() ? basename(fixturePath).replace(/\.mp4$/iu, '').toLowerCase() : undefined;
    const attempt: MediaLabAttempt = { attemptId, runId: this.mediaLabRunId, cameraId, sourceId,
      fixtureId: requestedFixtureId, format, startedAt, result: 'RUNNING', classification: 'UNKNOWN_NOT_VERIFIED',
      provenanceState: fixturePath?.trim() ? 'FAILED' : 'NOT_APPLICABLE' };
    this.recordMediaLabAttempt(attempt);
    try {
      if (!this.video) throw new Error('NativeVideoEngine is unavailable');
      const camera = this.host.snapshot().find(candidate => candidate.id === cameraId);
      const source = this.host.videoSources(cameraId).find(candidate => candidate.sourceId === sourceId);
      if (!camera || !source) throw new Error('Unknown camera source');
      const fixture = fixturePath?.trim() ? await this.readLocalFixture(fixturePath, this.mediaLabRunId, onStage) : undefined;
      if (fixture) Object.assign(attempt, { fixtureId: fixture.fixtureId, provenanceState: 'VERIFIED', ...fixture.provenance });
      const declared = source.declaredCodec?.trim().toUpperCase();
      const declaredCodec = declared === 'H264' ? 'h264' : declared === 'HEVC' || declared === 'H265' ? 'hevc' : undefined;
      if (declared && !declaredCodec) throw new Error('La fuente declara un códec distinto de H.264 o HEVC');
      let codec: 'h264' | 'hevc';
      let parserCodecBasis: NonNullable<VideoMediaLabSample['parserCodecBasis']>;
      if (fixture) {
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
      attempt.codec = codec.toUpperCase() as 'H264' | 'HEVC';
      const sample = await this.host.captureVideoMediaSample(cameraId, sourceId, format, codec, 5_000, fixture,
        stage => onStage?.(stage), { runId: this.mediaLabRunId, attemptId });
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
      Object.assign(attempt, { sessionId: sample.sessionId, startedAt: sample.startedAt,
        codec: sample.codec.toUpperCase() as 'H264' | 'HEVC',
        sourceSequenceDigest: sample.sourceSequenceDigest, outputSequenceDigest: sample.outputSequenceDigest,
        sourceAuCount: sample.sourceAuCount, outputAuCount: sample.outputAuCount, matchedAuCount: sample.matchedAuCount,
        mismatchedAuCount: sample.mismatchedAuCount, incompleteAuCount: sample.incompleteAuCount,
        lostPacketCount: sample.lostPacketCount, consecutiveMatchCount: sample.consecutiveMatchCount,
        matchDurationMs: sample.matchDurationMs, distinctMatchedAuCount: sample.distinctMatchedAuCount,
        hasAlignedKeyframe: sample.hasAlignedKeyframe, processingTraceState: 'NOT_EXPOSED',
        classification: sample.classification, completedAt: new Date().toISOString() });
      attempt.result = sample.status !== 'COMPLETE' || sample.cleanupError ?
        (sample.failureStage && /timeout/iu.test(sample.error ?? sample.failureStage) ? 'TIMEOUT' : 'FAIL') :
        !fixture || sample.classification === 'UNKNOWN_NOT_VERIFIED' ? 'UNKNOWN' :
          sample.bitstreamEvidence?.comparison === 'MATCHED' && sample.provenanceState === 'VERIFIED' ? 'PASS' : 'FAIL';
      this.recordMediaLabAttempt(attempt);
      this.diagnostics.logger.log({ severity: sample.status === 'COMPLETE' ? 'INFO' : 'WARN', component: 'video', stage: 'media-lab-sample',
        sessionId: sample.sessionId, cameraId, message: 'Bounded video-only Camera.UI media sample completed', details: {
          runId: sample.runId, attemptId: sample.attemptId, sourceId, format, codec: sample.codec.toUpperCase(), status: sample.status,
          fixtureId: sample.fixtureId, fixtureFilename: sample.fixtureFilename, fixtureFileSha256: sample.fixtureFileSha256,
          fixtureManifestSha256: sample.fixtureManifestSha256, fixtureManifestGitBlobId: sample.fixtureManifestGitBlobId,
          manifestCommit: sample.manifestCommit, generatorVersion: sample.generatorVersion,
          generationRecipeDigest: sample.generationRecipeDigest, ffmpegVersion: sample.ffmpegVersion,
          provenanceState: sample.provenanceState, packetCount: sample.packetCount, fragmentCount: sample.fragmentCount,
          fmp4Track: sample.fmp4Track, fmp4SampleCount: sample.fmp4SampleCount, videoInfo: sample.videoInfo,
          measuredFps: sample.measuredFps,
          h264AccessUnitCount: sample.h264AccessUnitCount, h264IncompleteAccessUnits: sample.h264IncompleteAccessUnits,
          h264LostPackets: sample.h264LostPackets, hevcAccessUnitCount: sample.hevcAccessUnitCount,
          hevcIncompleteAccessUnits: sample.hevcIncompleteAccessUnits, hevcLostPackets: sample.hevcLostPackets,
          hevcPacketizationTypes: sample.hevcPacketizationTypes, sourceAuCount: sample.sourceAuCount, outputAuCount: sample.outputAuCount,
          parserCodecBasis: sample.parserCodecBasis, matchedAuCount: sample.matchedAuCount, mismatchedAuCount: sample.mismatchedAuCount,
          mismatchCount: sample.mismatchCount, unmatchedAuCount: sample.unmatchedAuCount, incompleteAuCount: sample.incompleteAuCount,
          matchRatio: sample.matchRatio, consecutiveMatchCount: sample.consecutiveMatchCount, matchDurationMs: sample.matchDurationMs,
          distinctMatchedAuCount: sample.distinctMatchedAuCount, lostPacketCount: sample.lostPacketCount,
          hasAlignedKeyframe: sample.hasAlignedKeyframe, firstMatchedSourceIndex: sample.firstMatchedSourceIndex,
          firstMatchedOutputIndex: sample.firstMatchedOutputIndex, sourceSequenceDigest: sample.sourceSequenceDigest,
          outputSequenceDigest: sample.outputSequenceDigest, bitstreamEvidence: sample.bitstreamEvidence,
          processingTraceState: sample.bitstreamEvidence?.processingTraceState ?? 'NOT_EXPOSED',
          reason: sample.bitstreamEvidence?.reason, pipelineTrace: sample.pipelineTrace, classification: sample.classification,
          failureStage: sample.failureStage, stageTimings: sample.stageTimings, cleanupError: sample.cleanupError, error: sample.error,
        } });
      return structuredClone(sample);
    } catch (error) {
      attempt.completedAt = new Date().toISOString();
      attempt.result = error instanceof TimeoutError || (error instanceof Error && /timeout|timed out/iu.test(error.message)) ? 'TIMEOUT' :
        error instanceof Error && error.name === 'AbortError' ? 'ABORTED' : 'FAIL';
      if (fixturePath?.trim()) attempt.provenanceState = 'FAILED';
      const code = error instanceof FixtureVerificationError ? error.code : undefined;
      if (error instanceof FixtureVerificationError) Object.assign(attempt, error.details ?? {});
      attempt.failureReason = new SecretRedactor().text(`${code ? `${code}: ` : ''}${error instanceof Error ? error.message : 'Media lab attempt failed'}`).slice(0, 300);
      this.recordMediaLabAttempt(attempt);
      this.diagnostics.error(error);
      throw error;
    }
  }
  private async readLocalFixture(inputPath: string, runId: string, onStage?: (stage: string) => void): Promise<VerifiedFixtureEvidence> {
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
    let localManifestBytes: Buffer;
    try {
      onStage?.('FIXTURE_READ_MANIFEST');
      const manifestPath = join(dirname(path), 'fixture-manifest.json');
      const manifestInfo = await withTimeout(() => stat(manifestPath), 4_000);
      if (!manifestInfo.isFile() || manifestInfo.size > 64 * 1024) throw new Error('manifest bounds');
      localManifestBytes = readFileSync(manifestPath);
    } catch { throw new FixtureVerificationError('FIXTURE_MANIFEST_MISSING', 'The canonical local fixture manifest is missing or invalid.'); }
    // Embed the canonical manifest at build time. The Camera.UI bundle runs from
    // dist/index.js and is not guaranteed to have the repository docs/ layout.
    const canonicalManifestBytes = Buffer.from(fixtureManifestBase64, 'base64');
    onStage?.('FIXTURE_HASH');
    onStage?.('FIXTURE_EXTRACT');
    const fixture = verifyFixtureEvidence({ fixtureId, runId, fixtureBytes: bytes, canonicalManifestBytes, localManifestBytes,
      buildIdentity: { ...fixtureBuildInfo, gitCommit: this.version.snapshot().gitCommit ?? buildInfo.gitCommit } });
    if (fixture.codec !== expected.codec || fixture.width !== expected.width || fixture.height !== expected.height || Math.abs(fixture.fps - expected.fps) > 0.1) {
      throw new FixtureVerificationError('FIXTURE_METADATA_MISMATCH', 'The fixture does not match the required synthetic media matrix.');
    }
    return fixture;
  }
  async exportBundle(): Promise<void> {
    const bundle = await this.exporter.export(await this.snapshot(), this.diagnostics.limited.snapshot());
    this.downloadUrl = await this.downloadExport(bundle.filePath, bundle.filename);
  }
  private async downloadExport(filePath: string, filename: string, mimeType?: string): Promise<string> {
    try { return await this.host.download(filePath, filename, mimeType); }
    catch (error) {
      // Without a registered download, the host cannot enforce its cleanup TTL.
      try { await this.exporter.discard(filePath); }
      catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Diagnostic download registration and cleanup failed'); }
      throw error;
    }
  }
  getDownloadUrl(): string { return this.downloadUrl; }
  diagnosticMode(cameraId?: string): DiagnosticMode { return this.diagnostics.modes.get(cameraId); }
  async setDiagnosticMode(mode: DiagnosticMode, cameraId?: string): Promise<void> {
    this.diagnostics.modes.set(mode, cameraId, mode === 'TRACE' ? 30 : undefined);
    await this.diagnostics.persistModes();
    this.diagnostics.logger.log({ severity: 'INFO', component: 'diagnostics', stage: 'mode-changed', cameraId,
      message: `Diagnostic mode set to ${mode}`, details: { mode, traceExpiresMinutes: mode === 'TRACE' ? 30 : undefined } });
  }
  diagnosticLog(cameraId?: string, limit = 150): string {
    const lines = this.diagnostics.logs.lines(cameraId, limit);
    if (!lines.length) return 'Todavía no hay eventos registrados para esta vista.';
    const text = lines.join('\n');
    return text.length > 64_000 ? `[Mostrando el final de ${lines.length} eventos]\n${text.slice(-64_000)}` : text;
  }
  diagnosticLogDownloadUrl(cameraId?: string): string { return this.logDownloadUrls.get(cameraId ?? '*') ?? ''; }
  async downloadDiagnosticLog(cameraId?: string): Promise<string> {
    const lines = this.diagnostics.logs.lines(cameraId, 10_000);
    if (!lines.length) throw new Error('Todavía no hay eventos registrados para descargar.');
    const scope = cameraId ? `camera-${cameraId}` : 'all-cameras';
    const { filePath, filename } = await this.exporter.exportLog(`${lines.join('\n')}\n`, `homekit4k-${scope}.log.txt`);
    // Serve diagnostic text as a binary attachment so Safari does not render
    // the log inline in a tab instead of saving the requested .log.txt file.
    const url = await this.downloadExport(filePath, filename, 'application/octet-stream');
    this.logDownloadUrls.set(cameraId ?? '*', url);
    return url;
  }
}
