import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { SourceBitstreamExtractor } from '../src/media/SourceBitstreamExtractor.ts';
import { generationRecipeDigest, gitBlobId, isVerifiedFixtureEvidence, verifyFixtureEvidence } from '../src/media/FixtureProvenance.ts';
import { makeSourceMp4 } from './source-bitstream-fixture.ts';

function fixtureInput(overrides: { fixtureId?: string; localManifestTransform?: (bytes: Buffer) => Buffer;
  manifestTransform?: (manifest: Record<string, unknown>) => Record<string, unknown>; fixtureTransform?: (bytes: Buffer) => Buffer;
  expectedSha?: string } = {}) {
  const fixtureId = 'h264-720p'; const bytes = makeSourceMp4('h264', 50); const source = SourceBitstreamExtractor.extract(fixtureId, bytes, 30);
  const recipe = { codec: 'h264', width: 1280, height: 720, fps: 30, durationSeconds: 50 / 30,
    encoder: 'test-fixture', encoderOptions: { gop: 30, pixelFormat: 'yuv420p' }, ffmpegVersion: 'ffmpeg test' };
  const generatorVersion = 'homekit4k-fixture-generator/test'; const ffmpegVersion = 'ffmpeg test';
  const entry = { fixtureId, filename: 'h264-720p.mp4', codec: 'H264', width: source.width, height: source.height,
    fps: source.fps, durationSeconds: 50 / 30, encoder: 'test-fixture', encoderVersion: ffmpegVersion,
    generatorVersion, ffmpegVersion, generationRecipe: recipe, generationRecipeDigest: generationRecipeDigest(recipe),
    sha256: createHash('sha256').update(bytes).digest('hex'), sourceBitstream: { codec: 'h264', width: source.width,
      height: source.height, fps: source.fps, sourceAuCount: source.sourceAuCount, sourceSequenceDigest: source.sourceSequenceDigest } };
  let manifest: Record<string, unknown> = { schemaVersion: 1, generatorVersion, ffmpegVersion,
    generatedAt: new Date(0).toISOString(), fixtures: [entry] };
  if (overrides.manifestTransform) manifest = overrides.manifestTransform(manifest);
  const canonical = Buffer.from(`${JSON.stringify(manifest)}\n`);
  const local = overrides.localManifestTransform?.(canonical) ?? Buffer.from(canonical);
  return { fixtureId: overrides.fixtureId ?? fixtureId, fixtureBytes: overrides.fixtureTransform?.(bytes) ?? bytes,
    canonicalManifestBytes: canonical, localManifestBytes: local,
    buildIdentity: { fixtureManifestSha256: overrides.expectedSha ?? createHash('sha256').update(canonical).digest('hex'),
      fixtureManifestGitBlobId: gitBlobId(canonical), gitCommit: '1'.repeat(40) } };
}

test('fixture provenance verifies the exact file, canonical manifest, source digest, recipe and Git identity', () => {
  const input = fixtureInput();
  const fixture = verifyFixtureEvidence({ ...input, runId: 'HK4K-PHASE3E-TEST' });
  assert.equal(isVerifiedFixtureEvidence(fixture), true);
  assert.equal(fixture.provenance.fixtureFileSha256, createHash('sha256').update(input.fixtureBytes).digest('hex'));
  assert.equal(fixture.provenance.fixtureManifestGitBlobId, gitBlobId(input.canonicalManifestBytes));
  assert.equal(fixture.provenance.manifestCommit, '1'.repeat(40));
  assert.equal(fixture.provenance.fixtureManifestSha256, input.buildIdentity.fixtureManifestSha256);
  assert.equal(fixture.sourceSequenceDigest, SourceBitstreamExtractor.extract('h264-720p', input.fixtureBytes, 30).sourceSequenceDigest);
});

