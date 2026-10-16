import { generationRecipeDigest, gitBlobId, sha256, type FixtureManifest } from './FixtureProvenance.ts';
import type { MediaLabAttempt } from '../admin/AdminModels.ts';

export interface Phase3EvidenceMatrixRow { fixtureId: string; format: 'RTP' | 'FMP4'; attemptId: string }
export interface Phase3EvidenceDocument {
  schemaVersion: 1;
  runId: string;
  runIds?: string[];
  manifestCommit: string;
  fixtureManifestSha256: string;
  fixtureManifestGitBlobId: string;
  generatedAt: string;
  processingTraceState: 'NOT_EXPOSED';
  expectedMatrix: Array<{ fixtureId: string; format: 'RTP' | 'FMP4' }>;
  matrix: Phase3EvidenceMatrixRow[];
  attempts: MediaLabAttempt[];
}
export interface Phase3EvidenceVerificationContext {
  canonicalManifestBytes: Buffer;
  committedManifestBytes: Buffer;
  fixtureBytesById: ReadonlyMap<string, Buffer>;
  requireCompleteMatrix?: boolean;
}

export const phase3ExpectedMatrix = [
  ['h264-720p', 'RTP'], ['h264-720p', 'FMP4'], ['h264-1080p', 'RTP'], ['h264-1080p', 'FMP4'],
  ['h264-2k', 'RTP'], ['h264-2k', 'FMP4'], ['hevc-1080p', 'RTP'], ['hevc-1080p', 'FMP4'],
  ['hevc-2k', 'RTP'], ['hevc-2k', 'FMP4'], ['hevc-4k', 'RTP'], ['hevc-4k', 'FMP4'],
] as const satisfies ReadonlyArray<readonly [string, 'RTP' | 'FMP4']>;

