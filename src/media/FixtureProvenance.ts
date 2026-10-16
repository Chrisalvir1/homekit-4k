import { createHash } from 'node:crypto';
import { SourceBitstreamExtractor, type SourceBitstream } from './SourceBitstreamExtractor.ts';

export interface FixtureManifestEntry {
  fixtureId: string;
  filename: string;
  codec: 'H264' | 'HEVC';
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  encoder: string;
  encoderVersion: string;
  generatorVersion: string;
  ffmpegVersion: string;
  generationRecipe: Record<string, unknown>;
  generationRecipeDigest: string;
  sha256: string;
  sourceBitstream: { codec: 'h264' | 'hevc'; width: number; height: number; fps: number; sourceAuCount: number; sourceSequenceDigest: string };
}
export interface FixtureManifest {
  schemaVersion: 1;
  generatorVersion: string;
  ffmpegVersion: string;
  generatedAt: string;
  fixtures: FixtureManifestEntry[];
}
export interface FixtureProvenance {
  runId: string;
  fixtureFilename: string;
  fixtureFileSha256: string;
  fixtureManifestSha256: string;
  fixtureManifestGitBlobId: string;
  manifestCommit: string;
  generatorVersion: string;
  generationRecipeDigest: string;
  ffmpegVersion: string;
}
export type VerifiedFixtureEvidence = SourceBitstream & {
  provenance: Readonly<FixtureProvenance>;
  readonly verification: 'CANONICAL_MANIFEST_AND_FIXTURE_HASHES';
};
export interface FixtureBuildIdentity {
  fixtureManifestSha256: string;
  fixtureManifestGitBlobId: string;
  gitCommit: string | null;
}
export interface FixtureVerificationDetails {
  fixtureFilename?: string;
  fixtureFileSha256?: string;
  fixtureManifestSha256?: string;
  localManifestSha256?: string;
  fixtureManifestGitBlobId?: string;
  sourceSequenceDigest?: string;
  sourceAuCount?: number;
}
export class FixtureVerificationError extends Error {
  constructor(readonly code: string, message: string, readonly details?: FixtureVerificationDetails) { super(message); this.name = 'FixtureVerificationError'; }
}