test('fixture provenance fails closed for a wrong MP4 SHA-256', () => {
  const input = fixtureInput({ fixtureTransform: bytes => { const changed = Buffer.from(bytes); const index = changed.length - 1;
    changed[index] = (changed[index] ?? 0) ^ 0xff; return changed; } });
  assert.throws(() => verifyFixtureEvidence({ ...input, runId: 'HK4K-TEST' }), error => (error as { code?: string }).code === 'FIXTURE_SHA_MISMATCH');
});

test('fixture provenance fails closed for an extracted bitstream digest mismatch', () => {
  const input = fixtureInput({ manifestTransform: manifest => {
    const copy = structuredClone(manifest) as { fixtures: Array<{ sourceBitstream: { sourceSequenceDigest: string } }> };
    copy.fixtures[0]!.sourceBitstream.sourceSequenceDigest = '0'.repeat(64); return copy;
  } });
  input.buildIdentity.fixtureManifestSha256 = createHash('sha256').update(input.canonicalManifestBytes).digest('hex');
  input.buildIdentity.fixtureManifestGitBlobId = gitBlobId(input.canonicalManifestBytes);
  assert.throws(() => verifyFixtureEvidence({ ...input, runId: 'HK4K-TEST' }), error => (error as { code?: string }).code === 'FIXTURE_BITSTREAM_MISMATCH');
});

test('fixture provenance rejects a sibling or stale manifest that differs from the packaged canonical manifest', () => {
  const sibling = fixtureInput({ localManifestTransform: bytes => Buffer.concat([bytes, Buffer.from(' ')]) });
  assert.throws(() => verifyFixtureEvidence({ ...sibling, runId: 'HK4K-TEST' }), error => (error as { code?: string }).code === 'FIXTURE_MANIFEST_MISMATCH');
  const stale = fixtureInput({ expectedSha: '0'.repeat(64) });
  assert.throws(() => verifyFixtureEvidence({ ...stale, runId: 'HK4K-TEST' }), error => (error as { code?: string }).code === 'FIXTURE_MANIFEST_MISMATCH');
});

test('fixture provenance rejects an unknown fixture ID, inconsistent codec, recipe tampering and a missing run ID', () => {
  const unknown = fixtureInput({ fixtureId: 'not-in-manifest' });
  assert.throws(() => verifyFixtureEvidence({ ...unknown, runId: 'HK4K-TEST' }), error => (error as { code?: string }).code === 'FIXTURE_ID_UNKNOWN');
  const wrongCodec = fixtureInput({ manifestTransform: manifest => {
    const copy = structuredClone(manifest) as { fixtures: Array<{ codec: string }> }; copy.fixtures[0]!.codec = 'HEVC'; return copy;
  } });
  wrongCodec.buildIdentity.fixtureManifestSha256 = createHash('sha256').update(wrongCodec.canonicalManifestBytes).digest('hex');
  wrongCodec.buildIdentity.fixtureManifestGitBlobId = gitBlobId(wrongCodec.canonicalManifestBytes);
  assert.throws(() => verifyFixtureEvidence({ ...wrongCodec, runId: 'HK4K-TEST' }), error => (error as { code?: string }).code === 'FIXTURE_BITSTREAM_MISMATCH');
  const wrongRecipe = fixtureInput({ manifestTransform: manifest => {
    const copy = structuredClone(manifest) as { fixtures: Array<{ generationRecipeDigest: string }> };
    copy.fixtures[0]!.generationRecipeDigest = '0'.repeat(64); return copy;
  } });
  wrongRecipe.buildIdentity.fixtureManifestSha256 = createHash('sha256').update(wrongRecipe.canonicalManifestBytes).digest('hex');
  wrongRecipe.buildIdentity.fixtureManifestGitBlobId = gitBlobId(wrongRecipe.canonicalManifestBytes);
  assert.throws(() => verifyFixtureEvidence({ ...wrongRecipe, runId: 'HK4K-TEST' }), error => (error as { code?: string }).code === 'FIXTURE_RECIPE_MISMATCH');
  assert.throws(() => verifyFixtureEvidence({ ...fixtureInput(), runId: '' }), error => (error as { code?: string }).code === 'FIXTURE_IDENTITY_MISSING');
});
