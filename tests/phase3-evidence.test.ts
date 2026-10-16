import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { SourceBitstreamExtractor } from '../src/media/SourceBitstreamExtractor.ts';
import { generationRecipeDigest, gitBlobId } from '../src/media/FixtureProvenance.ts';
import { phase3ExpectedMatrix, verifyPhase3Evidence, type Phase3EvidenceDocument } from '../src/media/Phase3Evidence.ts';
import { makeSourceMp4 } from './source-bitstream-fixture.ts';

function makeEvidence() {
  const fixtureId = 'h264-720p'; const bytes = makeSourceMp4('h264', 50);
  const source = SourceBitstreamExtractor.extract(fixtureId, bytes, 30);
  const recipe = { codec: 'h264', width: source.width, height: source.height, fps: source.fps, durationSeconds: 50 / 30,
    encoder: 'fixture-test', encoderOptions: { gop: 30, pixelFormat: 'yuv420p' }, ffmpegVersion: 'ffmpeg test' };
  const generatorVersion = 'homekit4k-fixture-generator/test'; const ffmpegVersion = 'ffmpeg test';
  const entry = { fixtureId, filename: 'h264-720p.mp4', codec: 'H264', width: source.width, height: source.height,
    fps: source.fps, durationSeconds: 50 / 30, encoder: 'fixture-test', encoderVersion: ffmpegVersion,
    generatorVersion, ffmpegVersion, generationRecipe: recipe, generationRecipeDigest: generationRecipeDigest(recipe),
    sha256: createHash('sha256').update(bytes).digest('hex'), sourceBitstream: { codec: 'h264', width: source.width,
      height: source.height, fps: source.fps, sourceAuCount: source.sourceAuCount, sourceSequenceDigest: source.sourceSequenceDigest } };
  const manifestBytes = Buffer.from(`${JSON.stringify({ schemaVersion: 1, generatorVersion, ffmpegVersion,
    generatedAt: new Date(0).toISOString(), fixtures: [entry] })}\n`);
  const manifestSha = createHash('sha256').update(manifestBytes).digest('hex'); const blobId = gitBlobId(manifestBytes);
  const commit = 'a'.repeat(40); const runId = 'HK4K-PHASE3E-TEST'; const attemptId = 'attempt-one';
  const attempt = { attemptId, runId, cameraId: 'lab-camera', sourceId: 'lab-source', fixtureId, format: 'RTP' as const,
    codec: 'H264' as const, sessionId: 'session-one', startedAt: new Date(0).toISOString(), completedAt: new Date(1).toISOString(),
    result: 'UNKNOWN' as const, classification: 'UNKNOWN_NOT_VERIFIED', provenanceState: 'VERIFIED' as const,
    fixtureFilename: entry.filename, fixtureFileSha256: entry.sha256, fixtureManifestSha256: manifestSha,
    fixtureManifestGitBlobId: blobId, manifestCommit: commit, generatorVersion, generationRecipeDigest: entry.generationRecipeDigest,
    ffmpegVersion, sourceSequenceDigest: source.sourceSequenceDigest, sourceAuCount: source.sourceAuCount,
    processingTraceState: 'NOT_EXPOSED' as const, sourceOutputState: 'NOT_CAPTURED' as const };
  const evidence: Phase3EvidenceDocument = { schemaVersion: 1, runId, manifestCommit: commit, fixtureManifestSha256: manifestSha,
    fixtureManifestGitBlobId: blobId, generatedAt: new Date().toISOString(), processingTraceState: 'NOT_EXPOSED',
    expectedMatrix: phase3ExpectedMatrix.map(([id, format]) => ({ fixtureId: id, format })), matrix: [], attempts: [attempt] };
  const context = { canonicalManifestBytes: manifestBytes, committedManifestBytes: Buffer.from(manifestBytes),
    fixtureBytesById: new Map([[fixtureId, bytes]]), requireCompleteMatrix: false };
  return { evidence, context, attempt, entry, source, manifestSha, blobId };
}

test('machine evidence accepts exact fixture, source digest, manifest bytes and run identity', () => {
  const { evidence, context } = makeEvidence();
  assert.equal(verifyPhase3Evidence(evidence, context).attemptCount, 1);
});

test('machine evidence rejects wrong fixture SHA, source digest, codec and fixture ID', () => {
  const wrongSha = makeEvidence(); wrongSha.evidence.attempts[0]!.fixtureFileSha256 = '0'.repeat(64);
  assert.throws(() => verifyPhase3Evidence(wrongSha.evidence, wrongSha.context), /file SHA/u);
  const wrongDigest = makeEvidence(); wrongDigest.evidence.attempts[0]!.sourceSequenceDigest = '0'.repeat(64);
  assert.throws(() => verifyPhase3Evidence(wrongDigest.evidence, wrongDigest.context), /sourceSequenceDigest/u);
  const wrongCodec = makeEvidence(); wrongCodec.evidence.attempts[0]!.codec = 'HEVC';
  assert.throws(() => verifyPhase3Evidence(wrongCodec.evidence, wrongCodec.context), /codec/u);
  const unknown = makeEvidence(); unknown.evidence.attempts[0]!.fixtureId = 'unknown-fixture';
  assert.throws(() => verifyPhase3Evidence(unknown.evidence, unknown.context), /unknown fixtureId/u);
});

