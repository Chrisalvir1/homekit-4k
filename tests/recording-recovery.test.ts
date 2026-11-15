import assert from 'node:assert/strict';
import test from 'node:test';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import type { CameraRecordingConfiguration } from '@homebridge/hap-nodejs';
import { CameraUiHdsRecordingDelegate } from '../src/recording/CameraUiHdsRecordingDelegate.ts';
import type { RecordingFmp4Session } from '../src/recording/AudioOnlyFmp4Session.ts';

const configuration = { prebufferLength: 4000, mediaContainerConfiguration: { type: 0, fragmentLength: 4000 },
  videoCodec: { type: 0, resolution: [1920, 1080, 30] }, audioCodec: { type: 0 } } as CameraRecordingConfiguration;
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

for (const codec of ['h264', 'hevc'] as const) {
  test(`${codec}: repeated startup failure recovers without a new HomeKit request, with one producer and a fresh endpoint`, async context => {
    context.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
    let starts = 0; let running = 0; let maxRunning = 0; let resolved = 0;
    const inputs: Array<string | undefined> = [];
    const recorder = new CameraUiHdsRecordingDelegate({} as CameraDeviceSource, () => undefined, 8000, 8, {
      videoCodec: codec,
      resolveInputOverride: async () => `endpoint-${++resolved}`,
      sessionFactory: (_audio, input): RecordingFmp4Session => {
        inputs.push(input); let live = false;
        return { initSegment: Promise.resolve(Buffer.from(`....${codec === 'hevc' ? 'hvc1' : 'avc1'}....mp4a....`)),
          async startStream() { starts++; live = true; running++; maxRunning = Math.max(maxRunning, running); if (starts <= 2) throw new Error('camera is rebooting'); },
          async *streamBoxes(signal) { await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true })); },
          async stop() { if (live) { live = false; running--; } },
        };
      },
    });
    try {
      recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true); await flush();
      assert.equal(starts, 1);
      context.mock.timers.tick(1000); await flush(); assert.equal(starts, 2);
      context.mock.timers.tick(2000); await flush(); assert.equal(starts, 3);
      assert.deepEqual(inputs, ['endpoint-1', 'endpoint-2', 'endpoint-3']); assert.equal(maxRunning, 1);
    } finally { await recorder.close(); }
    assert.equal(running, 0);
    context.mock.timers.tick(120_000); await flush(); assert.equal(starts, 3);
  });

  test(`${codec}: a live producer that stops delivering fragments is stopped and restarted`, async context => {
    context.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
    let starts = 0; let stops = 0;
    const errors: string[] = [];
    const recorder = new CameraUiHdsRecordingDelegate({} as CameraDeviceSource, (_stage, error) => errors.push(error.message), 8000, 8, {
      videoCodec: codec,
      sessionFactory: () => ({ initSegment: Promise.resolve(Buffer.from(`....${codec === 'hevc' ? 'hvc1' : 'avc1'}....mp4a....`)),
        async startStream() { starts++; },
        async *streamBoxes(signal) { await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true })); },
        async stop() { stops++; },
      }),
    });
    try {
      recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true); await flush();
      context.mock.timers.tick(30_000); await flush(); assert.equal(stops, 1);
      assert.match(errors[0]!, /no video fragments/);
      context.mock.timers.tick(1000); await flush(); assert.equal(starts, 2);
      recorder.updateRecordingActive(false); await flush();
      context.mock.timers.tick(120_000); await flush(); assert.equal(starts, 2);
    } finally { await recorder.close(); }
  });
}

test('disabling recording cancels pending retries after a startup failure', async context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let starts = 0;
  const recorder = new CameraUiHdsRecordingDelegate({} as CameraDeviceSource, () => undefined, 8000, 8, {
    sessionFactory: () => ({ initSegment: Promise.resolve(Buffer.from('....avc1....mp4a....')),
      async startStream() { starts++; throw new Error('offline'); }, async *streamBoxes() {}, async stop() {} }),
  });
  recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true); await flush();
  recorder.updateRecordingActive(false); await flush();
  context.mock.timers.tick(120_000); await flush(); assert.equal(starts, 1);
  await recorder.close();
});

