import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const generator = join(root, 'scripts/media-lab/generate-fixtures.mjs');
const ids = ['h264-720p', 'hevc-1080p'];
const temporaryRoots = [];
function runOne(output) {
  const fixtureDir = join(output, 'fixtures'); const manifestPath = join(output, 'manifest.json');
  const result = spawnSync(process.execPath, [generator], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, HK4K_FIXTURE_IDS: ids.join(','), HK4K_FIXTURE_OUTPUT_DIR: fixtureDir, HK4K_FIXTURE_MANIFEST_PATH: manifestPath } });
  if (result.status !== 0) throw new Error(`Fixture determinism generation failed: ${(result.stderr || result.stdout).slice(-2500)}`);
  return { fixtureDir, manifestPath };
}
try {
  const firstRoot = await mkdtemp(join(tmpdir(), 'homekit4k-fixture-a-')); temporaryRoots.push(firstRoot);
  const secondRoot = await mkdtemp(join(tmpdir(), 'homekit4k-fixture-b-')); temporaryRoots.push(secondRoot);
  const firstPaths = runOne(firstRoot); const secondPaths = runOne(secondRoot);
  const firstManifest = JSON.parse(await readFile(firstPaths.manifestPath, 'utf8'));
  const secondManifest = JSON.parse(await readFile(secondPaths.manifestPath, 'utf8'));
  const rows = [];
  for (const fixtureId of ids) {
    const first = firstManifest.fixtures.find(entry => entry.fixtureId === fixtureId);
    const second = secondManifest.fixtures.find(entry => entry.fixtureId === fixtureId);
    if (!first || !second) throw new Error(`Missing determinism fixture ${fixtureId}`);
    const [firstBytes, secondBytes] = await Promise.all([
      readFile(join(firstPaths.fixtureDir, `${fixtureId}.mp4`)), readFile(join(secondPaths.fixtureDir, `${fixtureId}.mp4`)),
    ]);
    const fileShaA = createHash('sha256').update(firstBytes).digest('hex');
    const fileShaB = createHash('sha256').update(secondBytes).digest('hex');
    const byteDeterministic = fileShaA === fileShaB;
    const bitstreamDeterministic = first.sourceBitstream.sourceSequenceDigest === second.sourceBitstream.sourceSequenceDigest;
    rows.push({ fixtureId, encoder: first.encoder, ffmpegVersion: first.ffmpegVersion,
      fixtureFileSha256A: fileShaA, fixtureFileSha256B: fileShaB,
      sourceSequenceDigestA: first.sourceBitstream.sourceSequenceDigest,
      sourceSequenceDigestB: second.sourceBitstream.sourceSequenceDigest,
      byteDeterministic, bitstreamDeterministic });
  }
  const report = { schemaVersion: 1, runs: 2, generatedAt: new Date().toISOString(),
    ffmpeg: basename(process.env.HK4K_FFMPEG ?? 'ffmpeg'), fixtures: rows };
  const reportPath = process.env.HK4K_FIXTURE_DETERMINISM_REPORT;
  if (reportPath) await writeFile(resolve(reportPath), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (rows.some(row => !row.bitstreamDeterministic)) process.exitCode = 2;
} finally {
  await Promise.all(temporaryRoots.map(path => rm(path, { recursive: true, force: true })));
}
