import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fixtureBuildInfo, fixtureManifestBase64 } from '../src/generated/build-info.ts';
import { gitBlobId, sha256 } from '../src/media/FixtureProvenance.ts';

test('build embeds the exact canonical fixture manifest independently of repository paths', async () => {
  const canonical = await readFile(resolve(process.cwd(), 'docs/fixtures-manifest.json'));
  const embedded = Buffer.from(fixtureManifestBase64, 'base64');
  assert.deepEqual(embedded, canonical);
  assert.equal(sha256(embedded), fixtureBuildInfo.fixtureManifestSha256);
  assert.equal(gitBlobId(embedded), fixtureBuildInfo.fixtureManifestGitBlobId);
});
