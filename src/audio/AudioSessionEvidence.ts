import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';
import type { AudioClassification, AudioRoute, AudioClockEvidence } from './AudioTypes.ts';
export interface AudioFixtureIdentity {
  fixtureId: string; fixtureSha256: string; manifestSha256: string; audioSequenceDigest: string;
  codec: string; sampleRate: number; channels: number; sampleCount: number; durationMs: number; generatorVersion: string;
}
export interface AudioSessionEvidence {
  schemaVersion: 1; runId: string; attemptId: string; sessionId: string; cameraId: string; sourceId: string;
  provenanceState: 'VERIFIED' | 'FAILED' | 'NOT_CHECKED';
  fixture: AudioFixtureIdentity; route: AudioRoute; transport: 'CAMERA_UI_RAW_RTP' | 'CAMERA_UI_FMP4' | 'CAMERA_UI_RTP_TO_AUDIO_FMP4';
  inputCodec: string; inputSampleRate: number; inputChannels: number;
  requestedCodec: string; outputCodec?: string; outputClockRate?: number; outputChannels?: number;
  packetDurationMs?: number; packetCount?: number; sequenceGaps?: number; timestampDelta?: number;
  inputDuration: number; outputDuration?: number; clock?: AudioClockEvidence;
  resampling: 'REQUESTED' | 'NOT_REQUESTED' | 'NOT_EXPOSED'; encoding: 'REQUESTED' | 'NOT_REQUESTED' | 'NOT_EXPOSED';
  videoProcessing: 'REMUX_REPACKETIZATION' | 'UNKNOWN_NOT_VERIFIED';
  classification: AudioClassification; result: 'RUNNING' | 'PASS' | 'FAIL' | 'UNKNOWN' | 'TIMEOUT' | 'ABORTED';
  startedAt: string; completedAt?: string; stages: { stage: string; status: string; durationMs: number }[];
  recording?: { sampleEntry: string; trackId: number; timescale: number; audioSpecificConfig: string;
    profile: string; sampleRate: number; channels: number; sampleCount: number; durationMs: number; continuityErrors: number; digest: string };
  outputArtifactSha256?: string; outputAudioSequenceDigest?: string;
  videoEvidence?: import('../media/AccessUnitMatcher.ts').AccessUnitMatchResult & { fixtureSha256: string };
  performance?: { wallMs: number; pluginCpuMs: number; pluginRssBytes: number };
  signalAnalysis: 'PENDING_EXTERNAL_SYNTHETIC_DECODE' | 'VERIFIED' | 'FAILED';
  error?: { code: string; message: string; cause?: string }; warnings: string[];
}
export class AudioEvidenceStore {
  private readonly attempts = new Map<string, AudioSessionEvidence>();
  record(evidence: AudioSessionEvidence): AudioSessionEvidence {
    if (!evidence.runId || !evidence.attemptId || !evidence.sessionId) throw new Error('Audio evidence requires correlation IDs');
    const select = (value: object, keys: string[]) => Object.fromEntries(keys.filter(k => k in value).map(k => [k, (value as Record<string, unknown>)[k]]));
    const top = select(evidence, ['schemaVersion', 'runId', 'attemptId', 'sessionId', 'cameraId', 'sourceId', 'route', 'transport', 'provenanceState', 'inputCodec', 'inputSampleRate', 'inputChannels', 'requestedCodec', 'outputCodec', 'outputClockRate', 'outputChannels', 'packetDurationMs', 'packetCount', 'sequenceGaps', 'timestampDelta', 'inputDuration', 'outputDuration', 'resampling', 'encoding', 'videoProcessing', 'classification', 'result', 'startedAt', 'completedAt', 'outputArtifactSha256', 'outputAudioSequenceDigest', 'signalAnalysis']);
    top.fixture = select(evidence.fixture, ['fixtureId', 'fixtureSha256', 'manifestSha256', 'audioSequenceDigest', 'codec', 'sampleRate', 'channels', 'sampleCount', 'durationMs', 'generatorVersion']);
    top.stages = evidence.stages.slice(0, 64).map(s => select(s, ['stage', 'status', 'durationMs']));
    top.warnings = evidence.warnings.slice(0, 32);
    if (evidence.error) top.error = select(evidence.error, ['code', 'message', 'cause']);
    if (evidence.clock) top.clock = select(evidence.clock, ['verificationScope', 'status', 'clockRate', 'packetCount', 'firstTimestamp', 'lastTimestamp', 'expectedTimestampDelta', 'observedTimestampDelta', 'payloadDurationMs', 'wallClockDurationMs', 'sequenceGaps', 'reorderedPackets', 'timestampErrors', 'timestampAnomalies', 'timestampAnomaliesTruncated', 'durationDriftMs']);
    if (evidence.recording) top.recording = select(evidence.recording, ['sampleEntry', 'trackId', 'timescale', 'audioSpecificConfig', 'profile', 'sampleRate', 'channels', 'sampleCount', 'durationMs', 'continuityErrors', 'digest']);
    if (evidence.videoEvidence) top.videoEvidence = select(evidence.videoEvidence, ['fixtureId', 'fixtureSha256', 'sessionId', 'codec', 'status', 'sourceAuCount', 'outputAuCount', 'matchedAuCount', 'mismatchedAuCount', 'unmatchedAuCount', 'incompleteAuCount', 'lostPacketCount', 'matchRatio', 'consecutiveMatchCount', 'matchDurationMs', 'distinctMatchedAuCount', 'hasAlignedKeyframe', 'firstMatchedSourceIndex', 'firstMatchedOutputIndex', 'sourceSequenceDigest', 'outputSequenceDigest', 'reason']);
    if (evidence.performance) top.performance = select(evidence.performance, ['wallMs', 'pluginCpuMs', 'pluginRssBytes']);
    const safe = new SecretRedactor().redact(top) as AudioSessionEvidence;
    this.attempts.set(evidence.attemptId, structuredClone(safe));
    if (this.attempts.size > 128) this.attempts.delete(this.attempts.keys().next().value!);
    return structuredClone(safe);
  }
  snapshot(): AudioSessionEvidence[] { return structuredClone([...this.attempts.values()]); }
}