test('machine evidence rejects wrong, stale or differing manifests and missing run IDs', () => {
  const wrongHash = makeEvidence(); wrongHash.evidence.fixtureManifestSha256 = '0'.repeat(64);
  assert.throws(() => verifyPhase3Evidence(wrongHash.evidence, wrongHash.context), /manifest SHA/u);
  const stale = makeEvidence(); stale.context.committedManifestBytes = Buffer.from(`${stale.context.canonicalManifestBytes.toString()} `);
  assert.throws(() => verifyPhase3Evidence(stale.evidence, stale.context), /committed manifest/u);
  const mixed = makeEvidence(); mixed.evidence.attempts[0]!.fixtureManifestSha256 = 'f'.repeat(64);
  assert.throws(() => verifyPhase3Evidence(mixed.evidence, mixed.context), /different fixture manifest/u);
  const missingRun = makeEvidence(); missingRun.evidence.runId = '';
  assert.throws(() => verifyPhase3Evidence(missingRun.evidence, missingRun.context), /runId is missing/u);
});

test('machine evidence rejects duplicate attempts and positive classification with invalid provenance', () => {
  const duplicate = makeEvidence(); duplicate.evidence.attempts.push({ ...duplicate.evidence.attempts[0]! });
  assert.throws(() => verifyPhase3Evidence(duplicate.evidence, duplicate.context), /Duplicate attemptId/u);
  const invalidPositive = makeEvidence(); invalidPositive.evidence.attempts[0]!.classification = 'REMUX_REPACKETIZATION';
  invalidPositive.evidence.attempts[0]!.provenanceState = 'FAILED';
  assert.throws(() => verifyPhase3Evidence(invalidPositive.evidence, invalidPositive.context), /lacks validated provenance/u);
});

test('machine evidence accepts a PASS only with fixed AU, keyframe, mismatch and trace criteria', () => {
  const valid = makeEvidence(); const attempt = valid.evidence.attempts[0]!;
  attempt.sourceOutputState = 'OBSERVED';
  attempt.bitstreamEvidence = { source: { kind: 'SOURCE_BITSTREAM', state: 'OBSERVED', fixtureId: attempt.fixtureId!, codec: 'h264',
    auCount: 50, parameterSetTypes: [7, 8], sequenceDigest: attempt.sourceSequenceDigest! },
  output: { kind: 'OUTPUT_RTP_BITSTREAM', state: 'OBSERVED', sessionId: attempt.sessionId!, fixtureId: attempt.fixtureId!, codec: 'h264',
    auCount: 50, sequenceDigest: attempt.sourceSequenceDigest! }, comparison: 'MATCHED', processingTraceState: 'NOT_EXPOSED', reason: 'matched' };
  Object.assign(attempt, { result: 'PASS', classification: 'REMUX_REPACKETIZATION', outputSequenceDigest: attempt.sourceSequenceDigest,
    outputAuCount: 50, matchedAuCount: 50, mismatchedAuCount: 0, incompleteAuCount: 0, lostPacketCount: 0,
    consecutiveMatchCount: 50, matchDurationMs: 1_633, distinctMatchedAuCount: 50, hasAlignedKeyframe: true });
  valid.evidence.matrix = [{ fixtureId: attempt.fixtureId!, format: attempt.format, attemptId: attempt.attemptId }];
  assert.equal(verifyPhase3Evidence(valid.evidence, valid.context).passCount, 1);
  attempt.consecutiveMatchCount = 29;
  assert.throws(() => verifyPhase3Evidence(valid.evidence, valid.context), /fixed source-to-output criteria/u);
});

test('machine evidence retains a failed preflight attempt from a separate run alongside the selected run', () => {
  const value = makeEvidence(); value.evidence.runIds = [value.evidence.runId, 'HK4K-PHASE3E-PRIOR'];
  value.evidence.attempts.push({ ...value.evidence.attempts[0]!, attemptId: 'preflight-failure', runId: 'HK4K-PHASE3E-PRIOR',
    result: 'FAIL', classification: 'UNKNOWN_NOT_VERIFIED', provenanceState: 'FAILED', sourceOutputState: 'NOT_CAPTURED',
    sessionId: undefined, provenanceReconstruction: { state: 'RETAINED_ARTIFACT_MATCHES_CANONICAL',
      method: 'POST_HOC_FIXTURE_ID_AND_SHA256', validatedAt: new Date().toISOString() } });
  const summary = verifyPhase3Evidence(value.evidence, value.context);
  assert.equal(summary.attemptCount, 2); assert.deepEqual(summary.resultCounts, { UNKNOWN: 1, FAIL: 1 });
});
