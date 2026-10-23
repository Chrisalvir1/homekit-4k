import test from 'node:test';
import assert from 'node:assert/strict';
import type { CameraDeviceSource, Fmp4SessionOptions } from '@camera.ui/sdk';
import type { CameraRecordingConfiguration } from '@homebridge/hap-nodejs';
import { H264NativeRecordingSession } from '../src/h264/H264NativeRecordingSession.ts';

const config = { videoCodec: { resolution: [1920, 1080, 30], parameters: { bitRate: 2000 } },
  audioCodec: { bitrate: 64 } } as CameraRecordingConfiguration;

test('incompatible native init closes the native session before starting normalized fallback', async () => {
  const order: string[] = []; let urlOptions: unknown; let nativeOptions: Fmp4SessionOptions | undefined;
  const source = { createFmp4Session(options: unknown) {
    urlOptions = options;
    return { initSegment: Promise.resolve(Buffer.from('invalid init')),
      async startStream(options: Fmp4SessionOptions) { nativeOptions = options; },
      async stop() { order.push('native-stop'); } };
  } } as unknown as CameraDeviceSource;
  const fallback = { initSegment: Promise.resolve(Buffer.from('normalized-init')),
    async startStream() { order.push('fallback-start'); }, async *streamBoxes() { yield Buffer.from('fragment'); },
    async stop() { order.push('fallback-stop'); } };
  const recorder = new H264NativeRecordingSession(source, true, config, undefined, () => fallback, () => undefined);
  await recorder.startStream({ boxMode: true, fragDuration: 4_000_000 });
  assert.deepEqual(urlOptions, { video: true, audio: true, backchannel: false, gop: false });
  assert.deepEqual(order, ['native-stop', 'fallback-start']);
  assert.deepEqual(nativeOptions?.supportedAudioCodecs, ['aac']);
  assert.equal(nativeOptions?.video, undefined, '1080p passthrough must not request video resizing');
  assert.equal((await recorder.initSegment).toString(), 'normalized-init');
  await recorder.stop();
});

test('a stalled H264 collector fails and stops its producer so the HDS lifecycle can restart it', async () => {
  let stopped = 0;
  const source = { createFmp4Session: () => ({ initSegment: Promise.resolve(Buffer.from('invalid')),
    async startStream() {}, async stop() {} }) } as unknown as CameraDeviceSource;
  const fallback = { initSegment: Promise.resolve(Buffer.from('normalized-init')), async startStream() {},
    async *streamBoxes(signal?: AbortSignal) {
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
      if (!signal?.aborted) yield Buffer.from('unused');
    }, async stop() { stopped++; } };
  const recorder = new H264NativeRecordingSession(source, true, config, undefined, () => fallback, () => undefined, 10);
  await recorder.startStream({});
  await assert.rejects(recorder.streamBoxes().next(), /delivered no media/);
  assert.equal(stopped, 1);
  await recorder.stop();
});

import { applyH264DetectionMotion } from '../src/h264/H264DetectionMotion.ts';
test('H264 preserves all visual event types from the working 0.6.25 motion bridge', () => {
  const active = new Set<string>();
  assert.equal(applyH264DetectionMotion(active, 'update', { id: 'person-1', types: ['object'], labels: ['person'] }), true);
  assert.equal(active.has('person-1'), true);
  assert.equal(applyH264DetectionMotion(active, 'segment-start', { id: 'vehicle-1', segments: [{ detections: [{ label: 'car' }] }] }), true);
  assert.equal(active.has('vehicle-1'), true);
  assert.equal(applyH264DetectionMotion(active, 'start', { id: 'dog-1', types: ['dog'] }), true);
  assert.equal(active.has('dog-1'), true);
  applyH264DetectionMotion(active, 'end', { id: 'person-1', state: 'ended' });
  assert.equal(active.has('person-1'), false);
  assert.equal(applyH264DetectionMotion(active, 'start', { id: 'motion-1', types: ['motion'] }), true);
  assert.equal(active.size, 3);
  applyH264DetectionMotion(active, 'update', { id: 'other-id', types: ['motion'] });
  assert.equal(active.has('other-id'), true);
  applyH264DetectionMotion(active, 'end', {});
  assert.equal(active.size, 0);
  applyH264DetectionMotion(active, 'start', { types: ['motion'] });
  assert.equal(active.size, 1, 'later motion must reassert after a real event end');
});

import { H264HksvRecordingDelegate, h264RecordingSourceOptions } from '../src/h264/H264RecordingSession.ts';
test('H264 FFmpeg recording fallback requests a fresh GOP with parameter sets and keeps negotiated audio', () => {
  assert.deepEqual(h264RecordingSourceOptions(true), { video: true, audio: true, backchannel: false, gop: true });
  assert.deepEqual(h264RecordingSourceOptions(false), { video: true, audio: false, backchannel: false, gop: true });
});

test('H264 retries a failed recording restart and cancels recovery when recording is disabled', async context => {
  let attempts = 0;
  const source = { createFmp4Session() { attempts++; throw new Error('source parameters unavailable'); } } as unknown as CameraDeviceSource;
  const recorder = new H264HksvRecordingDelegate(source, () => undefined);
  const configuration = { ...config, prebufferLength: 4000,
    mediaContainerConfiguration: { type: 0, fragmentLength: 4000 },
    videoCodec: { ...config.videoCodec, type: 0 }, audioCodec: { ...config.audioCodec, type: 0 } } as CameraRecordingConfiguration;
  context.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    recorder.updateRecordingConfiguration(configuration);
    recorder.updateRecordingActive(true);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(attempts, 1);
    context.mock.timers.tick(3000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(attempts, 2, 'failed startup must schedule another attempt');
    recorder.updateRecordingActive(false);
    context.mock.timers.tick(60_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(attempts, 2, 'disabled recording must not reconnect');
  } finally { await recorder.close(); }
});
