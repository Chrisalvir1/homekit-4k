import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';
import type { AudioFixtureIdentity } from './AudioSessionEvidence.ts';
export interface AudioManifest { schemaVersion: number; fixtures: (Omit<AudioFixtureIdentity, 'manifestSha256'> & { filename: string })[] }
export async function verifyAudioFixture(directory: string, fixtureId: string, manifestBytes: Buffer): Promise<AudioFixtureIdentity> {
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as AudioManifest;
  if (manifest.schemaVersion !== 1) throw new Error('Unsupported audio manifest');
  const entry = manifest.fixtures.find(f => f.fixtureId === fixtureId);
  if (!entry || basename(entry.filename) !== entry.filename || !/^[a-z0-9.-]+$/u.test(entry.filename)) throw new Error('Unknown synthetic audio fixture');
  const root = await realpath(directory), path = await realpath(join(root, entry.filename));
  if (!path.startsWith(root + sep) || (await stat(path)).size > 2_000_000) throw new Error('Audio fixture bounds exceeded');
  const bytes = await readFile(path); const sha = createHash('sha256').update(bytes).digest('hex');
  if (sha !== entry.fixtureSha256) throw new Error('AUDIO_FIXTURE_SHA_MISMATCH');
  if (!Number.isSafeInteger(entry.sampleCount) || entry.sampleCount <= 0 || !/^[a-f0-9]{64}$/u.test(entry.audioSequenceDigest)) throw new Error('Invalid audio fixture ground truth');
  return { fixtureId: entry.fixtureId, fixtureSha256: sha, manifestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
    audioSequenceDigest: entry.audioSequenceDigest, codec: entry.codec, sampleRate: entry.sampleRate, channels: entry.channels,
    sampleCount: entry.sampleCount, durationMs: entry.durationMs, generatorVersion: entry.generatorVersion };
}
