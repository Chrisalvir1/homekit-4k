import assert from 'node:assert/strict';
import test from 'node:test';
import { AdminController } from '../src/admin/AdminController.ts';
import type { VideoMediaLabSample } from '../src/camera-ui/CameraUiAdapter.ts';
import type { SourceBitstream } from '../src/media/SourceBitstreamExtractor.ts';
import { makeVerifiedFixture } from './verified-fixture.ts';

const labCamera = { id: 'lab-camera', name: 'HOMEKIT 4K LAB CAMERA', connected: true, manufacturer: '', model: '',
  sources: [], services: [], capabilities: {} };
const makeController = (capture: () => Promise<unknown>, errors: unknown[] = []) => {
  const host = { snapshot: () => [labCamera], videoSources: () => [{ sourceId: 'lab-source' }] };
  const video = { inspectCamera: async () => [], snapshot: () => [], evidence: { snapshot: () => ({}) } };
  const diagnostics = { logger: { log: () => undefined }, snapshot: () => [], error: (error: unknown) => { errors.push(error); } };
  const controller = new AdminController(host as never, { snapshot: () => [] } as never, diagnostics as never,
    { snapshot: async () => ({}) } as never,
    { snapshot: () => ({ packageVersion: '0.3.0', buildVersion: '0.3.0', gitCommit: 'test', releaseChannel: 'stable' }) } as never,
    {} as never, undefined, video as never);
  controller.captureVideoMediaSample = async () => await capture() as never;
  return controller;
};

test('bounded media capture is queued before the Camera.UI Admin RPC deadline and status reaches diagnostics', async () => {
  const controller = makeController(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
    return { status: 'COMPLETE', sessionId: 'HK4K-MEDIA-test', classification: 'REMUX_REPACKETIZATION' };
  });
  const jobId = controller.startVideoMediaSample('lab-camera', 'lab-source', 'RTP', '/private/.lab-artifacts/fixtures/h264-720p.mp4');
  assert.match(jobId, /^[0-9a-f-]{36}$/u);
  const running = await controller.snapshot();
  assert.equal(running.videoDiagnostics.mediaLabJobs[0]?.state, 'RUNNING');
  assert.equal(running.videoDiagnostics.mediaLabJobs[0]?.cameraId, 'lab-camera');
  assert.equal(JSON.stringify(running.videoDiagnostics.mediaLabJobs).includes('/private/'), false);
  assert.throws(() => controller.startVideoMediaSample('lab-camera', 'lab-source', 'RTP'), /already running/u);
  await new Promise(resolve => setTimeout(resolve, 30));
  const completed = await controller.snapshot();
  assert.deepEqual(completed.videoDiagnostics.mediaLabJobs[0], {
    jobId, attemptId: completed.videoDiagnostics.mediaLabJobs[0]?.attemptId, runId: completed.videoDiagnostics.mediaLabJobs[0]?.runId,
    cameraId: 'lab-camera', sourceId: 'lab-source', format: 'RTP', state: 'COMPLETE',
    startedAt: completed.videoDiagnostics.mediaLabJobs[0]?.startedAt,
    completedAt: completed.videoDiagnostics.mediaLabJobs[0]?.completedAt,
    sessionId: 'HK4K-MEDIA-test', classification: 'REMUX_REPACKETIZATION',
  });
});

test('background media capture failures are retained in redacted diagnostics', async () => {
  const errors: unknown[] = [];
  const controller = makeController(async () => { throw new Error('controlled failure'); }, errors);
  controller.startVideoMediaSample('lab-camera', 'lab-source', 'FMP4');
  await new Promise(resolve => setTimeout(resolve, 0));
  const snapshot = await controller.snapshot();
  assert.equal(snapshot.videoDiagnostics.mediaLabJobs[0]?.state, 'FAILED');
  assert.equal(snapshot.videoDiagnostics.mediaLabJobs[0]?.error, 'controlled failure');
  assert.equal(errors.length, 1);
});

test('Admin preserves measured FMP4 output dimensions and frame rate', async () => {
  const camera = { ...labCamera };
  const host = { snapshot: () => [camera], videoSources: () => [{ sourceId: 'lab-source', declaredCodec: 'HEVC' }],
    captureVideoMediaSample: async () => ({ sessionId: 'HK4K-MEDIA-fmp4', cameraId: camera.id, sourceId: 'lab-source',
      format: 'FMP4', codec: 'hevc', startedAt: new Date(0).toISOString(), durationMs: 5_000, videoOnly: true,
      status: 'COMPLETE', pipelineTrace: 'NOT_EXPOSED_BY_CAMERA_UI', classification: 'UNKNOWN_NOT_VERIFIED',
      provenanceState: 'NOT_APPLICABLE', videoInfo: { codec: 'hevc', codecString: 'hvc1.1.6.L120.B0', width: 3840, height: 2160, fps: 0 },
      fmp4Track: { trackId: 1, codec: 'hevc', sampleEntry: 'hvc1', width: 3840, height: 2160, timescale: 90000, configurationDigest: 'a'.repeat(64) },
      measuredFps: 24 }) };
  const video = { inspectCamera: async () => [{ sourceId: 'lab-source', codec: { value: 'HEVC' }, probeStatus: 'AVAILABLE' }],
    snapshot: () => [], evidence: { snapshot: () => ({}) } };
  const diagnostics = { logger: { log: () => undefined }, snapshot: () => [], error: () => undefined };
  const controller = new AdminController(host as never, { snapshot: () => [] } as never, diagnostics as never,
    { snapshot: async () => ({}) } as never,
    { snapshot: () => ({ packageVersion: '0.3.0', buildVersion: '0.3.0', gitCommit: 'test', releaseChannel: 'stable' }) } as never,
    {} as never, undefined, video as never);
  await controller.captureVideoMediaSample('lab-camera', 'lab-source', 'FMP4');
  const snapshot = await controller.snapshot();
  assert.deepEqual(snapshot.videoDiagnostics.mediaLabSamples[0]?.videoInfo,
    { codec: 'hevc', codecString: 'hvc1.1.6.L120.B0', width: 3840, height: 2160, fps: 0 });
  assert.equal(snapshot.videoDiagnostics.mediaLabSamples[0]?.fmp4Track?.width, 3840);
  assert.equal(snapshot.videoDiagnostics.mediaLabSamples[0]?.measuredFps, 24);
});

