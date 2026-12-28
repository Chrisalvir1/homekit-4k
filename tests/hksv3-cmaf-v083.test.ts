import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as hap from '@homebridge/hap-nodejs';
import { HevcOpusCmafDelegate } from '../src/recording/HevcOpusCmafDelegate.ts';
import { Fmp4Inspector } from '../src/media/Fmp4Inspector.ts';
import { prependProducerReferenceTime } from '../src/recording/RecordingTiming.ts';
import type { RecordingFmp4Session } from '../src/recording/AudioOnlyFmp4Session.ts';
import type { CameraDeviceSource } from '@camera.ui/sdk';

function makeBox(type: string, ...payloads: Buffer[]): Buffer {
  const body = Buffer.concat(payloads);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + body.length, 0);
  header.write(type, 4, 'ascii');
  return Buffer.concat([header, body]);
}

function makeFullBox(type: string, version: number, flags: number, ...payloads: Buffer[]): Buffer {
  const vf = Buffer.alloc(4);
  vf[0] = version;
  vf.writeUIntBE(flags, 1, 3);
  return makeBox(type, vf, ...payloads);
}

function makeSyntheticHevcInit(): Buffer {
  const ftyp = makeBox('ftyp', Buffer.from('isom\0\0\x02\0isomiso6mp41', 'latin1'));
  const hvcc = Buffer.alloc(23);
  hvcc[0] = 1; // configurationVersion
  hvcc[1] = 1; // Main profile
  hvcc[12] = 120; // level 4.0
  hvcc[21] = 0xff; // nalLengthSize = 4
  const hvc1Body = Buffer.alloc(78);
  hvc1Body.writeUInt16BE(1, 6); // data_reference_index
  hvc1Body.writeUInt16BE(1920, 24);
  hvc1Body.writeUInt16BE(1080, 26);
  const hvc1 = makeBox('hvc1', hvc1Body, makeBox('hvcC', hvcc));
  const stsdCount = Buffer.alloc(4);
  stsdCount.writeUInt32BE(1, 0);
  const stsd = makeFullBox('stsd', 0, 0, stsdCount, hvc1);
  const stbl = makeBox('stbl', stsd);
  const minf = makeBox('minf', stbl);
  const hdlrBody = Buffer.alloc(16);
  hdlrBody.write('vide', 4, 'ascii');
  const hdlr = makeFullBox('hdlr', 0, 0, hdlrBody);
  const mdhdBody = Buffer.alloc(16);
  mdhdBody.writeUInt32BE(90_000, 8);
  const mdhd = makeFullBox('mdhd', 0, 0, mdhdBody);
  const mdia = makeBox('mdia', mdhd, hdlr, minf);
  const tkhdBody = Buffer.alloc(20);
  tkhdBody.writeUInt32BE(1, 8);
  const tkhd = makeFullBox('tkhd', 0, 3, tkhdBody);
  const trak = makeBox('trak', tkhd, mdia);
  const trexBody = Buffer.alloc(20);
  trexBody.writeUInt32BE(1, 0);
  trexBody.writeUInt32BE(180_000, 8);
  const mvex = makeBox('mvex', makeFullBox('trex', 0, 0, trexBody));
  const moov = makeBox('moov', trak, mvex);
  return Buffer.concat([ftyp, moov]);
}

