import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const scriptDir = new URL('.', import.meta.url);
const root = resolve(fileURLToPath(new URL('../..', scriptDir)));
const args = process.argv.slice(2);
function option(name, fallback) { const index = args.indexOf(name); return index < 0 ? fallback : args[index + 1]; }
const logPath = option('--log'); const runId = option('--run-id');
const outputPath = resolve(root, option('--output', 'docs/phase-3-evidence.json'));
if (!logPath || !runId) throw new Error('Usage: node scripts/media-lab/collect-phase3-evidence.mjs --log <Camera.UI plugin log> --run-id <run ID> [--output docs/phase-3-evidence.json]');
const { phase3ExpectedMatrix } = await import(pathToFileURL(resolve(root, 'dist/media/Phase3Evidence.js')).href);
const { sha256, gitBlobId } = await import(pathToFileURL(resolve(root, 'dist/media/FixtureProvenance.js')).href);
const manifestPath = resolve(root, 'docs/fixtures-manifest.json');
const manifestBytes = await readFile(manifestPath);
const manifestCommit = option('--manifest-commit', undefined);
const attempts = new Map();
function discover(value) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) { for (const item of value) discover(item); return; }
  const record = value;
  if (record.stage === 'media-lab-attempt' && record.details && typeof record.details.attemptId === 'string') {
    const details = record.details;
    if (details.runId === runId) attempts.set(details.attemptId, { ...(attempts.get(details.attemptId) ?? {}), ...details });
  }
  for (const child of Object.values(record)) {
    if (typeof child === 'string' && child.startsWith('{')) { try { discover(JSON.parse(child)); } catch { /* unrelated text */ } }
    else if (child && typeof child === 'object') discover(child);
  }
}
const logText = await readFile(resolve(logPath), 'utf8');
for (const line of logText.split(/\r?\n/u)) {
  try { discover(JSON.parse(line)); }
  catch {
    const start = line.indexOf('{');
    if (start >= 0) { try { discover(JSON.parse(line.slice(start))); } catch { /* non-JSON host log line */ } }
  }
}
if (!attempts.size) throw new Error('No structured media-lab attempts for the requested runId were found in the supplied Camera.UI log.');
const normalized = [...attempts.values()].map(attempt => {
  const result = ['PASS', 'FAIL', 'UNKNOWN', 'TIMEOUT', 'ABORTED'].includes(attempt.result) ? attempt.result : 'ABORTED';
  return {
    attemptId: attempt.attemptId, runId: attempt.runId, cameraId: attempt.cameraId, sourceId: attempt.sourceId,
    fixtureId: attempt.fixtureId, format: attempt.format, codec: attempt.codec, sessionId: attempt.sessionId,
    startedAt: attempt.startedAt, completedAt: attempt.completedAt, result,
    classification: attempt.classification ?? 'UNKNOWN_NOT_VERIFIED', provenanceState: attempt.provenanceState ?? 'FAILED',
    fixtureFilename: attempt.fixtureFilename, fixtureFileSha256: attempt.fixtureFileSha256,
    fixtureManifestSha256: attempt.fixtureManifestSha256, fixtureManifestGitBlobId: attempt.fixtureManifestGitBlobId,
    manifestCommit: attempt.manifestCommit, generatorVersion: attempt.generatorVersion,
    generationRecipeDigest: attempt.generationRecipeDigest, ffmpegVersion: attempt.ffmpegVersion,
    sourceSequenceDigest: attempt.sourceSequenceDigest, outputSequenceDigest: attempt.outputSequenceDigest,
    sourceAuCount: attempt.sourceAuCount, outputAuCount: attempt.outputAuCount, matchedAuCount: attempt.matchedAuCount,
    mismatchedAuCount: attempt.mismatchedAuCount, incompleteAuCount: attempt.incompleteAuCount,
    lostPacketCount: attempt.lostPacketCount, consecutiveMatchCount: attempt.consecutiveMatchCount,
    matchDurationMs: attempt.matchDurationMs, distinctMatchedAuCount: attempt.distinctMatchedAuCount,
    hasAlignedKeyframe: attempt.hasAlignedKeyframe, processingTraceState: attempt.processingTraceState,
    failureReason: attempt.failureReason,
  };
});
const canonicalManifest = JSON.parse(manifestBytes.toString('utf8'));
const selected = [];
for (const [fixtureId, format] of phase3ExpectedMatrix) {
  const pass = normalized.find(attempt => attempt.fixtureId === fixtureId && attempt.format === format && attempt.result === 'PASS');
  if (pass) selected.push({ fixtureId, format, attemptId: pass.attemptId });
}
const resolvedManifestCommit = manifestCommit ?? normalized.find(attempt => attempt.provenanceState === 'VERIFIED')?.manifestCommit;
if (!resolvedManifestCommit) throw new Error('No verified attempt identifies the manifest commit; pass --manifest-commit explicitly.');
const document = {
  schemaVersion: 1, runId, manifestCommit: resolvedManifestCommit,
  fixtureManifestSha256: sha256(manifestBytes), fixtureManifestGitBlobId: gitBlobId(manifestBytes),
  generatedAt: new Date().toISOString(), processingTraceState: 'NOT_EXPOSED',
  expectedMatrix: phase3ExpectedMatrix.map(([fixtureId, format]) => ({ fixtureId, format })),
  matrix: selected, attempts: normalized,
};
await writeFile(outputPath, `${JSON.stringify(document, null, 2)}\n`, { mode: 0o600 });
process.stdout.write(`Collected ${normalized.length} attempts for ${runId}; ${selected.length}/12 matrix routes currently have a PASS.\n`);
process.stdout.write(`Evidence: ${outputPath}\nCanonical fixtures: ${canonicalManifest.fixtures.length}\n`);