test('closing during initialization cancels immediately without waiting for the init timeout', async () => {
  let stopped = 0;
  const recorder = new CameraUiHdsRecordingDelegate({} as CameraDeviceSource, () => undefined, 8000, 8, {
    sessionFactory: () => ({ initSegment: new Promise<Buffer>(() => undefined), async startStream() {},
      async *streamBoxes() {}, async stop() { stopped++; } }),
  });
  recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true); await flush();
  await recorder.close(); assert.equal(stopped, 1);
});

test('closing an old HomeKit request cannot release the slot of a new request reusing its stream ID', async () => {
  let starts = 0;
  const recorder = new CameraUiHdsRecordingDelegate({} as CameraDeviceSource, () => undefined, 8000, 8, {
    sessionFactory: () => ({ initSegment: Promise.resolve(Buffer.from('....avc1....mp4a....')), async startStream() { starts++; },
      async *streamBoxes(signal) { await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true })); },
      async stop() {} }),
  });
  recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true); await flush();
  const old = recorder.handleRecordingStreamRequest(1);
  const current = recorder.handleRecordingStreamRequest(1);
  try {
    await old.next(); recorder.closeRecordingStream(1);
    await current.next(); await old.return(undefined);
    await assert.rejects(recorder.handleRecordingStreamRequest(2).next(), /already active/);
    assert.equal(starts, 1);
  } finally { await current.return(undefined); await recorder.close(); }
});

test('a HomeKit request can close during camera initialization without waiting for the camera', async () => {
  let stopped = 0;
  const recorder = new CameraUiHdsRecordingDelegate({} as CameraDeviceSource, () => undefined, 8000, 8, {
    sessionFactory: () => ({ initSegment: new Promise<Buffer>(() => undefined), async startStream() {},
      async *streamBoxes() {}, async stop() { stopped++; } }),
  });
  recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true);
  const request = recorder.handleRecordingStreamRequest(1); const pending = request.next(); await flush();
  recorder.closeRecordingStream(1);
  assert.equal((await pending).done, true);
  await recorder.close(); assert.equal(stopped, 1);
});

test('a slow HomeKit consumer does not restart a healthy recording producer', async () => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  let starts = 0; let stops = 0;
  const recorder = new CameraUiHdsRecordingDelegate({} as CameraDeviceSource, () => undefined, 8000, 1, {
    sessionFactory: () => ({ initSegment: Promise.resolve(Buffer.from('....avc1....mp4a....')), async startStream() { starts++; },
      async *streamBoxes(signal) {
        await gate; yield Buffer.from('fragment-1'); yield Buffer.from('fragment-2');
        await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
      }, async stop() { stops++; } }),
  });
  recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true); await flush();
  const request = recorder.handleRecordingStreamRequest(1);
  try {
    await request.next(); release(); await flush();
    await assert.rejects(request.next(), /bounded queue/); await flush();
    assert.equal(starts, 1); assert.equal(stops, 0);
  } finally { await recorder.close(); }
});

test('recovery uses the replacement Camera.UI source object rather than the pre-outage source', async context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let oldStarts = 0; let newStarts = 0;
  const makeSource = (start: () => void) => ({ createFmp4Session: () => ({
    initSegment: Promise.resolve(Buffer.from('....avc1....mp4a....')), async startStream() { start(); },
    async *streamBoxes(signal?: AbortSignal) { await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true })); },
    async stop() {},
  }) }) as unknown as CameraDeviceSource;
  const old = makeSource(() => { oldStarts++; throw new Error('stale source after reboot'); });
  const replacement = makeSource(() => { newStarts++; }); let current = old;
  const recorder = new CameraUiHdsRecordingDelegate(old, () => undefined, 8000, 8, { resolveSources: () => ({ source: current }) });
  try {
    recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true); await flush();
    current = replacement; context.mock.timers.tick(1000); await flush();
    assert.equal(oldStarts, 1); assert.equal(newStarts, 1);
  } finally { await recorder.close(); }
});