function makeSyntheticHevcFragment(nalType: number, decodeTime: bigint, sampleFlags = 0x00010000): Buffer {
  const nal = Buffer.from([(nalType << 1) & 0x7e, 0x01, 0xaa, 0xbb]);
  const sample = Buffer.alloc(4 + nal.length);
  sample.writeUInt32BE(nal.length, 0);
  nal.copy(sample, 4);

  const tfhdBody = Buffer.alloc(4);
  tfhdBody.writeUInt32BE(1, 0);
  const tfhd = makeFullBox('tfhd', 0, 0x020000, tfhdBody); // default-base-is-moof

  const tfdtBody = Buffer.alloc(8);
  tfdtBody.writeBigUInt64BE(decodeTime, 0);
  const tfdt = makeFullBox('tfdt', 1, 0, tfdtBody);

  // trun with data_offset (0x1), sample_duration (0x100), sample_size (0x200), sample_flags (0x400)
  const trunBody = Buffer.alloc(4 + 4 + 12);
  trunBody.writeUInt32BE(1, 0); // sample_count
  trunBody.writeUInt32BE(180_000, 8); // 2s at 90kHz
  trunBody.writeUInt32BE(sample.length, 12);
  trunBody.writeUInt32BE(sampleFlags, 16);
  const trun = makeFullBox('trun', 0, 0x000701, trunBody);

  const traf = makeBox('traf', tfhd, tfdt, trun);
  const moof = makeBox('moof', traf);
  // Patch trun data_offset to point to mdat payload (moof.length + 8)
  const trunOffset = moof.indexOf(Buffer.from('trun', 'ascii'));
  moof.writeInt32BE(moof.length + 8, trunOffset + 12);
  const mdat = makeBox('mdat', sample);
  return Buffer.concat([moof, mdat]);
}

test('CMAFEncryption and formatUserAgent follow Apple HKSV 3.0 contract', () => {
  const key = crypto.randomBytes(32);
  const derived = hap.deriveContentKey(key, 42n);
  assert.equal(derived.id, '2A4000');
  assert.equal(derived.uri, `hksv3:${derived.id}.key`);
  assert.equal(derived.key.length, 32);

  const sealed = hap.sealObject(derived, Buffer.from('hello-cmaf'));
  assert.equal(sealed.length, 16 + 10 + 16); // 16-byte IV + ciphertext + 16-byte GCM tag

  const ts = hap.sealTimestamp(derived, new Date('2026-12-10T00:00:00.000Z'));
  const decoded = JSON.parse(Buffer.from(ts, 'base64').toString('utf8')) as Record<string, string>;
  assert.equal(decoded.method, 'AES-256-GCM');
  assert.equal(decoded.kid, derived.id);

  const ua = hap.formatUserAgent({
    software: 'HomeKit4K-0.8.3',
    vendor: 'Vimtag',
    model: 'Vimtag PTZ',
    firmwareVersion: '0.8.3 HAP Node 2.3.1',
  });
  assert.equal(ua, 'HKSV/3.0 HomeKit4K-0.8.3 (Vimtag; Vimtag PTZ; 0.8.3 HAP Node 2.3.1)');
});

test('Fmp4Inspector recognizes HEVC CRA (21) and IDR (19/20) even when trun marks non-sync', () => {
  const init = makeSyntheticHevcInit();
  const summary = Fmp4Inspector.inspectInit(init);
  assert.equal(summary.codec, 'hevc');

  const craFrag = makeSyntheticHevcFragment(21, 0n, 0x00010000);
  const craSamples = Fmp4Inspector.inspectFragment(craFrag, summary);
  assert.deepEqual(craSamples.keyframeIndices, [0]);

  const idrFrag = makeSyntheticHevcFragment(19, 180_000n, 0x00010000);
  const idrSamples = Fmp4Inspector.inspectFragment(idrFrag, summary);
  assert.deepEqual(idrSamples.keyframeIndices, [0]);

  const pFrag = makeSyntheticHevcFragment(1, 360_000n, 0x00010000);
  const pSamples = Fmp4Inspector.inspectFragment(pFrag, summary);
  assert.deepEqual(pSamples.keyframeIndices, []);
});