const verifiedObjects = new WeakSet<object>();
const hex = /^[a-f0-9]{64}$/u;
export function sha256(bytes: Uint8Array | string): string { return createHash('sha256').update(bytes).digest('hex'); }
export function gitBlobId(bytes: Uint8Array): string {
  const header = Buffer.from(`blob ${bytes.byteLength}\0`);
  return createHash('sha1').update(header).update(bytes).digest('hex');
}
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(',')}}`;
  }
  const encoded = JSON.stringify(value);
  if (typeof encoded !== 'string') throw new TypeError('Value is not JSON serializable');
  return encoded;
}
export function generationRecipeDigest(recipe: unknown): string { return sha256(canonicalJson(recipe)); }
export function isVerifiedFixtureEvidence(value: unknown): value is VerifiedFixtureEvidence {
  return typeof value === 'object' && value !== null && verifiedObjects.has(value);
}

export function verifyFixtureEvidence(input: {
  fixtureId: string;
  runId: string;
  fixtureBytes: Buffer;
  canonicalManifestBytes: Buffer;
  localManifestBytes: Buffer;
  buildIdentity: FixtureBuildIdentity;
}): VerifiedFixtureEvidence {
  const { fixtureId, runId, fixtureBytes, canonicalManifestBytes, localManifestBytes, buildIdentity } = input;
  const actualFixtureSha256 = sha256(fixtureBytes);
  const manifestSha256 = sha256(canonicalManifestBytes);
  const sharedDetails: FixtureVerificationDetails = { fixtureFilename: `${fixtureId}.mp4`, fixtureFileSha256: actualFixtureSha256,
    fixtureManifestSha256: manifestSha256, localManifestSha256: sha256(localManifestBytes) };
  if (!fixtureId.trim() || !runId.trim()) throw new FixtureVerificationError('FIXTURE_IDENTITY_MISSING', 'Fixture ID and run ID are required.');
  if (!/^[a-f0-9]{40,64}$/iu.test(buildIdentity.gitCommit ?? '')) {
    throw new FixtureVerificationError('FIXTURE_BUILD_UNIDENTIFIED', 'The plugin build is not tied to a committed Git revision.');
  }
  if (!hex.test(buildIdentity.fixtureManifestSha256) || manifestSha256 !== buildIdentity.fixtureManifestSha256 ||
    sha256(localManifestBytes) !== manifestSha256 || !localManifestBytes.equals(canonicalManifestBytes)) {
    throw new FixtureVerificationError('FIXTURE_MANIFEST_MISMATCH', 'The local fixture manifest does not match the canonical manifest embedded in this build.', sharedDetails);
  }
  const blobId = gitBlobId(canonicalManifestBytes);
  if (blobId !== buildIdentity.fixtureManifestGitBlobId) {
    throw new FixtureVerificationError('FIXTURE_MANIFEST_BLOB_MISMATCH', 'The fixture manifest Git blob does not match the build identity.',
      { ...sharedDetails, fixtureManifestGitBlobId: blobId });
  }
  let manifest: FixtureManifest;
  try { manifest = JSON.parse(canonicalManifestBytes.toString('utf8')) as FixtureManifest; }
  catch { throw new FixtureVerificationError('FIXTURE_MANIFEST_INVALID', 'The canonical fixture manifest is invalid JSON.'); }
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.fixtures) || !manifest.generatorVersion || !manifest.ffmpegVersion) {
    throw new FixtureVerificationError('FIXTURE_MANIFEST_INVALID', 'The canonical fixture manifest is missing required fields.');
  }
  const entry = manifest.fixtures.find(item => item.fixtureId === fixtureId);
  if (!entry || !/^[a-z0-9-]+\.mp4$/u.test(entry.filename) || entry.filename !== `${fixtureId}.mp4`) {
    throw new FixtureVerificationError('FIXTURE_ID_UNKNOWN', 'The fixture ID is not declared by the canonical manifest.');
  }
  if (!hex.test(entry.sha256) || sha256(fixtureBytes) !== entry.sha256) {
    throw new FixtureVerificationError('FIXTURE_SHA_MISMATCH', 'The fixture MP4 SHA-256 does not match its canonical manifest entry.',
      { ...sharedDetails, fixtureFilename: entry.filename, fixtureManifestGitBlobId: blobId });
  }
  if (generationRecipeDigest(entry.generationRecipe) !== entry.generationRecipeDigest) {
    throw new FixtureVerificationError('FIXTURE_RECIPE_MISMATCH', 'The fixture generation recipe digest is invalid.');
  }
  if (entry.generatorVersion !== manifest.generatorVersion || entry.ffmpegVersion !== manifest.ffmpegVersion ||
    !hex.test(entry.generationRecipeDigest)) {
    throw new FixtureVerificationError('FIXTURE_MANIFEST_INVALID', 'The fixture generation metadata is inconsistent.');
  }
  let source: SourceBitstream;
  try { source = SourceBitstreamExtractor.extract(fixtureId, fixtureBytes, entry.fps); }
  catch { throw new FixtureVerificationError('FIXTURE_BITSTREAM_INVALID', 'The fixture MP4 did not yield a valid bounded source bitstream.'); }
  if (source.codec !== entry.sourceBitstream.codec || source.codec !== (entry.codec === 'H264' ? 'h264' : 'hevc') ||
    source.width !== entry.sourceBitstream.width || source.height !== entry.sourceBitstream.height ||
    Math.abs(source.fps - entry.sourceBitstream.fps) > 0.1 || source.sourceAuCount !== entry.sourceBitstream.sourceAuCount ||
    source.sourceSequenceDigest !== entry.sourceBitstream.sourceSequenceDigest) {
    throw new FixtureVerificationError('FIXTURE_BITSTREAM_MISMATCH', 'The extracted source bitstream does not match the canonical manifest.',
      { ...sharedDetails, fixtureFilename: entry.filename, fixtureManifestGitBlobId: blobId,
        sourceSequenceDigest: source.sourceSequenceDigest, sourceAuCount: source.sourceAuCount });
  }
  const provenance: FixtureProvenance = Object.freeze({ runId, fixtureFilename: entry.filename,
    fixtureFileSha256: entry.sha256, fixtureManifestSha256: manifestSha256, fixtureManifestGitBlobId: blobId,
    manifestCommit: buildIdentity.gitCommit!, generatorVersion: entry.generatorVersion,
    generationRecipeDigest: entry.generationRecipeDigest, ffmpegVersion: entry.ffmpegVersion });
  const evidence = Object.assign(source, { provenance, verification: 'CANONICAL_MANIFEST_AND_FIXTURE_HASHES' as const });
  verifiedObjects.add(evidence);
  return evidence;
}
