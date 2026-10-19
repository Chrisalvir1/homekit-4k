import assert from 'node:assert/strict';
import test from 'node:test';
import { Hksv3VideoTierResolver, hksv3TierRequirements } from '../src/hksv3/VideoTierResolver.ts';
import type { VideoSourceInspection, VideoSourceRole } from '../src/types/media.ts';

function source(role: VideoSourceRole, width: number, height: number, fps: number, codec: 'HEVC' | 'H264' = 'HEVC', provenance: 'PROBED' | 'DECLARED' = 'PROBED'): VideoSourceInspection {
  return { sourceId: role.toLowerCase(), role, codec: { value: codec, provenance }, width: { value: width, provenance },
    height: { value: height, provenance }, fps: { value: fps, provenance }, inspectedAt: '2026-10-16T00:00:00.000Z',
    probeStatus: 'AVAILABLE', warnings: [] };
}

function concurrencyEvidence(sourceIds: readonly string[]) {
  return { result: 'VERIFIED' as const, runId: 'HK4K-TIER-RUN-1', attemptId: 'attempt-1',
    observedAt: '2026-10-16T00:00:00.000Z', sourceIds };
}

test('Apple tier table distinguishes 4K, 2K, and 1080p sensor classes', () => {
  assert.deepEqual(hksv3TierRequirements('4K').map(t => [t.tier, t.profiles[0]?.width, t.profiles[0]?.height, t.profiles[0]?.fps]), [
    ['HIGH', 3840, 2160, 24], ['MEDIUM', 1920, 1080, 30], ['LOW', 640, 360, 15],
  ]);
  assert.equal(hksv3TierRequirements('2K')[0]?.profiles[0]?.width, 2560);
  assert.equal(hksv3TierRequirements('1080P')[1]?.profiles[0]?.width, 1280);
});

test('matching source declarations never count as measured HKSV3 tier support', () => {
  const result = new Hksv3VideoTierResolver().resolve({ sensorClass: '4K',
    sources: [source('HIGH', 3840, 2160, 30, 'HEVC', 'DECLARED')], concurrencyEvidence: concurrencyEvidence(['high', 'medium', 'low']) });
  assert.equal(result.status, 'UNKNOWN');
  assert.equal(result.tiers[0]?.status, 'UNKNOWN');
});

test('measured HEVC sources do not count until simultaneous delivery is explicitly verified', () => {
  const sources = [source('HIGH', 3840, 2160, 30), source('MEDIUM', 1920, 1080, 30), source('LOW', 640, 360, 15)];
  const result = new Hksv3VideoTierResolver().resolve({ sensorClass: '4K', sources });
  assert.equal(result.status, 'UNKNOWN');
  assert.ok(result.tiers.every(tier => tier.status === 'UNKNOWN'));
});

test('three distinct measured HEVC tiers pass only with explicit concurrent evidence', () => {
  const sources = [source('HIGH', 3840, 2160, 30), source('MEDIUM', 1920, 1080, 30), source('LOW', 640, 360, 15)];
  const result = new Hksv3VideoTierResolver().resolve({ sensorClass: '4K', sources,
    concurrencyEvidence: concurrencyEvidence(sources.map(item => item.sourceId)) });
  assert.equal(result.status, 'SUPPORTED');
  assert.deepEqual(result.tiers.map(tier => tier.sourceId), ['high', 'medium', 'low']);
  assert.match(result.reason, /full HKSV3 conformance is not implied/);
});

test('H.264 at the expected resolution is not classified as an HEVC tier', () => {
  const result = new Hksv3VideoTierResolver().resolve({ sensorClass: '2K',
    sources: [source('HIGH', 2560, 1440, 30, 'H264')] });
  assert.equal(result.tiers[0]?.status, 'UNSUPPORTED');
});

test('low-tier resolution and frame-rate pairs are not cross-matched', () => {
  const result = new Hksv3VideoTierResolver().resolve({ sensorClass: '4K', sources: [
    source('LOW', 640, 360, 30), source('HIGH', 3840, 2160, 30), source('MEDIUM', 1920, 1080, 30),
  ], concurrencyEvidence: concurrencyEvidence(['low', 'high', 'medium']) });
  assert.equal(result.tiers[2]?.status, 'UNSUPPORTED');
});

test('one source identity cannot be reused to claim several simultaneous tiers', () => {
  const high = source('HIGH', 3840, 2160, 30);
  const medium = { ...source('MEDIUM', 1920, 1080, 30), sourceId: high.sourceId };
  const low = { ...source('LOW', 640, 360, 15), sourceId: high.sourceId };
  const result = new Hksv3VideoTierResolver().resolve({ sensorClass: '4K', sources: [high, medium, low],
    concurrencyEvidence: concurrencyEvidence([high.sourceId, 'medium', 'low']) });
  assert.equal(result.status, 'UNKNOWN');
  assert.deepEqual(result.tiers.map(tier => tier.status), ['SUPPORTED', 'UNKNOWN', 'UNKNOWN']);
});

test('failed or timed-out probes remain UNKNOWN rather than claiming the tier is unsupported', () => {
  for (const probeStatus of ['FAILED', 'TIMED_OUT', 'UNAVAILABLE'] as const) {
    const result = new Hksv3VideoTierResolver().resolve({ sensorClass: '4K', sources: [
      { ...source('HIGH', 3840, 2160, 30), probeStatus },
    ] });
    assert.equal(result.tiers[0]?.status, 'UNKNOWN', probeStatus);
  }
});

test('unreferenced or malformed concurrency evidence cannot promote tier coverage', () => {
  const sources = [source('HIGH', 3840, 2160, 30), source('MEDIUM', 1920, 1080, 30), source('LOW', 640, 360, 15)];
  const result = new Hksv3VideoTierResolver().resolve({ sensorClass: '4K', sources,
    concurrencyEvidence: { ...concurrencyEvidence(sources.map(item => item.sourceId)), runId: '' } });
  assert.ok(result.tiers.every(tier => tier.status === 'UNKNOWN'));
});

test('nominal frame-rate tolerance accepts fractional 29.97 but rejects 31 fps', () => {
  const resolver = new Hksv3VideoTierResolver();
  const fractional = resolver.resolve({ sensorClass: '4K', sources: [source('HIGH', 3840, 2160, 29.97)] });
  const outOfProfile = resolver.resolve({ sensorClass: '4K', sources: [source('HIGH', 3840, 2160, 31)] });
  assert.equal(fractional.tiers[0]?.status, 'UNKNOWN', 'matching metadata still needs concurrent evidence');
  assert.match(fractional.tiers[0]?.reason ?? '', /matching measured HEVC source exists/);
  assert.equal(outOfProfile.tiers[0]?.status, 'UNSUPPORTED');
});