test('prependProducerReferenceTime emits prft version 1 flags 0 readable by CMAFTracks.producerTime', () => {
  const frag = makeSyntheticHevcFragment(19, 180_000n);
  const now = Date.parse('2026-12-10T01:23:45.000Z');
  const withPrft = prependProducerReferenceTime(frag, now);
  assert.equal(withPrft.toString('ascii', 4, 8), 'prft');
  assert.equal(withPrft.readUInt8(8), 1); // version 1
  assert.equal(withPrft.readUIntBE(9, 3), 0); // flags 0 (not 0x18)
  const parsed = hap.producerTime(withPrft);
  assert.ok(parsed);
  assert.ok(Math.abs(parsed.getTime() - now) < 5);
});

test('HevcOpusCmafDelegate logs rejected/skipped fragments and prepends prft on yielded segments', async () => {
  const init = makeSyntheticHevcInit();
  const badBox = Buffer.from('not-a-valid-box');
  const pFrag = makeSyntheticHevcFragment(1, 0n, 0x00010000);
  const craFrag = makeSyntheticHevcFragment(21, 180_000n, 0x00010000);
  const idrFrag = makeSyntheticHevcFragment(19, 360_000n, 0x00000000);

  const session: RecordingFmp4Session = {
    initSegment: Promise.resolve(init),
    async startStream() { /* synthetic */ },
    async *streamBoxes() {
      yield badBox;
      yield pFrag;
      yield craFrag;
      yield idrFrag;
    },
    async stop() { /* synthetic */ },
  };

  const diagnostics: Array<{ stage: string; details: Record<string, string | number | boolean> }> = [];
  const delegate = new HevcOpusCmafDelegate(
    {} as CameraDeviceSource,
    () => undefined,
    () => session,
    () => undefined,
    (stage, details) => diagnostics.push({ stage, details }),
  );

  delegate.updateRecordingActive(true, false);
  await new Promise(resolve => setTimeout(resolve, 40));

  assert.ok(diagnostics.some(d => d.stage === 'fragment-rejected' && d.details.reason === 'fmp4-parse-error'));
  assert.ok(diagnostics.some(d => d.stage === 'fragment-skipped' && d.details.reason === 'no-leading-random-access'));

  const abort = new AbortController();
  const gen = delegate.streamClip({
    cmafSessionId: 1n,
    command: { sessionId: 7n, command: 1 },
    signal: abort.signal,
  });
  const first = await gen.next();
  assert.equal(first.done, false);
  assert.equal(first.value?.type, 'init');

  const second = await gen.next();
  assert.equal(second.done, false);
  assert.equal(second.value?.type, 'media');
  assert.equal(second.value?.data.toString('ascii', 4, 8), 'prft');
  assert.equal(second.value?.data.readUIntBE(9, 3), 0);

  delegate.handleUploadStop({ sessionId: 7n, command: 3 });
  abort.abort();
  await gen.return(undefined);
  await delegate.close();
});

