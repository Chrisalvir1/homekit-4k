import assert from 'node:assert/strict';
import test from 'node:test';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import type { CameraRecordingConfiguration } from '@homebridge/hap-nodejs';
import { makeFmp4Fragment, makeFmp4Init } from './fmp4-fixture.ts';
import { CameraUiHdsRecordingDelegate } from '../src/recording/CameraUiHdsRecordingDelegate.ts';

const configuration = { prebufferLength: 4_000, eventTriggerTypes: [1], mediaContainerConfiguration: { type: 0, fragmentLength: 4_000 },
  videoCodec: { type: 0, parameters: { profile: 1, level: 2, bitRate: 2000, iFrameInterval: 4000 }, resolution: [1920, 1080, 30] },
  audioCodec: { type: 0, audioChannels: 1, bitrateMode: 0, bitrate: 32, samplerate: 5 } } as unknown as CameraRecordingConfiguration;

function fakeSource() {
  let stopped = 0; let startedOptions: unknown;
  const source = { createFmp4Session: () => ({
    initSegment: Promise.resolve(Buffer.from('....avc1....mp4a....')),
    async startStream(options: unknown) { startedOptions = options; },
    async *streamBoxes(signal?: AbortSignal) {
      yield Buffer.from('moof+mdat-1');
      yield Buffer.from('moof+mdat-2');
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
    },
    async stop() { stopped++; },
  }) };
  return { source: source as unknown as CameraDeviceSource, stopped: () => stopped, options: () => startedOptions };
}

test('HDS recording delegate starts Camera.UI FMP4, sends init then buffered fragments and cleans up', async () => {
  const fake = fakeSource(); const errors: string[] = [];
  const recorder = new CameraUiHdsRecordingDelegate(fake.source, stage => errors.push(stage));
  recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(fake.options(), { boxMode: true, fragDuration: 4_000_000,
    supportedVideoCodecs: ['h264'], supportedAudioCodecs: ['aac'] });
  const abort = new AbortController();
  const stream = recorder.handleRecordingStreamRequest(9, abort.signal);
  const init = await stream.next(); assert.equal(init.value?.data.toString(), '....avc1....mp4a....');
  const fragment = await stream.next(); assert.equal(fragment.value?.data.toString(), 'moof+mdat-1');
  assert.equal((await stream.next()).value?.data.toString(), 'moof+mdat-2');
  abort.abort(); await stream.next();
  await recorder.close(); await recorder.close();
  assert.equal(fake.stopped(), 1); assert.deepEqual(errors, []);
});

test('HDS recording fails closed for non-H264 or non-AAC-LC selections', async () => {
  const video = fakeSource(); const recorder = new CameraUiHdsRecordingDelegate(video.source);
  recorder.updateRecordingConfiguration({ ...configuration, videoCodec: { ...configuration.videoCodec, type: 1 } } as unknown as CameraRecordingConfiguration);
  recorder.updateRecordingActive(true);
  await assert.rejects(async () => recorder.handleRecordingStreamRequest(1).next(), /Unsupported HAP/);
  await recorder.close(); assert.equal(video.stopped(), 0);

  const audio = fakeSource(); const audioRecorder = new CameraUiHdsRecordingDelegate(audio.source);
  audioRecorder.updateRecordingConfiguration({ ...configuration, audioCodec: { ...configuration.audioCodec, type: 1 } } as unknown as CameraRecordingConfiguration);
  audioRecorder.updateRecordingActive(true);
  await assert.rejects(async () => audioRecorder.handleRecordingStreamRequest(2).next(), /AAC-LC/);
  await audioRecorder.close(); assert.equal(audio.stopped(), 0);
});


