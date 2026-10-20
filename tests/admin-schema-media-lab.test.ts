import assert from 'node:assert/strict';
import test from 'node:test';
import { adminSchema } from '../src/camera-ui/adminSchema.ts';

test('Camera.UI exposes the local fixture selector, queues the capture, and clears its persisted path', async () => {
  const cleared: Array<[string, unknown]> = [];
  let capturedPath = '';
  const storage = { values: { adminLanguage: 'ES' }, setValue: async (key: string, value: unknown) => { cleared.push([key, value]); } };
  const admin = { startVideoMediaSample: (_cameraId: string, _sourceId: string, _format: string, fixturePath?: string) => {
    capturedPath = fixturePath ?? '';
    return 'job-123';
  } };
  const schemas = adminSchema(admin as never, { error: () => undefined } as never, {} as never, storage as never);
  const fixtureSchema = schemas.find(schema => schema.key === 'videoFixturePath');
  assert.equal(fixtureSchema && 'store' in fixtureSchema && fixtureSchema.store, true);

  const captureSchema = schemas.find(schema => schema.key === 'captureVideoMediaSample');
  assert.ok(captureSchema && captureSchema.type === 'submit');
  const result = await captureSchema.onClick({ videoCameraId: 'lab-camera', videoSourceId: 'lab-source', videoMediaFormat: 'RTP',
    videoFixturePath: '/local/.lab-artifacts/fixtures/h264-720p.mp4' });
  assert.match(JSON.stringify(result), /job-123/);
  assert.equal(capturedPath, '/local/.lab-artifacts/fixtures/h264-720p.mp4');
  assert.deepEqual(cleared, [['videoFixturePath', '']]);
});

test('local fixture selector is cleared when a Camera.UI capture fails', async () => {
  const cleared: Array<[string, unknown]> = [];
  const storage = { values: { adminLanguage: 'ES' }, setValue: async (key: string, value: unknown) => { cleared.push([key, value]); } };
  const admin = { startVideoMediaSample: () => { throw new Error('controlled local capture failure'); } };
  const schemas = adminSchema(admin as never, { error: () => undefined } as never, {} as never, storage as never);
  const captureSchema = schemas.find(schema => schema.key === 'captureVideoMediaSample');
  assert.ok(captureSchema && captureSchema.type === 'submit');
  await assert.rejects(captureSchema.onClick({ videoCameraId: 'lab-camera', videoSourceId: 'lab-source', videoMediaFormat: 'FMP4',
    videoFixturePath: '/local/.lab-artifacts/fixtures/hevc-1080p.mp4' }), /Plugin configuration action failed/);
  assert.deepEqual(cleared, [['videoFixturePath', '']]);
});

test('Camera.UI video Admin puts the selected-language summary and bounded comparison evidence first', async () => {
  const sample = { sessionId: 'HK4K-MEDIA-admin', cameraId: 'lab-camera', sourceId: 'lab-source', format: 'FMP4', codec: 'hevc',
    fixtureId: 'hevc-1080p', sourceAuCount: 150, outputAuCount: 150, matchedAuCount: 120, mismatchedAuCount: 0, mismatchCount: 0,
    unmatchedAuCount: 30, consecutiveMatchCount: 120, matchDurationMs: 4_000, incompleteAuCount: 0, lostPacketCount: 0,
    matchRatio: 0.8, processingTraceState: 'NOT_EXPOSED', classification: 'REMUX_REPACKETIZATION',
    reason: 'bounded bitstream match', displaySummary: { ES: 'Fuente verificada; 120 AU coinciden.', EN: 'Source verified; 120 AUs match.' } };
  const admin = { snapshot: async () => ({ videoDiagnostics: {
    latestCaptureSummary: sample.displaySummary,
    mediaLabJobs: [{ jobId: 'job-1', state: 'COMPLETE', sessionId: sample.sessionId }],
    mediaLabSamples: [sample], sources: [], plans: [], evidence: {},
  } }) };
  const storage = { values: { adminLanguage: 'ES' }, setValue: async () => undefined };
  const schemas = adminSchema(admin as never, { error: () => undefined } as never, {} as never, storage as never);
  const dashboard = schemas.find(schema => schema.key === 'admin.videoDiagnostics');
  assert.ok(dashboard && dashboard.type === 'string');
  assert.equal(typeof dashboard.onGet, 'function');
  const json = await dashboard.onGet?.();
  assert.ok(typeof json === 'string');
  const result = JSON.parse(json as string) as { summary: string; mediaLabJobs: Array<{ state: string }>; mediaLabSamples: Array<Record<string, unknown>> };
  assert.equal(result.summary, 'Fuente verificada; 120 AU coinciden.');
  assert.equal(result.mediaLabJobs[0]?.state, 'COMPLETE');
  assert.equal(result.mediaLabSamples[0]?.fixtureId, 'hevc-1080p');
  assert.equal(result.mediaLabSamples[0]?.processingTraceState, 'NOT_EXPOSED');
  assert.equal(result.mediaLabSamples[0]?.classification, 'REMUX_REPACKETIZATION');
  assert.equal(result.mediaLabSamples[0]?.mismatchCount, 0);
  assert.equal(result.mediaLabSamples[0]?.reason, 'bounded bitstream match');
  assert.equal(json.includes('payload'), false);
  assert.equal(json.includes('rtsp://'), false);
});

test('global HomeKit export form delegates mode selection to codec detection instead of defaulting to H.264', async () => {
  let enabledWith: unknown[] = [];
  const admin = { enableHomeKitCamera: async (...args: unknown[]) => { enabledWith = args; } };
  const storage = { values: { adminLanguage: 'ES' }, setValue: async () => undefined };
  const schemas = adminSchema(admin as never, { error: () => undefined } as never, {} as never, storage as never);
  assert.equal(schemas.some(schema => schema.key === 'homeKitVideoMode'), false);
  const submit = schemas.find(schema => schema.key === 'enableHomeKitCamera');
  assert.ok(submit && submit.type === 'submit');
  await submit.onClick({ homeKitCameraId: 'camera', homeKitSourceId: 'native' });
  assert.deepEqual(enabledWith, ['camera', 'native']);
});