test('HevcOpusCmafDelegate auto-recovers from producer EOF and watchdog hangs while evicting stale frozen fragments', async context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const init = makeSyntheticHevcInit();
  const idrFrag = makeSyntheticHevcFragment(19, 0n, 0x00000000);
  let runs = 0;

  const factory = (): RecordingFmp4Session => {
    const run = ++runs;
    return {
      initSegment: Promise.resolve(init),
      async startStream() { /* synthetic */ },
      async *streamBoxes(signal?: AbortSignal) {
        if (run === 1) {
          yield idrFrag;
          return; // Simulates clean FFmpeg EOF (code=0)
        }
        if (run === 2) {
          // Simulates hung TCP RTSP socket until watchdog aborts
          await new Promise<void>(resolve => { signal?.addEventListener('abort', () => resolve(), { once: true }); });
          return;
        }
        yield makeSyntheticHevcFragment(19, 180_000n, 0x00000000);
      },
      async stop() { /* synthetic */ },
    };
  };

  const errors: string[] = [];
  const diagnostics: Array<{ stage: string; details: Record<string, string | number | boolean> }> = [];
  const delegate = new HevcOpusCmafDelegate(
    {} as CameraDeviceSource,
    (stage, err) => errors.push(`${stage}:${err.message}`),
    factory,
    () => undefined,
    (stage, details) => diagnostics.push({ stage, details }),
  );

  const flush = () => new Promise<void>(resolve => setImmediate(resolve));

  delegate.updateRecordingActive(true, false);
  await flush();

  assert.equal(runs, 1);
  assert.ok(diagnostics.some(d => d.stage === 'cmaf-producer-ended'));
  assert.ok(diagnostics.some(d => d.stage === 'cmaf-retry-scheduled'));

  // Advance 2s to trigger run #2 (which hangs)
  context.mock.timers.tick(2_500);
  await flush();
  assert.equal(runs, 2);

  // Advance 40s so run #1's fragment is >20s old AND run #2 triggers 35s watchdog
  context.mock.timers.tick(40_000);
  await flush();
  assert.ok(errors.some(e => e.startsWith('cmaf-fragment-timeout:')));
  assert.ok(diagnostics.some(d => d.stage === 'cmaf-session-reset' && d.details.reason === 'fragment-watchdog'));

  // Advance backoff so run #3 produces a fresh fragment
  context.mock.timers.tick(5_000);
  await flush();
  assert.equal(runs, 3);

  const abort = new AbortController();
  const gen = delegate.streamClip({ cmafSessionId: 2n, command: { sessionId: 8n, command: 1 }, signal: abort.signal });
  const first = await gen.next();
  assert.equal(first.value?.type, 'init');
  const second = await gen.next();
  assert.equal(second.value?.type, 'media');
  abort.abort();
  await gen.return(undefined);
  await delegate.close();
});

test('SecureVideoController removes legacy streamManagement0 under CMAF and survives malformed recordingManagement on deserialize', () => {
  const sensorUuid = hap.uuid.generate('v083-cmaf-migration-test');
  const controller = new hap.SecureVideoController({
    sensor: { uuid: sensorUuid, width: 2560, height: 1440, type: 1, intent: 1 },
    video: { codec: 2, payloadType: 99, tiers: [{ identifier: 1, quality: 2, targetAverageBitrate: 2000, peakBitrate: 4000, width: 2560, height: 1440, frameRate: 20 }] },
    webrtc: {
      delegate: {
        handleSolicitOffer: async () => ({ sdpOffer: '' }),
        handleProvideAnswer: async () => undefined,
        handleReoffer: async () => ({ sdpAnswer: '' }),
        handleUpdateSession: async () => undefined,
        handleEndSession: async () => undefined,
      },
    },
    rtp: {
      delegate: {
        prepareStream: async () => ({ videoPort: 0, audioPort: 0, videoSSRC: 1, audioSSRC: 2, video: { cryptoSuite: 0, masterKey: Buffer.alloc(16), masterSalt: Buffer.alloc(14) }, audio: { cryptoSuite: 0, masterKey: Buffer.alloc(16), masterSalt: Buffer.alloc(14) } }),
        startStream: async () => undefined,
        stopStream: async () => undefined,
      },
    },
    recording: {
      options: {
        prebufferLength: 8000,
        mediaContainerConfiguration: { type: 0, fragmentLength: 4000 },
        video: { type: 0, parameters: { profiles: [1], levels: [0, 1, 2] }, resolutions: [[1920, 1080, 20]] },
        audio: { codecs: [{ type: 0, audioChannels: 1, samplerate: [5] }] },
      },
      delegate: {
        updateRecordingActive: () => undefined,
        updateRecordingConfiguration: () => undefined,
        async *handleRecordingStreamRequest() { /* unused */ },
        closeRecordingStream: () => undefined,
      },
    },
    ingest: {
      delegate: {
        async *streamClip() { /* unused */ },
      },
    },
  });

  const legacyRtp = new hap.Service.CameraRTPStreamManagement('', '');
  const initResult = controller.initWithServices({ streamManagement0: legacyRtp });
  assert.ok(initResult);
  assert.equal(initResult.streamManagement0, undefined, 'CMAF mode must migrate away legacy streamManagement0');
  assert.ok(initResult.bufferManagement);
  assert.ok(initResult.keyManagement);
  assert.ok(initResult.clientCertificateManagement);
  controller.configureServices();

  // Verify deserialize preserves CMAF state even when recordingManagement payload is malformed
  assert.doesNotThrow(() => {
    controller.deserialize({
      homeKitCameraActive: 1,
      operatingModeIndicator: 1,
      globalStreamingEnabled: true,
      webrtcStreamingEnabled: true,
      rtpStreamingEnabled: true,
      motionEnabled: true,
      motionZonesActive: 0,
      recordingManagement: { selectedConfiguration: 'invalid' } as unknown as never,
      keys: [{ keyNumber: '12345', key: Buffer.alloc(32, 7).toString('base64') }],
      currentKeyNumber: '12345',
      eventSequenceNumber: '99',
      cmafSessionNumber: '4',
    });
  });

  const serialized = controller.serialize();
  assert.equal(serialized?.currentKeyNumber, '12345');
  assert.equal(serialized?.cmafSessionNumber, '4');
  assert.equal(serialized?.eventSequenceNumber, '99');
  controller.handleControllerRemoved();
});