function directController(declaredCodec?: string, probeResult?: unknown) {
  const camera = { ...labCamera };
  const calls: { probes: number; capture?: { codec: string; fixture?: ReturnType<typeof makeVerifiedFixture>['evidence'] } } = { probes: 0 };
  const sample = { sessionId: 'HK4K-MEDIA-direct', cameraId: camera.id, sourceId: 'lab-source', format: 'RTP', codec: 'h264',
    startedAt: new Date(0).toISOString(), durationMs: 5_000, videoOnly: true, pipelineTrace: 'NOT_EXPOSED_BY_CAMERA_UI',
    classification: 'UNKNOWN_NOT_VERIFIED', status: 'COMPLETE' } as unknown as VideoMediaLabSample;
  const host = { snapshot: () => [camera], videoSources: () => [{ sourceId: 'lab-source', declaredCodec }],
    captureVideoMediaSample: async (_cameraId: string, _sourceId: string, _format: string, codec: string,
      _durationMs: number, fixture?: ReturnType<typeof makeVerifiedFixture>['evidence']) => {
      calls.capture = { codec, fixture }; return structuredClone(sample);
    } };
  const video = { inspectCamera: async () => { calls.probes++; return probeResult ? [probeResult] : []; }, snapshot: () => [],
    evidence: { snapshot: () => ({}), add: () => undefined } };
  const diagnostics = { logger: { log: () => undefined }, snapshot: () => [], error: () => undefined };
  const controller = new AdminController(host as never, { snapshot: () => [] } as never, diagnostics as never,
    { snapshot: async () => ({}) } as never,
    { snapshot: () => ({ packageVersion: '0.3.0', buildVersion: '0.3.0', gitCommit: 'test', releaseChannel: 'stable' }) } as never,
    {} as never, undefined, video as never);
  const fixture = makeVerifiedFixture('h264', 50).evidence;
  (controller as unknown as { readLocalFixture: (path: string) => Promise<SourceBitstream> }).readLocalFixture = async () => fixture;
  return { controller, calls, fixture };
}

test('fixture comparison selects parser from a verified fixture and does not invoke the remote Camera.UI probe', async () => {
  const { controller, calls, fixture } = directController('H264');
  const sample = await controller.captureVideoMediaSample('lab-camera', 'lab-source', 'RTP', '/local/.lab-artifacts/h264-720p.mp4');
  assert.equal(calls.probes, 0);
  assert.deepEqual(calls.capture, { codec: 'h264', fixture });
  assert.equal(sample.parserCodecBasis, 'HOST_DECLARATION');
});

test('fixture codec disagreement with the Camera.UI declaration is rejected before capture', async () => {
  const { controller, calls } = directController('HEVC');
  await assert.rejects(controller.captureVideoMediaSample('lab-camera', 'lab-source', 'RTP', '/local/.lab-artifacts/h264-720p.mp4'), /no coincide/u);
  assert.equal(calls.probes, 0); assert.equal(calls.capture, undefined);
});

test('fixture selects parser when no host codec declaration is exposed', async () => {
  const { controller, calls } = directController();
  const sample = await controller.captureVideoMediaSample('lab-camera', 'lab-source', 'RTP', '/local/.lab-artifacts/h264-720p.mp4');
  assert.equal(calls.probes, 0); assert.equal(calls.capture?.codec, 'h264');
  assert.equal(sample.parserCodecBasis, 'FIXTURE');
});

test('capture without a local fixture still requires and uses a fresh host probe', async () => {
  const probe = { sourceId: 'lab-source', codec: { value: 'HEVC' }, probeStatus: 'AVAILABLE' };
  const { controller, calls } = directController(undefined, probe);
  const sample = await controller.captureVideoMediaSample('lab-camera', 'lab-source', 'RTP');
  assert.equal(calls.probes, 1); assert.equal(calls.capture?.codec, 'hevc');
  assert.equal(sample.parserCodecBasis, 'PROBE');
});


test('manual publication jobs deduplicate repeated clicks and capture background failures', async () => {
  const errors: unknown[] = [];
  const controller = makeController(async () => undefined, errors);
  let calls = 0; let rejectJob!: (error: Error) => void;
  Object.assign(controller, { accessories: { enable: async () => {
    calls++;
    await new Promise<void>((_resolve, reject) => { rejectJob = reject; });
  } } });
  controller.queueHomeKitPublication('lab-camera', 'lab-source');
  controller.queueHomeKitPublication('lab-camera', 'lab-source');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  rejectJob(new Error('source unavailable'));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(errors.length, 1);
  controller.queueHomeKitPublication('lab-camera', 'lab-source');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
  rejectJob(new Error('still unavailable'));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(errors.length, 2);
});