export interface Phase3EvidenceVerificationSummary { attemptCount: number; passCount: number; selectedMatrixCount: number; resultCounts: Record<string, number> }
export function verifyPhase3Evidence(document: Phase3EvidenceDocument,
  context: Phase3EvidenceVerificationContext): Phase3EvidenceVerificationSummary {
  const errors: string[] = [];
  const fail = (message: string) => errors.push(message);
  if (document.schemaVersion !== 1) fail('Unsupported evidence schema version.');
  if (!document.runId?.trim()) fail('runId is missing.');
  const acceptedRunIds = new Set(document.runIds?.length ? document.runIds : [document.runId]);
  if (!acceptedRunIds.has(document.runId)) fail('The selected matrix runId is not present in runIds.');
  if (!/^[a-f0-9]{40,64}$/iu.test(document.manifestCommit ?? '')) fail('manifestCommit must be a full Git commit ID.');
  if (document.processingTraceState !== 'NOT_EXPOSED') fail('processingTraceState must preserve the observed NOT_EXPOSED state.');
  const actualManifestSha = sha256(context.canonicalManifestBytes);
  const actualBlobId = gitBlobId(context.canonicalManifestBytes);
  if (actualManifestSha !== document.fixtureManifestSha256) fail('Evidence manifest SHA-256 does not match canonical manifest bytes.');
  if (actualBlobId !== document.fixtureManifestGitBlobId) fail('Evidence manifest Git blob ID does not match canonical manifest bytes.');
  if (!context.committedManifestBytes.equals(context.canonicalManifestBytes)) fail('The committed manifest at manifestCommit differs from the canonical run manifest.');
  let manifest: FixtureManifest | undefined;
  try { manifest = JSON.parse(context.canonicalManifestBytes.toString('utf8')) as FixtureManifest; }
  catch { fail('Canonical fixture manifest is invalid JSON.'); }
  if (!manifest || manifest.schemaVersion !== 1 || !Array.isArray(manifest.fixtures)) fail('Canonical fixture manifest has an invalid structure.');
  const fixtureEntries = new Map((manifest?.fixtures ?? []).map(entry => [entry.fixtureId, entry]));
  const exactExpected = phase3ExpectedMatrix.map(([fixtureId, format]) => ({ fixtureId, format }));
  const expectedKeySet = new Set(exactExpected.map(row => `${row.fixtureId}:${row.format}`));
  const declaredExpected = document.expectedMatrix ?? [];
  const declaredKeys = declaredExpected.map(row => `${row.fixtureId}:${row.format}`);
  if (declaredExpected.length !== exactExpected.length || new Set(declaredKeys).size !== exactExpected.length ||
    exactExpected.some(row => !declaredKeys.includes(`${row.fixtureId}:${row.format}`))) {
    fail('expectedMatrix differs from the fixed 12-route matrix.');
  }

  const attemptsById = new Map<string, MediaLabAttempt>();
  const sessions = new Set<string>();
  const resultCounts: Record<string, number> = {};
  for (const attempt of document.attempts ?? []) {
    if (!attempt.attemptId?.trim()) { fail('An attempt is missing attemptId.'); continue; }
    if (attemptsById.has(attempt.attemptId)) fail(`Duplicate attemptId: ${attempt.attemptId}.`);
    attemptsById.set(attempt.attemptId, attempt);
    if (!acceptedRunIds.has(attempt.runId)) fail(`Attempt ${attempt.attemptId} has an unlisted runId.`);
    if (!attempt.startedAt || attempt.result === 'RUNNING') fail(`Attempt ${attempt.attemptId} is not a terminal recorded attempt.`);
    resultCounts[attempt.result] = (resultCounts[attempt.result] ?? 0) + 1;
    const hasSession = Boolean(attempt.sessionId);
    if (hasSession) {
      if (sessions.has(attempt.sessionId!)) fail(`Duplicate sessionId: ${attempt.sessionId}.`);
      sessions.add(attempt.sessionId!);
    }
    if (attempt.fixtureManifestSha256 && attempt.fixtureManifestSha256 !== document.fixtureManifestSha256) {
      fail(`Attempt ${attempt.attemptId} used a different fixture manifest SHA.`);
    }
    const entry = attempt.fixtureId ? fixtureEntries.get(attempt.fixtureId) : undefined;
    if (attempt.fixtureId && !entry && attempt.provenanceState === 'VERIFIED') fail(`Attempt ${attempt.attemptId} uses unknown fixtureId ${attempt.fixtureId}.`);
    if (attempt.fixtureId && entry && attempt.provenanceReconstruction) {
      const bytes = context.fixtureBytesById.get(attempt.fixtureId);
      if (!bytes || sha256(bytes) !== entry.sha256 || attempt.fixtureFileSha256 !== entry.sha256 ||
        attempt.fixtureFilename !== entry.filename || attempt.fixtureManifestSha256 !== actualManifestSha ||
        attempt.fixtureManifestGitBlobId !== actualBlobId || attempt.sourceSequenceDigest !== entry.sourceBitstream.sourceSequenceDigest) {
        fail(`Attempt ${attempt.attemptId} post-hoc fixture reconstruction does not match retained canonical bytes.`);
      }
    }
    if (attempt.sourceOutputState === 'OBSERVED') {
      const source = attempt.bitstreamEvidence?.source;
      const output = attempt.bitstreamEvidence?.output;
      if (!attempt.sessionId || !source || !output || output.sessionId !== attempt.sessionId || output.fixtureId !== attempt.fixtureId ||
        source.fixtureId !== attempt.fixtureId || source.sequenceDigest !== attempt.sourceSequenceDigest ||
        output.sequenceDigest !== attempt.outputSequenceDigest ||
        output.kind !== (attempt.format === 'RTP' ? 'OUTPUT_RTP_BITSTREAM' : 'OUTPUT_FMP4_BITSTREAM')) {
        fail(`Attempt ${attempt.attemptId} source/output evidence is not correlated to its format and session.`);
      }
    } else if (attempt.sourceOutputState !== 'NOT_CAPTURED') fail(`Attempt ${attempt.attemptId} does not state whether source/output evidence was captured.`);
    if (attempt.provenanceState === 'VERIFIED') {
      if (!entry) { fail(`Attempt ${attempt.attemptId} is marked verified without a known fixture.`); continue; }
      const bytes = context.fixtureBytesById.get(attempt.fixtureId!);
      if (!bytes) fail(`Verified fixture bytes are missing for ${attempt.fixtureId}.`);
      const actualFileSha = bytes ? sha256(bytes) : undefined;
      if (!attempt.fixtureFileSha256 || attempt.fixtureFileSha256 !== entry.sha256 || attempt.fixtureFileSha256 !== actualFileSha) {
        fail(`Attempt ${attempt.attemptId} fixture file SHA does not match actual bytes and manifest.`);
      }
      if (!attempt.fixtureFilename || attempt.fixtureFilename !== entry.filename) fail(`Attempt ${attempt.attemptId} fixture filename does not match manifest.`);
      if (!attempt.fixtureManifestSha256 || attempt.fixtureManifestSha256 !== actualManifestSha) fail(`Attempt ${attempt.attemptId} manifest SHA is missing or invalid.`);
      if (!attempt.fixtureManifestGitBlobId || attempt.fixtureManifestGitBlobId !== actualBlobId) fail(`Attempt ${attempt.attemptId} manifest Git blob ID is missing or invalid.`);
      if (attempt.manifestCommit !== document.manifestCommit) fail(`Attempt ${attempt.attemptId} is tied to a different manifest commit.`);
      if (!attempt.sourceSequenceDigest || attempt.sourceSequenceDigest !== entry.sourceBitstream.sourceSequenceDigest) {
        fail(`Attempt ${attempt.attemptId} sourceSequenceDigest does not match the manifest.`);
      }
      if (!Number.isSafeInteger(attempt.sourceAuCount) || attempt.sourceAuCount !== entry.sourceBitstream.sourceAuCount) {
        fail(`Attempt ${attempt.attemptId} source AU count does not match the manifest.`);
      }
      if (attempt.codec !== entry.codec) fail(`Attempt ${attempt.attemptId} codec does not match the manifest.`);
      if (attempt.generatorVersion !== entry.generatorVersion || attempt.ffmpegVersion !== entry.ffmpegVersion ||
        !attempt.generationRecipeDigest || attempt.generationRecipeDigest !== entry.generationRecipeDigest ||
        generationRecipeDigest(entry.generationRecipe) !== entry.generationRecipeDigest) {
        fail(`Attempt ${attempt.attemptId} generator recipe provenance is invalid.`);
      }
    }
    const positive = attempt.result === 'PASS' || ['REMUX_REPACKETIZATION', 'VERIFIED_PASSTHROUGH'].includes(attempt.classification);
    if (positive && attempt.provenanceState !== 'VERIFIED') fail(`Positive result ${attempt.attemptId} lacks validated provenance.`);
    if (attempt.result === 'PASS') {
      if (attempt.runId !== document.runId) fail(`PASS attempt ${attempt.attemptId} is outside the selected matrix run.`);
      if (attempt.sourceOutputState !== 'OBSERVED') fail(`PASS attempt ${attempt.attemptId} lacks captured source/output evidence.`);
      if (!hasSession || attempt.classification !== 'REMUX_REPACKETIZATION') fail(`PASS attempt ${attempt.attemptId} lacks a session or supported classification.`);
      if (attempt.processingTraceState !== 'NOT_EXPOSED') fail(`Attempt ${attempt.attemptId} processing trace state is missing or invented.`);
      if ((attempt.consecutiveMatchCount ?? 0) < 30 || (attempt.matchDurationMs ?? 0) < 1_000 ||
        (attempt.distinctMatchedAuCount ?? 0) < 2 || attempt.hasAlignedKeyframe !== true ||
        (attempt.mismatchedAuCount ?? 1) !== 0 || (attempt.incompleteAuCount ?? 1) !== 0 || (attempt.lostPacketCount ?? 1) !== 0 ||
        !attempt.outputSequenceDigest || attempt.sourceSequenceDigest !== entry?.sourceBitstream.sourceSequenceDigest) {
        fail(`PASS attempt ${attempt.attemptId} does not meet the fixed source-to-output criteria.`);
      }
    }
  }

  const matrixKeys = new Set<string>();
  for (const row of document.matrix ?? []) {
    const key = `${row.fixtureId}:${row.format}`;
    if (!expectedKeySet.has(key)) fail(`Unexpected matrix row ${key}.`);
    if (matrixKeys.has(key)) fail(`Duplicate matrix row ${key}.`);
    matrixKeys.add(key);
    const attempt = attemptsById.get(row.attemptId);
    if (!attempt || attempt.result !== 'PASS' || attempt.runId !== document.runId || attempt.fixtureId !== row.fixtureId || attempt.format !== row.format) {
      fail(`Matrix row ${key} does not reference a matching PASS attempt.`);
    }
  }
  if (context.requireCompleteMatrix !== false) {
    for (const row of exactExpected) if (!matrixKeys.has(`${row.fixtureId}:${row.format}`)) fail(`Missing expected matrix route ${row.fixtureId}:${row.format}.`);
  }
  if (errors.length) throw new Error(`Phase 3 evidence verification failed (${errors.length}):\n- ${errors.join('\n- ')}`);
  return { attemptCount: document.attempts.length, passCount: resultCounts.PASS ?? 0, selectedMatrixCount: matrixKeys.size, resultCounts };
}