test('CMAF retries failed initialization with backoff and cancels pending retries on close', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  const delegate = new HevcOpusCmafDelegate({} as CameraDeviceSource, () => undefined, () => ({
    async startStream() { runs++; },
    get initSegment() { return Promise.reject(new Error('no init')); },
    async *streamBoxes() { /* unavailable */ },
    async stop() { /* synthetic */ },
  }));
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  delegate.updateRecordingActive(true, false);
  await flush();
  assert.equal(runs, 1);
  context.mock.timers.tick(2_000);
  await flush();
  assert.equal(runs, 2);
  context.mock.timers.tick(3_999);
  await flush();
  assert.equal(runs, 2);
  context.mock.timers.tick(1);
  await flush();
  assert.equal(runs, 3);
  await delegate.close();
  context.mock.timers.tick(60_000);
  await flush();
  assert.equal(runs, 3);
});

test('SecureVideoController.deserialize synchronizes CMAF recording state once per restore without duplicate producers or spurious saves', () => {
  const calls: Array<{ active: boolean; audio: boolean }> = [];
  const pubPoints: Array<boolean> = [];
  const certs: Array<boolean> = [];
  let stateSaves = 0;

  const makeController = () => {
    const ctrl = new hap.SecureVideoController({
      sensor: { uuid: hap.uuid.generate('v085-cmaf-deserialize-sync'), width: 2560, height: 1440, type: 1, intent: 1 },
      video: { codec: 2, payloadType: 99, tiers: [{ identifier: 1, quality: 2, targetAverageBitrate: 1500, peakBitrate: 2000, width: 2560, height: 1440, frameRate: 20 }] },
      webrtc: {
        delegate: {
          handleSolicitOffer: async () => ({ sdpOffer: '' }),
          handleProvideAnswer: async () => undefined,
          handleReoffer: async () => ({ sdpAnswer: '' }),
          handleUpdateSession: async () => undefined,
          handleEndSession: async () => undefined,
        },
      },
      rtp: {
        delegate: {
          prepareStream: async () => ({ videoPort: 0, audioPort: 0, videoSSRC: 1, audioSSRC: 2, video: { cryptoSuite: 0, masterKey: Buffer.alloc(16), masterSalt: Buffer.alloc(14) }, audio: { cryptoSuite: 0, masterKey: Buffer.alloc(16), masterSalt: Buffer.alloc(14) } }),
          startStream: async () => undefined,
          stopStream: async () => undefined,
        },
      },
      recording: {
        options: {
          prebufferLength: 8000,
          mediaContainerConfiguration: { type: 0, fragmentLength: 4000 },
          video: { type: 0, parameters: { profiles: [1], levels: [0, 1, 2] }, resolutions: [[1920, 1080, 20]] },
          audio: { codecs: [{ type: 0, audioChannels: 1, samplerate: [5] }] },
        },
        delegate: {
          updateRecordingActive: () => undefined,
          updateRecordingConfiguration: () => undefined,
          async *handleRecordingStreamRequest() { /* unused */ },
          closeRecordingStream: () => undefined,
        },
      },
      ingest: {
        delegate: {
          async *streamClip() { /* unused */ },
          updateRecordingActive: (active, audio) => { calls.push({ active, audio }); },
          updatePublishingPoint: point => { pubPoints.push(Boolean(point)); },
          updateClientCertificate: installed => { certs.push(installed); },
        },
      },
    });
    const acc = new hap.Accessory('CMAF Restore Test', hap.uuid.generate('v085-cmaf-restore-acc'));
    acc.configureController(ctrl);
    ctrl.setupStateChangeDelegate(() => { stateSaves++; });
    return { ctrl, acc };
  };

  // Build baseline serialized states across all 4 (active, audioActive) combinations.
  const source = makeController();
  const recService = source.ctrl.recordingManagementService!;
  const snapshotIids = () => source.acc.services.map(s => `${s.UUID}:${s.iid}:${s.characteristics.map(c => c.iid).join(',')}`);
  const initialIids = snapshotIids();

  for (const [active, audio] of [[true, true], [true, false], [false, true], [false, false]] as const) {
    recService.getCharacteristic(hap.Characteristic.Active).updateValue(active);
    recService.getCharacteristic(hap.Characteristic.RecordingAudioActive).updateValue(audio);
    const saved = source.ctrl.serialize()!;

    calls.length = 0; pubPoints.length = 0; certs.length = 0; stateSaves = 0;
    const restored = makeController();
    calls.length = 0; stateSaves = 0;
    restored.ctrl.deserialize(saved);

    assert.deepEqual(calls, [{ active, audio }],
      `deserialize(${String(active)}, ${String(audio)}) must invoke updateRecordingActive exactly once without intermediate duplicate spawns`);
    assert.equal(stateSaves, 0, 'deserialize must not trigger artificial stateChangeDelegate writes');
    assert.deepEqual(restored.ctrl.serialize(), saved, 'restored serialized state must match original');

    // Repeated deserialize remains idempotent and still emits a single sync call.
    calls.length = 0;
    restored.ctrl.deserialize(saved);
    assert.deepEqual(calls, [{ active, audio }]);
    assert.equal(stateSaves, 0);
    restored.acc.removeController(restored.ctrl);
  }

  // Partial or missing recordingManagement must NOT infer recording consent.
  calls.length = 0; stateSaves = 0;
  const partial = makeController();
  calls.length = 0; stateSaves = 0;
  partial.ctrl.deserialize({
    homeKitCameraActive: 1,
    operatingModeIndicator: 1,
    globalStreamingEnabled: true,
    webrtcStreamingEnabled: true,
    rtpStreamingEnabled: true,
    motionEnabled: true,
    motionZonesActive: 0,
    keys: [],
    eventSequenceNumber: '5',
  });
  assert.deepEqual(calls, [{ active: false, audio: false }], 'Missing recordingManagement must keep CMAF disabled by default');
  assert.equal(stateSaves, 0);

  // Subsequent external change from HomeKit still updates delegate and persists state.
  partial.ctrl.recordingManagementService!.getCharacteristic(hap.Characteristic.Active).updateValue(true);
  assert.deepEqual(calls.at(-1), { active: true, audio: false });
  assert.ok(stateSaves >= 1, 'external HomeKit write must notify stateChangeDelegate');
  partial.acc.removeController(partial.ctrl);

  assert.deepEqual(snapshotIids(), initialIids, 'HAP service and characteristic IIDs must remain unchanged');
  source.acc.removeController(source.ctrl);
});

