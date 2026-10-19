import { randomUUID } from 'node:crypto';
import { AudioPolicy } from '../media/AudioPolicy.ts';
import { AudioEvidenceStore } from './AudioSessionEvidence.ts';
import type { AudioSessionEvidence, AudioFixtureIdentity } from './AudioSessionEvidence.ts';
import type { AudioSourceInspection, AudioTarget } from './AudioTypes.ts';
export interface AudioLabRequest { cameraId: string; sourceId: string; input: AudioSourceInspection; target: AudioTarget;
  fixture: AudioFixtureIdentity; videoFixtureId: string; labDirectory: string; recordingBackend?: 'RTP_OPUS_MONO' | 'HOST_FMP4_AAC_EXPERIMENTAL' }
export interface AudioCapturePort { capture(request: AudioLabRequest, identity: { runId: string; attemptId: string; sessionId: string }, signal: AbortSignal): Promise<AudioSessionEvidence> }
export class NativeAudioEngine {
  readonly evidence = new AudioEvidenceStore();
  readonly policy = new AudioPolicy();
  readonly runId = `HK4K-PHASE4-${randomUUID()}`;
  private readonly pending = new Set<Promise<void>>();
  private readonly jobs = new Map<string, AbortController>(); private closed = false;
  constructor(private readonly port?: AudioCapturePort, private readonly emit: (e: AudioSessionEvidence) => void = () => undefined) {}
  plan(input: AudioSourceInspection, target: AudioTarget) { return target.route === 'HKSV_RECORDING_AUDIO' ? this.policy.recording(input, target) : this.policy.live(input, target); }
  start(request: AudioLabRequest): string {
    if (this.closed || !this.port) throw new Error('Audio capture is unavailable');
    if (!this.plan(request.input, request.target).allowed || !request.target.laboratoryOnly) throw new Error('Audio route or input is not explicitly negotiated for the laboratory');
    if (this.jobs.size >= 1) throw new Error('An audio laboratory capture is already active');
    const attemptId = randomUUID(), sessionId = `HK4K-AUDIO-${randomUUID()}`, controller = new AbortController();
    this.jobs.set(attemptId, controller);
    const record = (e: AudioSessionEvidence) => { const safe = this.evidence.record(e); try { this.emit(safe); } catch { /* A log sink cannot break capture cleanup or evidence retention. */ } };
    const initial: AudioSessionEvidence = { schemaVersion: 1, runId: this.runId, attemptId, sessionId,
      cameraId: request.cameraId, sourceId: request.sourceId, provenanceState: 'NOT_CHECKED', fixture: request.fixture, route: request.target.route,
      transport: request.target.codec === 'OPUS' ? 'CAMERA_UI_RAW_RTP' : 'CAMERA_UI_FMP4',
      inputCodec: request.input.codec, inputSampleRate: request.fixture.sampleRate, inputChannels: request.fixture.channels,
      requestedCodec: request.target.codec, inputDuration: request.fixture.durationMs,
      resampling: 'NOT_EXPOSED', encoding: 'NOT_EXPOSED', videoProcessing: 'UNKNOWN_NOT_VERIFIED',
      classification: 'UNKNOWN_NOT_VERIFIED', result: 'RUNNING', startedAt: new Date().toISOString(), stages: [],
      signalAnalysis: 'PENDING_EXTERNAL_SYNTHETIC_DECODE', warnings: ['Raw RTP/FMP4 component test; no HomeKit transport, SRTP, WebRTC or SFrame is exercised.'] };
    record(initial);
    const pending = this.port.capture(request, { runId: this.runId, attemptId, sessionId }, controller.signal).then(record, cause => {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      record({ ...initial, result: controller.signal.aborted ? 'ABORTED' : 'FAIL', completedAt: new Date().toISOString(),
        error: { code: 'AUDIO_CAPTURE_FAILED', message: error.message, cause: error.cause instanceof Error ? error.cause.message : undefined } });
    }).finally(() => { this.jobs.delete(attemptId); this.pending.delete(pending); });
    this.pending.add(pending);
    void pending.catch(() => undefined);
    return attemptId;
  }
  snapshot() { return { runId: this.runId, activeJobs: this.jobs.size, attempts: this.evidence.snapshot(),
    publication: 'NOT_IMPLEMENTED', transports: { classic: 'NOT_VERIFIED', multiTier: 'NOT_IMPLEMENTED', webRtc: 'NOT_IMPLEMENTED', sframe: 'NOT_IMPLEMENTED', hksv: 'NOT_IMPLEMENTED' } }; }
  async close(): Promise<void> { this.closed = true; for (const c of this.jobs.values()) c.abort(new Error('Audio engine shutdown')); await Promise.allSettled(this.pending); }
}
