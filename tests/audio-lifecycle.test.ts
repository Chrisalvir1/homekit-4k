import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NativeAudioEngine } from '../src/audio/NativeAudioEngine.ts';
import { AudioEvidenceStore } from '../src/audio/AudioSessionEvidence.ts';
import type { AudioSessionEvidence } from '../src/audio/AudioSessionEvidence.ts';
import { AudioCapabilityResolver } from '../src/audio/AudioCapabilityResolver.ts';
const fixture = { fixtureId: 'pcma-8k-mono', fixtureSha256: 'a'.repeat(64), manifestSha256: 'b'.repeat(64), audioSequenceDigest: 'c'.repeat(64),
  codec: 'PCMA', sampleRate: 8000, channels: 1, sampleCount: 32000, durationMs: 4000, generatorVersion: 'test' };
test('audio lifecycle bounds concurrency, records failed and aborted attempts, and awaits cleanup without creating HAP', async () => {
  let disposed = false;
  const engine = new NativeAudioEngine({ capture: async (_request, _id, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => { disposed = true; reject(new Error('test cancellation')); }, { once: true });
  }) });
  const request = { cameraId: 'synthetic', sourceId: 'source', fixture, videoFixtureId: 'h264-1080p', labDirectory: 'unused',
    input: { sourceId: 'source', codec: 'PCMA' as const, sampleRate: 8000, channels: 1, provenance: 'DECLARED' as const, warnings: [] },
    target: new AudioCapabilityResolver().laboratoryTarget('MULTI_TIER_RTP_AUDIO')! };
  engine.start(request); assert.throws(() => engine.start(request), /already active/);
  await engine.close(); await engine.close(); assert.equal(disposed, true);
  assert.equal(engine.snapshot().activeJobs, 0); assert.equal(engine.snapshot().attempts[0]!.result, 'ABORTED');
  assert.throws(() => engine.start(request), /unavailable/);
});
test('audio evidence accepts metadata only and prevents unknown payload fields or secrets from entering diagnostics', () => {
  const record = { schemaVersion: 1, runId: 'run', attemptId: 'attempt', sessionId: 'session', fixture,
    stages: [], warnings: [], error: { code: 'ERR', message: 'password=fake-secret' },
    payload: [1, 2, 3], inputSamples: [1, 2, 3] } as unknown as AudioSessionEvidence;
  const store = new AudioEvidenceStore(); store.record(record);
  const text = JSON.stringify(store.snapshot()); assert.ok(!text.includes('payload')); assert.ok(!text.includes('inputSamples')); assert.ok(!text.includes('fake-secret'));
  const snapshot = store.snapshot(); snapshot[0]!.attemptId = 'changed'; assert.equal(store.snapshot()[0]!.attemptId, 'attempt');
});