test('CMAF drains queued samples on EOF but never splices a replacement into an old clip', async () => {
  let finish!: () => void;
  const eof = new Promise<void>(resolve => { finish = resolve; });
  let runs = 0;
  const delegate = new HevcOpusCmafDelegate({} as CameraDeviceSource, () => undefined, () => ({
    initSegment: Promise.resolve(makeSyntheticHevcInit()),
    async startStream() { runs++; },
    async *streamBoxes() {
      yield makeSyntheticHevcFragment(19, 0n, 0);
      await eof;
    },
    async stop() {},
  }));
  delegate.updateRecordingActive(true, false);
  const open = (sessionId: bigint) => delegate.streamClip({
    cmafSessionId: sessionId, command: { sessionId, command: 1 }, signal: new AbortController().signal,
  });
  try {
    const old = open(1n);
    assert.equal((await old.next()).value?.type, 'init');
    finish();
    await new Promise(resolve => setImmediate(resolve));
    const fresh = open(2n);
    assert.equal((await fresh.next()).value?.type, 'init');
    assert.equal(runs, 2);
    assert.equal((await old.next()).value?.type, 'media');
    await assert.rejects(old.next(), /producer ended/);
    await fresh.return(undefined);
  } finally { finish(); await delegate.close(); }
});

test('CMAF reports hub skip with producer status without requesting a clip or waking the camera', async () => {
  const stages: string[] = [];
  let starts = 0;
  const delegate = new HevcOpusCmafDelegate({} as CameraDeviceSource, () => undefined,
    () => { starts++; throw new Error('unexpected producer'); }, undefined,
    (stage, details) => {
      stages.push(stage);
      assert.equal(details.producerReady, false);
      assert.equal(details.fragmentAgeMs, -1);
    });
  delegate.handleBufferActivity({ activity: 2, start: 0n, duration: 1000n });
  assert.deepEqual(stages, ['cmaf-hub-skip']);
  assert.equal(starts, 0);
  await delegate.close();
});

