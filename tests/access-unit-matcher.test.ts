import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { AccessUnitMatcher } from '../src/media/AccessUnitMatcher.ts';

const digest = (text: string): string => createHash('sha256').update(text).digest('hex');
const units = (start: number, count: number): string[] => Array.from({ length: count }, (_, index) => digest(`au-${start + index}`));
const base = (sourceDigests: string[], outputDigests: string[], overrides: Partial<Parameters<AccessUnitMatcher['compare']>[0]> = {}) => ({
  fixtureId: 'h264-720p', sessionId: 'HK4K-MEDIA-test', codec: 'h264' as const, sourceDigests, outputDigests,
  sourceKeyframeIndices: [0, 30, 60], outputKeyframeIndices: [0, 22, 52], fps: 30,
  incompleteAuCount: 0, lostPacketCount: 0, ...overrides,
});

test('matcher verifies exact and offset source subsequences with a keyframe and a one-second run', () => {
  const source = units(0, 90); const matcher = new AccessUnitMatcher();
  assert.equal(matcher.compare(base(source, source)).status, 'VERIFIED');
  const output = source.slice(8, 68);
  const result = matcher.compare(base(source, output, { outputKeyframeIndices: [22, 52] }));
  assert.equal(result.status, 'VERIFIED'); assert.equal(result.firstMatchedSourceIndex, 8); assert.equal(result.firstMatchedOutputIndex, 0);
  assert.equal(result.consecutiveMatchCount, 60); assert.equal(result.matchDurationMs, 2000);
  assert.equal(result.mismatchedAuCount, 0); assert.equal(result.unmatchedAuCount, 0);
});

test('matcher rejects short overlaps, one repeated AU, dropped/reordered units, loss, and unaligned keyframes', () => {
  const source = units(0, 90); const matcher = new AccessUnitMatcher();
  assert.equal(matcher.compare(base(source, source.slice(10, 20))).status, 'OBSERVED');
  const repeated = digest('one repeated frame');
  assert.equal(matcher.compare(base(Array(50).fill(repeated), Array(50).fill(repeated))).status, 'OBSERVED');
  const singleAccidentalMatch = matcher.compare(base(source.slice(0, 40), [source[12]!, ...units(500, 39)]));
  assert.equal(singleAccidentalMatch.status, 'OBSERVED'); assert.equal(singleAccidentalMatch.consecutiveMatchCount, 1);
  assert.equal(singleAccidentalMatch.mismatchedAuCount, 39);
  const missing = source.slice(0, 40).filter((_, index) => index !== 12);
  assert.equal(matcher.compare(base(source, missing)).status, 'OBSERVED');
  const reordered = source.slice(0, 40); [reordered[15], reordered[16]] = [reordered[16]!, reordered[15]!];
  assert.equal(matcher.compare(base(source, reordered)).status, 'OBSERVED');
  assert.equal(matcher.compare(base(source, source.slice(0, 40), { incompleteAuCount: 1 })).status, 'OBSERVED');
  assert.equal(matcher.compare(base(source, source.slice(0, 40), { lostPacketCount: 1 })).status, 'OBSERVED');
  assert.equal(matcher.compare(base(source, source.slice(0, 40), { outputKeyframeIndices: [] })).status, 'OBSERVED');
  const mismatch = matcher.compare(base(source, units(500, 50)));
  assert.equal(mismatch.status, 'MISMATCHED'); assert.equal(mismatch.mismatchedAuCount, 50);
});
