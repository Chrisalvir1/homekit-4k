import { createHash } from 'node:crypto';
import { SourceBitstreamExtractor } from '../src/media/SourceBitstreamExtractor.ts';
import { generationRecipeDigest, gitBlobId, verifyFixtureEvidence, type VerifiedFixtureEvidence } from '../src/media/FixtureProvenance.ts';
import { makeSourceMp4 } from './source-bitstream-fixture.ts';

export function makeVerifiedFixture(codec: 'h264' | 'hevc', sampleCount = 50): { bytes: Buffer; evidence: VerifiedFixtureEvidence } {
  const fixtureId = codec === 'h264' ? 'h264-720p' : 'hevc-1080p';
  const bytes = makeSourceMp4(codec, sampleCount);
  const source = SourceBitstreamExtractor.extract(fixtureId, bytes, 30);
  const recipe = { codec, width: source.width, height: source.height, fps: source.fps, durationSeconds: sampleCount / 30,
    encoder: 'test-fixture', encoderOptions: { gop: 30, pixelFormat: 'yuv420p' }, ffmpegVersion: 'ffmpeg test' };
  const generatorVersion = 'homekit4k-fixture-generator/test'; const ffmpegVersion = 'ffmpeg test';
  const entry = { fixtureId, filename: `${fixtureId}.mp4`, codec: codec === 'h264' ? 'H264' as const : 'HEVC' as const,
    width: source.width, height: source.height, fps: source.fps, durationSeconds: sampleCount / 30,
    encoder: 'test-fixture', encoderVersion: ffmpegVersion, generatorVersion, ffmpegVersion,
    generationRecipe: recipe, generationRecipeDigest: generationRecipeDigest(recipe),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    sourceBitstream: { codec, width: source.width, height: source.height, fps: source.fps,
      sourceAuCount: source.sourceAuCount, sourceSequenceDigest: source.sourceSequenceDigest } };
  const manifestBytes = Buffer.from(`${JSON.stringify({ schemaVersion: 1, generatorVersion, ffmpegVersion, generatedAt: new Date(0).toISOString(), fixtures: [entry] })}\n`);
  const evidence = verifyFixtureEvidence({ fixtureId, runId: 'HK4K-TEST-RUN', fixtureBytes: bytes,
    canonicalManifestBytes: manifestBytes, localManifestBytes: Buffer.from(manifestBytes),
    buildIdentity: { fixtureManifestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
      fixtureManifestGitBlobId: gitBlobId(manifestBytes), gitCommit: 'a'.repeat(40) } });
  return { bytes, evidence };
}