test('CMAF requests preferGop and caps backoff at 15s after init-without-media timeouts', async context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const init = makeSyntheticHevcInit();
  const preferGopArgs: boolean[] = [];
  const retryDelays: number[] = [];

  const delegate = new HevcOpusCmafDelegate(
    {} as CameraDeviceSource,
    () => undefined,
    (_audio, preferGop = false) => {
      preferGopArgs.push(preferGop);
      const run = preferGopArgs.length;
      return {
        initSegment: Promise.resolve(init),
        async startStream() { /* synthetic */ },
        async *streamBoxes(signal?: AbortSignal) {
          if (run <= 5) {
            await new Promise<void>(resolve => { signal?.addEventListener('abort', () => resolve(), { once: true }); });
            return;
          }
          yield makeSyntheticHevcFragment(19, 0n, 0x00000000);
        },
        async stop() { /* synthetic */ },
      };
    },
    () => undefined,
    (stage, details) => {
      if (stage === 'cmaf-retry-scheduled') retryDelays.push(Number(details.delayMs));
    },
  );

  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  delegate.updateRecordingActive(true, false);
  await flush();
  assert.deepEqual(preferGopArgs, [false]);

  for (let attempt = 1; attempt <= 5; attempt++) {
    context.mock.timers.tick(20_000);
    await flush();
    const expectedDelay = Math.min(15_000, 2_000 * 2 ** (attempt - 1));
    assert.equal(retryDelays.at(-1), expectedDelay);
    context.mock.timers.tick(expectedDelay);
    await flush();
  }
  assert.deepEqual(preferGopArgs, [false, true, true, true, true, true]);
  assert.deepEqual(retryDelays.slice(0, 5), [2_000, 4_000, 8_000, 15_000, 15_000]);
  // After run #6 delivers a real media fragment and hits EOF, backoff and preferGop reset.
  assert.equal(retryDelays[5], 2_000);
  context.mock.timers.tick(2_000);
  await flush();
  assert.equal(preferGopArgs[6], false);
  await delegate.close();
});
