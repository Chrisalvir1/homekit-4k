import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const evidencePath = resolve(root, process.argv[2] ?? 'docs/phase-3-evidence.json');
const evidence = JSON.parse(await readFile(evidencePath, 'utf8'));
if (!/^[a-f0-9]{40,64}$/iu.test(evidence.manifestCommit ?? '')) throw new Error('Evidence manifestCommit must be a full Git commit ID.');
const canonicalManifestBytes = await readFile(resolve(root, 'docs/fixtures-manifest.json'));
const committedManifestBytes = execFileSync('git', ['show', `${evidence.manifestCommit}:docs/fixtures-manifest.json`], { cwd: root, maxBuffer: 1024 * 1024 });
const manifest = JSON.parse(canonicalManifestBytes.toString('utf8'));
const fixtureBytesById = new Map();
for (const fixture of manifest.fixtures) {
  try { fixtureBytesById.set(fixture.fixtureId, await readFile(resolve(root, '.lab-artifacts/fixtures', fixture.filename))); }
  catch { /* verifier will report any fixture bytes required for verified evidence */ }
}
const { verifyPhase3Evidence } = await import(pathToFileURL(resolve(root, 'dist/media/Phase3Evidence.js')).href);
const summary = verifyPhase3Evidence(evidence, { canonicalManifestBytes, committedManifestBytes, fixtureBytesById });
process.stdout.write(`Phase 3 evidence PASS: ${summary.attemptCount} attempts; ${summary.passCount} PASS; ${summary.selectedMatrixCount}/12 routes selected.\n`);
process.stdout.write(`Results: ${JSON.stringify(summary.resultCounts)}\n`);