test('failed recording refreshes the host source before retry and stops retrying on close', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let starts = 0; let probes = 0;
  const fake = fakeSource();
  const source = {
    ...fake.source,
    probeStream: async (_options: unknown, refresh: boolean) => { assert.equal(refresh, true); probes++; },
    createFmp4Session: () => {
      const session = fake.source.createFmp4Session();
      const start = session.startStream.bind(session);
      session.startStream = async (...args: Parameters<typeof start>) => {
        starts++;
        if (starts === 1) throw new Error('DESCRIBE failed: 404');
        return start(...args);
      };
      return session;
    },
  } as unknown as CameraDeviceSource;
  const errors: string[] = [];
  const recorder = new CameraUiHdsRecordingDelegate(source, stage => errors.push(stage));
  try {
    recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(starts, 1);
    const stream = recorder.handleRecordingStreamRequest(1);
    const pending = stream.next();
    context.mock.timers.tick(1_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(probes, 1); assert.equal(starts, 2);
    context.mock.timers.tick(100);
    assert.equal((await pending).value?.data.toString(), '....avc1....mp4a....');
    recorder.closeRecordingStream(1); await stream.return(undefined);
    await recorder.close();
    context.mock.timers.tick(120_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(starts, 2);
    assert.ok(errors.includes('start'));
  } finally { await recorder.close(); context.mock.timers.reset(); }
});


test('recording resolves a replacement Camera.UI source when starting a new session', async () => {
  const original = fakeSource(); const replacement = fakeSource();
  const recorder = new CameraUiHdsRecordingDelegate(original.source, () => undefined, 8_000, 8,
    { sourceProvider: () => replacement.source });
  try {
    recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(original.options(), undefined);
    assert.ok(replacement.options());
  } finally { await recorder.close(); }
});


test('persistent source failure backs off and disabling recording cancels scheduled retries', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let starts = 0;
  const fake = fakeSource();
  const source = { ...fake.source, probeStream: async () => undefined, createFmp4Session: () => {
    const session = fake.source.createFmp4Session();
    session.startStream = async () => { starts++; throw new Error('RTSP404'); };
    return session;
  } } as unknown as CameraDeviceSource;
  const delays: number[] = [];
  const recorder = new CameraUiHdsRecordingDelegate(source, () => undefined, 8_000, 8, {},
    (stage, details) => { if (stage === 'session-retry-scheduled') delays.push(Number(details.delayMs)); });
  try {
    recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true);
    await new Promise<void>(resolve => setImmediate(resolve));
    context.mock.timers.tick(1_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    context.mock.timers.tick(2_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(delays, [1_000, 2_000, 4_000]);
    assert.equal(starts, 3);
    recorder.updateRecordingActive(false);
    await new Promise<void>(resolve => setImmediate(resolve));
    context.mock.timers.tick(120_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(starts, 3);
  } finally { await recorder.close(); context.mock.timers.reset(); }
});


test('a stalled producer is stopped before a refreshed producer can start', async context => {
  context.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  const fake = fakeSource(); const errors: string[] = [];
  const recorder = new CameraUiHdsRecordingDelegate(fake.source, stage => errors.push(stage));
  try {
    recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true);
    await new Promise<void>(resolve => setImmediate(resolve));
    context.mock.timers.tick(45_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.ok(errors.includes('fragment-timeout'));
    assert.equal(fake.stopped(), 1);
    await recorder.close();
    context.mock.timers.tick(120_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(fake.stopped(), 1);
  } finally { await recorder.close(); context.mock.timers.reset(); }
});

test('HDS close cancels a stalled producer and concurrent closes await its stop', { timeout: 2000 }, async () => {
  let announceStart!: () => void;
  const starting = new Promise<void>(resolve => { announceStart = resolve; });
  let stops = 0;
  const source = { createFmp4Session: () => ({
    startStream() {
      announceStart();
      return new Promise<void>(() => undefined);
    },
    initSegment: Promise.resolve(Buffer.from('....avc1....mp4a....')),
    async *streamBoxes() {},
    async stop() { stops++; },
  }) } as unknown as CameraDeviceSource;
  const delegate = new CameraUiHdsRecordingDelegate(source);
  delegate.updateRecordingConfiguration(configuration);
  delegate.updateRecordingActive(true);
  await starting;
  const close = delegate.close();
  assert.equal(delegate.close(), close);
  await close;
  assert.equal(stops, 1);
});

test('resolution mismatch immediately retries with normalized session without source probe', async () => {
  let starts = 0; let probes = 0;
  const fake = fakeSource();
  const source = {
    ...fake.source,
    probeStream: async () => { probes++; },
    createFmp4Session: () => {
      starts++;
      const isFirst = starts === 1;
      return {
        startStream: async () => undefined,
        initSegment: isFirst
          ? Promise.reject(new Error('H.264 HKSV output dimensions 640x360 do not match selected 1280x720'))
          : Promise.resolve(Buffer.from('....avc1....mp4a....')),
        async *streamBoxes(signal?: AbortSignal) {
          yield Buffer.from('moof+mdat-1');
          await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
        },
        async stop() {},
      };
    },
  } as unknown as CameraDeviceSource;
  const delegate = new CameraUiHdsRecordingDelegate(source);
  try {
    delegate.updateRecordingConfiguration(configuration);
    delegate.updateRecordingActive(true);
    await new Promise(resolve => setTimeout(resolve, 10));
    const abort = new AbortController();
    const stream = delegate.handleRecordingStreamRequest(1, abort.signal);
    const firstPacket = await stream.next();
    assert.equal(starts, 2, 'Must have immediately retried without delay');
    assert.equal(probes, 0, 'Must not probe host source on pure resolution mismatch');
    assert.equal(firstPacket.value?.data.toString(), '....avc1....mp4a....');
    abort.abort();
    delegate.closeRecordingStream(1);
    await stream.return(undefined);
  } finally {
    await delegate.close();
  }
});

test('HEVC falls back from a dead direct input and delivers managed recording fragments', { timeout: 2000 }, async () => {
  const inputs: Array<string | undefined> = [];
  const stoppedInputs: Array<string | undefined> = [];
  const direct = 'rtsp://example.test/direct';
  const init = makeFmp4Init('hevc');
  const fragment = makeFmp4Fragment([Buffer.from([0, 0, 0, 2, 0x26, 0x01])]);
  const fake = fakeSource();
  const recorder = new CameraUiHdsRecordingDelegate(fake.source, undefined, 8_000, 8, {
    videoCodec: 'hevc',
    inputOverride: direct,
    sessionFactory: (_audio, input) => {
      inputs.push(input);
      return {
        async startStream() { if (input) throw new Error('Invalid data found when processing input'); },
        initSegment: Promise.resolve(init),
        async *streamBoxes(signal?: AbortSignal) {
          yield fragment;
          if (!signal?.aborted) await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
        },
        async stop() { stoppedInputs.push(input); },
      };
    },
  });
  const abort = new AbortController();
  try {
    recorder.setAudioEnabled(false);
    recorder.updateRecordingConfiguration(configuration);
    recorder.updateRecordingActive(true);
    const stream = recorder.handleRecordingStreamRequest(1, abort.signal);
    assert.deepEqual((await stream.next()).value?.data, init);
    assert.ok((await stream.next()).value?.data.includes(Buffer.from('mdat')));
    assert.deepEqual(inputs, [direct, undefined]);
    assert.deepEqual(stoppedInputs, [direct]);
    abort.abort();
    await stream.return(undefined);
  } finally {
    abort.abort();
    await recorder.close();
  }
});

test('motion end finalizes a live media fragment and the hub can acknowledge the clip', { timeout: 2000 }, async context => {
  context.mock.timers.enable({ apis: ['Date'] });
  let emit!: (data: Buffer) => void;
  const source = { createFmp4Session: () => ({
    async startStream() {},
    initSegment: Promise.resolve(Buffer.from('....avc1....mp4a....')),
    async *streamBoxes(signal?: AbortSignal) {
      while (!signal?.aborted) {
        const fragment = await new Promise<Buffer | undefined>(resolve => {
          const onAbort = () => resolve(undefined);
          signal?.addEventListener('abort', onAbort, { once: true });
          emit = data => {
            signal?.removeEventListener('abort', onAbort);
            resolve(data);
          };
        });
        if (!fragment) return;
        yield fragment;
      }
    },
    async stop() {},
  }) } as unknown as CameraDeviceSource;
  const stages: string[] = [];
  const delegate = new CameraUiHdsRecordingDelegate(source, undefined, 8000, 8, {},
    stage => stages.push(stage));
  try {
    delegate.updateRecordingConfiguration(configuration);
    delegate.updateRecordingActive(true);
    const firstStream = delegate.handleRecordingStreamRequest(1);
    assert.equal((await firstStream.next()).value?.isLast, false);
    const first = firstStream.next();
    emit(Buffer.from('first'));
    assert.equal((await first).value?.isLast, false);
    delegate.finishMotionRecording(4_000);
    const postroll = firstStream.next();
    emit(Buffer.from('postroll'));
    assert.equal((await postroll).value?.isLast, false);
    delegate.resumeMotionRecording();
    context.mock.timers.tick(1);
    delegate.finishMotionRecording(0);
    const last = firstStream.next();
    emit(Buffer.from('last'));
    assert.deepEqual((await last).value, { data: Buffer.from('last'), isLast: true });
    assert.equal((await firstStream.next()).done, true);
    delegate.acknowledgeStream(1);
    assert.ok(stages.includes('hds-stream-acknowledged'));

    // A reopen for the same completed episode retains its boundary.
    const lateStream = delegate.handleRecordingStreamRequest(2);
    await lateStream.next();
    let replay = await lateStream.next();
    while (!replay.done && !replay.value.isLast) replay = await lateStream.next();
    assert.deepEqual(replay.value, { data: Buffer.from('last'), isLast: true });
    await lateStream.return(undefined);

    delegate.resumeMotionRecording();
    const nextStream = delegate.handleRecordingStreamRequest(2);
    assert.equal((await nextStream.next()).value?.isLast, false);
    assert.equal((await nextStream.next()).value?.isLast, false);
    await nextStream.return(undefined);
  } finally { await delegate.close(); }
});

test('a delayed HDS close and generator cleanup cannot release an attempt that reused the same stream ID', async () => {
  const { source } = fakeSource();
  const recorder = new CameraUiHdsRecordingDelegate(source);
  const controller = new AbortController();
  try {
    recorder.updateRecordingConfiguration(configuration);
    recorder.updateRecordingActive(true);
    const previous = recorder.handleRecordingStreamRequest(1, controller.signal, 101);
    assert.ok((await previous.next()).value);
    controller.abort();
    recorder.closeRecordingStream(1, 0, 101);

    const current = recorder.handleRecordingStreamRequest(1, undefined, 102);
    assert.ok((await current.next()).value);
    await previous.return(undefined);
    recorder.closeRecordingStream(1, 0, 101);
    recorder.acknowledgeStream(1, 101);
    await assert.rejects(recorder.handleRecordingStreamRequest(1).next(), /already active/u);
    assert.ok((await current.next()).value);
    await current.return(undefined);
  } finally { await recorder.close(); }
});

test('an OFF before the first HDS open defines the end of its first valid fragment', async () => {
  const fake = fakeSource();
  const recorder = new CameraUiHdsRecordingDelegate(fake.source);
  try {
    recorder.updateRecordingConfiguration(configuration);
    recorder.updateRecordingActive(true);
    recorder.finishMotionRecording(0);
    const lateStream = recorder.handleRecordingStreamRequest(1);
    assert.equal((await lateStream.next()).value?.isLast, false);
    assert.equal((await lateStream.next()).value?.isLast, true);
    assert.equal((await lateStream.next()).done, true);
  } finally { await recorder.close(); }
});

test('recording resumes when the source probe fails after an outage', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = fakeSource();
  let attempts = 0;
  const errors: string[] = [];
  const source = {
    probeStream: async () => { throw new Error('probe unavailable after reconnect'); },
    createFmp4Session: () => {
      const session = fake.source.createFmp4Session();
      if (++attempts === 1) session.startStream = async () => { throw new Error('source disconnected'); };
      return session;
    },
  } as unknown as CameraDeviceSource;
  const recorder = new CameraUiHdsRecordingDelegate(source, stage => errors.push(stage));
  try {
    recorder.updateRecordingConfiguration(configuration);
    recorder.updateRecordingActive(true);
    await new Promise<void>(resolve => setImmediate(resolve));
    context.mock.timers.tick(1_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    const stream = recorder.handleRecordingStreamRequest(1);
    assert.equal((await stream.next()).value?.data.toString(), '....avc1....mp4a....');
    assert.equal((await stream.next()).value?.data.toString(), 'moof+mdat-1');
    await stream.return(undefined);
    assert.equal(attempts, 2);
    assert.ok(errors.includes('recovery-source-probe-failed'));
  } finally { await recorder.close(); context.mock.timers.reset(); }
});

test('classic H.264 rebases a warm producer timestamp at the start of each clip', { timeout: 2000 }, async () => {
  const init = makeFmp4Init();
  const frame = Buffer.from([0, 0, 0, 2, 0x65, 0x01]);
  const fragment = makeFmp4Fragment([frame]);
  const source = { createFmp4Session: () => ({
    async startStream() {},
    initSegment: Promise.resolve(init),
    async *streamBoxes(signal?: AbortSignal) {
      yield fragment;
      if (!signal?.aborted) await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
    },
    async stop() {},
  }) } as unknown as CameraDeviceSource;
  const recorder = new CameraUiHdsRecordingDelegate(source, undefined, 8_000, 8, { normalizeTiming: true });
  try {
    recorder.setAudioEnabled(false);
    recorder.updateRecordingConfiguration(configuration);
    recorder.updateRecordingActive(true);
    const stream = recorder.handleRecordingStreamRequest(1);
    assert.deepEqual((await stream.next()).value?.data, init);
    const data = (await stream.next()).value?.data;
    assert.ok(data);
    assert.equal(data.toString('ascii', 4, 8), 'prft');
    const tfdt = data.indexOf('tfdt');
    assert.ok(tfdt >= 0);
    assert.equal(data.readUInt32BE(tfdt + 8), 0);
    await stream.return(undefined);
  } finally { await recorder.close(); }
});

test('HDS recording delegate schedules automatic restart when stuck on silent audio fallback', async () => {
  const init = Buffer.from('....hvc1....mp4a....');
  let starts = 0;
  const stages: string[] = [];
  const source = {} as unknown as CameraDeviceSource;
  const recorder = new CameraUiHdsRecordingDelegate(source, undefined, 8_000, 8, {
    videoCodec: 'hevc',
    silentAudioRetryMs: 25,
    sessionFactory: (_audioEnabled, _inputOverride, emitDiagnostic) => {
      starts++;
      const silent = starts === 1;
      return {
        async startStream() {
          emitDiagnostic?.('ffmpeg-started', { silentAudioFallback: silent });
        },
        initSegment: Promise.resolve(init),
        async *streamBoxes(signal?: AbortSignal) {
          if (!signal?.aborted) await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
        },
        async stop() {},
      };
    },
  }, stage => { stages.push(stage); });
  try {
    recorder.updateRecordingConfiguration(configuration);
    recorder.updateRecordingActive(true);
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.ok(starts >= 2, `expected silent-audio recovery restart, got ${starts} starts`);
    assert.ok(stages.includes('silent-audio-recovery-restart'));
  } finally { await recorder.close(); }
});

test('HDS silent-audio recovery backs off across consecutive fallbacks', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const init = Buffer.from('....hvc1....mp4a....');
  let starts = 0;
  const source = {} as unknown as CameraDeviceSource;
  const recorder = new CameraUiHdsRecordingDelegate(source, undefined, 8_000, 8, {
    videoCodec: 'hevc',
    sessionFactory: (_audioEnabled, _inputOverride, emitDiagnostic) => {
      starts++;
      return {
        async startStream() {
          emitDiagnostic?.('rtsp-input', { silentAudioFallback: false });
          emitDiagnostic?.('ffmpeg-started', { silentAudioFallback: false });
          emitDiagnostic?.('rtsp-input', { silentAudioFallback: true });
          emitDiagnostic?.('ffmpeg-started', { silentAudioFallback: true });
        },
        initSegment: Promise.resolve(init),
        async *streamBoxes(signal?: AbortSignal) {
          if (!signal?.aborted) await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
        },
        async stop() {},
      };
    },
  });
  try {
    recorder.updateRecordingConfiguration(configuration);
    recorder.updateRecordingActive(true);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(starts, 1);
    context.mock.timers.tick(120_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(starts, 2, 'first silent-audio fallback retries at 120s');
    context.mock.timers.tick(120_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(starts, 2, 'second silent-audio fallback must back off to 240s');
    context.mock.timers.tick(120_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(starts, 3, 'second silent-audio fallback retries at 240s');
  } finally { await recorder.close(); context.mock.timers.reset(); }
});

test('H264 restarts a stalled producer on demand but reuses fresh video', async context => {
  context.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  const fake = fakeSource();
  const stages: string[] = [];
  const recorder = new CameraUiHdsRecordingDelegate(fake.source, undefined, 8000, 8,
    { videoCodec: 'h264' }, stage => stages.push(stage));
  try {
    recorder.updateRecordingConfiguration(configuration);
    recorder.updateRecordingActive(true);
    await new Promise<void>(resolve => setImmediate(resolve));
    const first = recorder.handleRecordingStreamRequest(1);
    await first.next();
    await first.return(undefined);
    assert.equal(fake.stopped(), 0);
    context.mock.timers.tick(21_000);
    const second = recorder.handleRecordingStreamRequest(2);
    assert.equal((await second.next()).value?.data.toString(), '....avc1....mp4a....');
    assert.equal(fake.stopped(), 1);
    assert.equal((await second.next()).value?.data.toString(), 'moof+mdat-1');
    assert.equal(stages.filter(s => s === 'h264-stalled-on-request').length, 1);
    await second.return(undefined);
  } finally { await recorder.close(); }
});

test('a single HDS request survives successive scheduled source retries', async context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const fake = fakeSource();
  let starts = 0;
  const source = { ...fake.source, createFmp4Session: () => {
    const session = fake.source.createFmp4Session();
    session.startStream = async () => { if (++starts < 3) throw new Error('offline'); };
    return session;
  } } as unknown as CameraDeviceSource;
  const recorder = new CameraUiHdsRecordingDelegate(source);
  try {
    recorder.updateRecordingConfiguration(configuration);
    recorder.updateRecordingActive(true);
    await new Promise<void>(resolve => setImmediate(resolve));
    const stream = recorder.handleRecordingStreamRequest(42);
    const first = stream.next();
    for (let i = 0; i < 32; i++) {
      context.mock.timers.tick(100);
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    assert.equal((await first).value?.data.toString(), '....avc1....mp4a....');
    assert.equal(starts, 3);
    await stream.return(undefined);
  } finally { await recorder.close(); }
});

test('HEVC init without media switches to the managed route on a late request', async context => {
  context.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  const inputs: (string | undefined)[] = [];
  const init = makeFmp4Init('hevc');
  const direct = 'rtsp://example.test/direct';
  const recorder = new CameraUiHdsRecordingDelegate(fakeSource().source, undefined, 8000, 8, {
    videoCodec: 'hevc', inputOverride: direct,
    sessionFactory: (_audio, input) => {
      inputs.push(input);
      return {
        async startStream() {}, initSegment: Promise.resolve(init),
        async *streamBoxes(signal?: AbortSignal) {
          if (!input) yield makeFmp4Fragment([Buffer.from([0, 0, 0, 2, 0x26, 0x01])]);
          if (!signal?.aborted) await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
        },
        async stop() {},
      };
    },
  });
  try {
    recorder.setAudioEnabled(false);
    recorder.updateRecordingConfiguration(configuration);
    recorder.updateRecordingActive(true);
    await new Promise<void>(resolve => setImmediate(resolve));
    context.mock.timers.tick(21_000);
    const stream = recorder.handleRecordingStreamRequest(4);
    assert.deepEqual((await stream.next()).value?.data, init);
    assert.deepEqual(inputs, [direct, undefined]);
    assert.ok((await stream.next()).value?.data.includes(Buffer.from('mdat')));
    await stream.return(undefined);
  } finally { await recorder.close(); }
});

test('a replaced H264 producer reopens against the current source without waiting on a blocked probe', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let opens = 0;
  let probes = 0;
  const source = {
    probeStream: async () => { probes++; },
    createFmp4Session() {
      const session = fakeSource().source.createFmp4Session({ video: true });
      if (++opens === 1) {
        session.streamBoxes = async function* () {
          yield Buffer.from('first');
          const error = new Error('producer changed');
          error.name = 'ProducerChangedError';
          throw error;
        };
      }
      return session;
    },
  } as unknown as CameraDeviceSource;
  const recorder = new CameraUiHdsRecordingDelegate(source);
  try {
    recorder.updateRecordingConfiguration(configuration);
    recorder.updateRecordingActive(true);
    await new Promise<void>(resolve => setImmediate(resolve));
    context.mock.timers.tick(249);
    assert.equal(opens, 1);
    context.mock.timers.tick(1);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(opens, 2);
    assert.equal(probes, 0);
    const stream = recorder.handleRecordingStreamRequest(42);
    assert.equal((await stream.next()).value?.data.toString(), '....avc1....mp4a....');
    assert.equal((await stream.next()).value?.data.toString(), 'moof+mdat-1');
    await stream.return(undefined);
  } finally { await recorder.close(); context.mock.timers.reset(); }
});
