import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { VideoMediaLabSample } from '../src/camera-ui/CameraUiAdapter.ts';
import type { VideoSourceInspection } from '../src/types/media.ts';
import { applyFmp4TierMeasurement } from '../src/hksv3/Fmp4TierMeasurement.ts';

const source: VideoSourceInspection = { sourceId: 'high', role: 'HIGH', roles: ['DEFAULT', 'HIGH'],
  codec: { value: 'HEVC', provenance: 'PROBED' }, inspectedAt: '2026-10-16T00:00:00.000Z',
  probeStatus: 'AVAILABLE', warnings: [] };
const sample: VideoMediaLabSample = { sessionId: 'session', cameraId: 'camera', sourceId: 'high', format: 'FMP4', codec: 'hevc',
  startedAt: '2026-10-16T00:00:00.000Z', durationMs: 3000, videoOnly: true, provenanceState: 'NOT_APPLICABLE',
  status: 'COMPLETE', pipelineTrace: 'NOT_EXPOSED_BY_CAMERA_UI', classification: 'UNKNOWN_NOT_VERIFIED',
  fmp4SampleCount: 72, measuredFps: 23.99,
  fmp4Track: { trackId: 1, codec: 'hevc', sampleEntry: 'hvc1', width: 3840, height: 2160,
    timescale: 90_000, configurationDigest: 'a'.repeat(64) } };

test('HKSV3 tier metadata comes from observed FMP4 sample entry and measured sample timing', () => {
  const result = applyFmp4TierMeasurement(source, sample, '2026-10-16T00:00:03.000Z');
  assert.deepEqual([result.width?.value, result.height?.value, result.fps?.value], [3840, 2160, 23.99]);
  assert.deepEqual([result.width?.provenance, result.height?.provenance, result.fps?.provenance], ['OBSERVED', 'OBSERVED', 'OBSERVED']);
  assert.equal(result.width?.observedAt, '2026-10-16T00:00:03.000Z');
});

test('HKSV3 tier measurement refuses declared codecs, bad FMP4, wrong sample entry, and missing timing', () => {
  const declared = { ...source, codec: { value: 'HEVC' as const, provenance: 'DECLARED' as const } };
  assert.equal(applyFmp4TierMeasurement(declared, sample).width, undefined);
  assert.equal(applyFmp4TierMeasurement(source, { ...sample, status: 'FAILED' }).width, undefined);
  assert.equal(applyFmp4TierMeasurement(source, { ...sample, fmp4Track: { ...sample.fmp4Track!, sampleEntry: 'avc1' } }).width, undefined);
  assert.equal(applyFmp4TierMeasurement(source, { ...sample, measuredFps: 0 }).fps, undefined);
  assert.equal(applyFmp4TierMeasurement(source, { ...sample, cleanupError: 'cleanup failed' }).width, undefined);
});
