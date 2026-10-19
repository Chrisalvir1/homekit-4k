import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Subject, LightControl, LightCapability, API_EVENT } from '@camera.ui/sdk';
import type { CameraDevice, CameraDeviceSource, SensorLike } from '@camera.ui/sdk';
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
import { makeVerifiedFixture } from './verified-fixture.ts';
import { makeFmp4Fragment, makeFmp4Init } from './fmp4-fixture.ts';
import { CapabilityResolver } from '../src/capabilities/CapabilityResolver.ts';
import { ServiceMapper } from '../src/services/ServiceMapper.ts';
import { DiagnosticModeStore } from '../src/diagnostics/DiagnosticModeStore.ts';
import { Diagnostics } from '../src/diagnostics/Diagnostics.ts';
import { InspectableHapAdapter } from '../src/hap/HapAdapter.ts';
import HomeKit4K from '../src/index.ts';
import { ConfigurationError } from '../src/errors/errors.ts';
import { SecretRedactor } from '../src/diagnostics/SecretRedactor.ts';
import { temporary, mockHost, mockCamera } from './helpers.ts';
import type { LogInput } from '../src/types/diagnostics.ts';

test('SDK observables update metadata without reattachment; replacement and release dispose subscriptions', async () => {
  const t = await temporary();
  try {
    const h = mockHost(t.root); const adapter = new CameraUiAdapter(h.api, h.logger); const events: LogInput[] = [];
    adapter.setObserver(e => events.push(e));
    const connected = new Subject<boolean>(); const properties = new Subject<{ property: string }>();
    const detection = new Subject<{ type: string }>();
    const camera = Object.assign(mockCamera(), { onConnected: connected, onDetectionEvent: detection,
      onPropertyChange: () => properties, info: { manufacturer: 'Fixture manufacturer', model: 'Fixture model' } }) as unknown as CameraDevice;
    Object.assign(camera, { streamSource: camera.sources[0], highResolutionSource: camera.sources[0] });
    adapter.attach(camera); adapter.attach(camera);
    connected.next(false); assert.equal(events.filter(e => e.stage === 'connection').length, 1);
    Object.assign(camera, { name: 'Changed', connected: false }); properties.next({ property: 'name' });
    detection.next({ type: 'start' });
    const view = adapter.snapshot()[0]!;
    assert.equal(view.name, 'Changed'); assert.equal(view.connected, false);
    assert.deepEqual(view.sources[0]!.roles, ['DEFAULT', 'HIGH']); assert.equal(view.sources[0]!.width, undefined);
    assert.equal(view.model, 'Fixture model'); assert.equal(view.capabilities.talkback, 'UNKNOWN');
    adapter.attach({ ...camera } as CameraDevice);
    const before = events.length; connected.next(true); assert.equal(events.length, before + 1);
    adapter.release(camera.id); const released = events.length;
    connected.next(false); properties.next({ property: 'sources' }); detection.next({ type: 'end' });
    assert.equal(events.length, released); assert.deepEqual(adapter.snapshot(), []); adapter.clear(); adapter.clear();
  } finally { await t.close(); }
});

test('Camera.UI SDK lookup resolves only the exact camera selector and attaches it for inspection', async () => {
  const t = await temporary();
  try {
    const h = mockHost(t.root); const camera = mockCamera('lab-camera'); let requested = '';
    Object.assign(h.api, { deviceManager: { getCamera: async (selector: string) => { requested = selector; return camera; } } });
    const adapter = new CameraUiAdapter(h.api, h.logger);
    assert.equal(await adapter.resolveCamera('  '), undefined);
    assert.equal(requested, '');
    const resolved = await adapter.resolveCamera('HOMEKIT 4K LAB CAMERA');
    assert.equal(requested, 'HOMEKIT 4K LAB CAMERA');
    assert.equal(resolved?.id, 'lab-camera');
    assert.equal(adapter.snapshot().length, 1);
    adapter.clear();
  } finally { await t.close(); }
});

test('bounded media lab samples call the real SDK shape video-only and preserve UNKNOWN classification', async () => {
  const t = await temporary();
  try {
    const h = mockHost(t.root); const adapter = new CameraUiAdapter(h.api, h.logger);
    let rtpStopped = false; let fmp4Stopped = false; let fragmentSubscribed: (() => void) | undefined;
    const subscriptionReady = new Promise<void>(resolve => { fragmentSubscribed = resolve; });
    const packets = new Subject<unknown>();
    const base = { _id: 'lab-source', name: 'loopback', videoCodec: 'H264',
      generateRTSPUrl: (options: unknown) => { assert.deepEqual(options, { video: true, audio: false }); return 'rtsp://127.0.0.1:18554/h264-720p'; } };
    const source = Object.assign(base, {
      createRtpSession: () => ({ onVideoRtp: packets, startStream: async (config: Record<string, unknown>) => {
        assert.deepEqual(config, { video: { codec: 'h264' } });
        packets.next({ header: { payloadType: 96, timestamp: 1234, sequenceNumber: 4, marker: true }, payload: Buffer.from([1, 2, 3]) });
        packets.next({ header: { payloadType: 96, timestamp: 1234, sequenceNumber: 5, marker: false }, payload: Buffer.from([4, 5]) });
      }, stop: async () => { rtpStopped = true; } }),
      createFmp4Session: () => ({ initSegment: Promise.resolve(makeFmp4Init()), videoInfo: { codec: 'h264', codecString: 'avc1.64001f', width: 1280, height: 720, fps: 30 },
        startStream: async (config: Record<string, unknown>) => {
          assert.deepEqual(config, { supportedVideoCodecs: ['h264'], boxMode: true, fragDuration: 1_000_000 });
          await subscriptionReady;
        },
        streamBoxes: async function* () {
          fragmentSubscribed?.(); yield makeFmp4Fragment([Buffer.from([0, 0, 0, 2, 0x65, 0x88])]);
          await new Promise(resolve => setTimeout(resolve, 650)); yield makeFmp4Fragment([Buffer.from([0, 0, 0, 2, 0x41, 0x9a])]);
        }, stop: async () => { fmp4Stopped = true; } }),
    }) as unknown as CameraDeviceSource;
    adapter.attach({ id: 'lab-camera', name: 'HOMEKIT 4K LAB CAMERA', sources: [source] } as unknown as CameraDevice);
    const incompatibleFixture = makeVerifiedFixture('h264', 50).evidence;
    await assert.rejects(adapter.captureVideoMediaSample('lab-camera', 'lab-source', 'RTP', 'hevc', 500,
      incompatibleFixture, undefined, { runId: 'HK4K-TEST-LOCK', attemptId: 'mismatched-codec' }), /codec does not match/u);
    const rtp = await adapter.captureVideoMediaSample('lab-camera', 'lab-source', 'RTP', 'h264', 500);
    assert.equal(rtp.status, 'COMPLETE'); assert.equal(rtp.videoOnly, true); assert.equal(rtp.packetCount, 2);
    assert.equal(rtp.markerPackets, 1); assert.deepEqual(rtp.payloadTypes, [96]); assert.equal(rtp.classification, 'UNKNOWN_NOT_VERIFIED');
    assert.equal(rtp.pipelineTrace, 'NOT_EXPOSED_BY_CAMERA_UI'); assert.equal(rtpStopped, true);
    const fmp4 = await adapter.captureVideoMediaSample('lab-camera', 'lab-source', 'FMP4', 'h264', 500);
    assert.equal(fmp4.status, 'COMPLETE'); assert.equal(fmp4.initSegmentBytes, makeFmp4Init().byteLength); assert.equal(fmp4.fragmentCount, 1);
    assert.equal(fmp4.fmp4Track?.codec, 'h264'); assert.equal(fmp4.fmp4SampleCount, 1); assert.equal(fmp4.fmp4SampleBytes, 6);
    assert.deepEqual(fmp4.stageTimings?.map(stage => stage.stage), ['SESSION_CREATE', 'START_STREAM', 'WAIT_INIT_SEGMENT', 'WAIT_FIRST_FRAGMENT', 'CAPTURE_FRAGMENTS', 'STOP_SESSION']);
    assert.equal(fmp4.stageTimings?.every(stage => stage.status === 'COMPLETE'), true, 'normal capture-window expiry is not an FMP4 failure');
    assert.equal(fmp4.videoInfo?.width, 1280); assert.equal(fmp4.classification, 'UNKNOWN_NOT_VERIFIED'); assert.equal(fmp4Stopped, true);
    source.createFmp4Session = () => ({ initSegment: Promise.reject(new Error('fixture init segment failure')), videoInfo: undefined,
      startStream: async () => undefined, streamBoxes: async function* () { yield Buffer.from('unused'); }, stop: async () => undefined }) as never;
    const failedFmp4 = await adapter.captureVideoMediaSample('lab-camera', 'lab-source', 'FMP4', 'h264', 500);
    assert.equal(failedFmp4.status, 'FAILED'); assert.equal(failedFmp4.failureStage, 'WAIT_INIT_SEGMENT');
    assert.equal(failedFmp4.stageTimings?.find(stage => stage.stage === 'WAIT_INIT_SEGMENT')?.status, 'FAILED');
    await assert.rejects(adapter.captureVideoMediaSample('lab-camera', 'lab-source', 'RTP', 'h264', 100));
  } finally { await t.close(); }
});

test('media lab proves source-to-RTP H.264 identity by offset AU matching without retaining per-AU hashes', async () => {
  const t = await temporary();
  try {
    const fixture = makeVerifiedFixture('h264', 50).evidence;
    const h = mockHost(t.root); const adapter = new CameraUiAdapter(h.api, h.logger); const packets = new Subject<unknown>();
    const source = Object.assign({ _id: 'loopback-h264-720p', videoCodec: 'H264',
      generateRTSPUrl: () => 'rtsp://127.0.0.1:18555/h264-720p',
      createRtpSession: () => ({ onVideoRtp: packets, startStream: async () => {
        for (let index = 8; index < 48; index++) {
          const nal = Buffer.from([index === 30 ? 0x65 : 0x41, index & 255, (index * 13) & 255, 0x7a]);
          packets.next({ header: { payloadType: 96, timestamp: 90_000 + index * 3000, sequenceNumber: index, marker: true }, payload: nal });
        }
      }, stop: async () => undefined }),
    }, {} as object) as unknown as CameraDeviceSource;
    adapter.attach({ id: 'lab-camera', name: 'HOMEKIT 4K LAB CAMERA', sources: [source] } as unknown as CameraDevice);
    const stages: string[] = [];
    const sample = await adapter.captureVideoMediaSample('lab-camera', source._id, 'RTP', 'h264', 500, fixture,
      stage => stages.push(stage), { runId: 'HK4K-TEST-RTP', attemptId: 'h264-rtp-attempt' });
    assert.equal(sample.status, 'COMPLETE'); assert.equal(sample.classification, 'REMUX_REPACKETIZATION', JSON.stringify(sample));
    assert.equal(sample.fixtureId, 'h264-720p'); assert.equal(sample.sourceAuCount, 50); assert.equal(sample.outputAuCount, 40);
    assert.equal(sample.matchedAuCount, 40); assert.equal(sample.firstMatchedSourceIndex, 8); assert.equal(sample.firstMatchedOutputIndex, 0);
    assert.equal(sample.consecutiveMatchCount, 40); assert.equal(sample.matchDurationMs, 1333);
    assert.equal(sample.bitstreamEvidence?.comparison, 'MATCHED'); assert.equal(sample.bitstreamEvidence?.processingTraceState, 'NOT_EXPOSED');
    assert.deepEqual(stages, ['GENERATE_RTSP_URL', 'RTP_SESSION_CREATE', 'RTP_START_STREAM', 'RTP_CAPTURE', 'STOP_SESSION']);
    assert.equal(sample.stageTimings?.find(stage => stage.stage === 'STOP_SESSION')?.status, 'COMPLETE');
    assert.equal('accessUnitDigests' in sample, false);
  } finally { await t.close(); }
});

test('media lab proves source-to-FMP4 H.264 identity across sample extraction and container normalization', async () => {
  const t = await temporary();
  try {
    const fixture = makeVerifiedFixture('h264', 50).evidence;
    const h = mockHost(t.root); const adapter = new CameraUiAdapter(h.api, h.logger); let fragmentSubscribed: (() => void) | undefined;
    const ready = new Promise<void>(resolve => { fragmentSubscribed = resolve; });
    const samples = Array.from({ length: 40 }, (_, offset) => {
      const index = offset + 8; const nal = Buffer.from([index === 30 ? 0x65 : 0x41, index & 255, (index * 13) & 255, 0x7a]);
      const prefix = Buffer.alloc(4); prefix.writeUInt32BE(nal.length); return Buffer.concat([prefix, nal]);
    });
    const source = Object.assign({ _id: 'loopback-h264-720p', videoCodec: 'H264', generateRTSPUrl: () => 'rtsp://127.0.0.1:18555/h264-720p',
      createFmp4Session: () => ({ initSegment: Promise.resolve(makeFmp4Init()), videoInfo: undefined,
        startStream: async () => { fragmentSubscribed?.(); await ready; },
        streamBoxes: async function* () { fragmentSubscribed?.(); yield makeFmp4Fragment(samples); }, stop: async () => undefined }),
    }, {} as object) as unknown as CameraDeviceSource;
    adapter.attach({ id: 'lab-camera', name: 'HOMEKIT 4K LAB CAMERA', sources: [source] } as unknown as CameraDevice);
    const sample = await adapter.captureVideoMediaSample('lab-camera', source._id, 'FMP4', 'h264', 500, fixture, undefined,
      { runId: 'HK4K-TEST-FMP4', attemptId: 'h264-fmp4-attempt' });
    assert.equal(sample.status, 'COMPLETE'); assert.equal(sample.classification, 'REMUX_REPACKETIZATION', JSON.stringify(sample));
    assert.equal(sample.fmp4SampleCount, 40); assert.equal(sample.outputAuCount, 40); assert.equal(sample.matchedAuCount, 40);
    assert.equal(sample.consecutiveMatchCount, 40); assert.equal(sample.bitstreamEvidence?.comparison, 'MATCHED');
    assert.deepEqual(sample.bitstreamEvidence?.source.parameterSetTypes, [7, 8]);
  } finally { await t.close(); }
});

test('media lab proves source-to-RTP HEVC identity for reconstructed single-NAL access units', async () => {
  const t = await temporary();
  try {
    const fixture = makeVerifiedFixture('hevc', 50).evidence;
    const h = mockHost(t.root); const adapter = new CameraUiAdapter(h.api, h.logger); const packets = new Subject<unknown>();
    const source = Object.assign({ _id: 'loopback-hevc-1080p', videoCodec: 'HEVC', generateRTSPUrl: () => 'rtsp://127.0.0.1:18555/hevc-1080p',
      createRtpSession: () => ({ onVideoRtp: packets, startStream: async () => {
        for (let index = 8; index < 48; index++) {
          const payload = Buffer.from([index % 30 === 0 ? 38 : 2, 1, index & 255, (index * 13) & 255, 0x7a]);
          packets.next({ header: { payloadType: 98, timestamp: 90_000 + index * 3000, sequenceNumber: index, marker: true }, payload });
        }
      }, stop: async () => undefined }),
    }, {} as object) as unknown as CameraDeviceSource;
    adapter.attach({ id: 'lab-camera', name: 'HOMEKIT 4K LAB CAMERA', sources: [source] } as unknown as CameraDevice);
    const sample = await adapter.captureVideoMediaSample('lab-camera', source._id, 'RTP', 'hevc', 500, fixture, undefined,
      { runId: 'HK4K-TEST-HEVC', attemptId: 'hevc-rtp-attempt' });
    assert.equal(sample.status, 'COMPLETE'); assert.equal(sample.classification, 'REMUX_REPACKETIZATION');
    assert.equal(sample.hevcAccessUnitCount, 40); assert.equal(sample.hevcIncompleteAccessUnits, 0); assert.equal(sample.hevcLostPackets, 0);
    assert.equal(sample.matchedAuCount, 40); assert.equal(sample.bitstreamEvidence?.comparison, 'MATCHED');
  } finally { await t.close(); }
});

test('real SDK light sensor exposes capabilities, assignments and values; no HAP services created', async () => {
  const t = await temporary();
  try {
    class FixtureLight extends LightControl { brightnessCapability() { this.capabilities = [LightCapability.Brightness]; } }
    const light = new FixtureLight('Development fixture');
    // Harness only: reproduce the host registration boundary so SDK events are emitted.
    light._init(() => undefined); light._setAssignedCameras(['camera-1']); light._setPluginId('fixture-plugin');
    const h = mockHost(t.root); const adapter = new CameraUiAdapter(h.api, h.logger); const events: LogInput[] = [];
    adapter.setObserver(e => events.push(e)); adapter.attach(mockCamera()); adapter.sensorAdded(light); adapter.sensorAdded(light);
    light.brightnessCapability(); await light.setOn(); await light.setBrightness(42);
    const view = adapter.snapshot()[0]!;
    assert.equal(view.capabilities.light, 'SUPPORTED'); assert.equal(view.capabilities.brightness, 'SUPPORTED');
    assert.equal(view.neutralServices.light, true); assert.equal(view.neutralServices.battery, null);
    assert.equal(view.services[0]!.values.brightness, 42); assert.equal(view.services[0]!.sourcePluginId, 'fixture-plugin');
    assert.equal(events.filter(e => e.stage === 'sensor-value.brightness').length, 1);
    light._setAssignedCameras([]); assert.equal(adapter.snapshot()[0]!.services.length, 0);
    adapter.sensorReleased(light.id); const count = events.length; await light.setOff(); light._setAssignedCameras(['camera-1']);
    assert.equal(events.length, count); adapter.clear();
  } finally { await t.close(); }
});

test('missing capabilities remain UNKNOWN; explicit backchannel declaration does not infer from microphone', () => {
  const resolver = new CapabilityResolver();
  const model = resolver.camera([{ type: 'battery', capabilities: ['charging'] }, { type: 'motion', capabilities: [] },
    { type: 'siren', capabilities: [] }, { type: 'doorbell', capabilities: [] }], []);
  assert.equal(model.charging, 'SUPPORTED'); assert.equal(model.motion, 'SUPPORTED'); assert.equal(model.talkback, 'UNKNOWN');
  assert.equal(new ServiceMapper().neutral({ ...model, light: 'UNSUPPORTED' }).light, false);
  assert.equal(resolver.camera([], [{ sourceId: 's', provenance: 'HOST_DECLARATION', talkbackDeclared: true }]).talkback, 'SUPPORTED');
});

test('malformed camera or failed subscription cannot break other cameras; all disposal is attempted', async () => {
  const t = await temporary();
  try {
    const h = mockHost(t.root); const adapter = new CameraUiAdapter(h.api, h.logger); const events: LogInput[] = [];
    adapter.setObserver(e => events.push(e));
    const broken = Object.assign(mockCamera('broken'), { onConnected: { subscribe: () => ({ dispose() { throw new Error('fixture disposal'); } }) },
      onPropertyChange() { throw new Error('fixture subscription'); } }) as unknown as CameraDevice;
    adapter.attach(broken); adapter.attach(mockCamera('good'));
    Object.defineProperty(broken, 'sources', { get() { throw new Error('fixture metadata'); } });
    assert.deepEqual(adapter.snapshot().map(c => c.id), ['good']);
    assert.ok(events.some(e => e.errorCode === 'SUBSCRIPTION_CLEANUP_FAILED'));
    assert.ok(events.some(e => e.stage === 'snapshot')); adapter.clear();
    const badSensor = { id: 'bad', type: 'light', assignedCameraIds: [], onPropertyChanged: { subscribe() { throw new Error('fixture sensor'); } } } as unknown as SensorLike;
    adapter.sensorAdded(badSensor); adapter.clear(); assert.ok(events.some(e => e.message === 'Sensor observation failed'));
  } finally { await t.close(); }
});

test('TRACE survives serialized state with its original deadline and returns to prior level for 15/30/60 minutes', () => {
  for (const minutes of [15, 30, 60] as const) {
    let now = 1000; const mode = new DiagnosticModeStore(() => now);
    mode.set('VERBOSE', 'camera'); mode.set('TRACE', 'camera', minutes);
    const restored = new DiagnosticModeStore(() => now); restored.restore(JSON.parse(JSON.stringify(mode.snapshot())));
    assert.equal(restored.get('camera'), 'TRACE'); now += minutes * 60_000;
    assert.equal(restored.get('camera'), 'VERBOSE'); assert.equal(restored.get('other'), 'NORMAL');
  }
  const mode = new DiagnosticModeStore();
  for (const value of [null, {}, { schemaVersion: 1, settings: [null] }, { schemaVersion: 1, settings: [['', {}]] },
    { schemaVersion: 1, settings: [['*', { mode: 'TRACE', previous: 'NORMAL' }]] },
    { schemaVersion: 1, settings: [['*', { mode: 'TRACE', previous: 'TRACE', expiresAt: 1 }]] }]) assert.throws(() => mode.restore(value));
  assert.throws(() => mode.set('__proto__' as never));
});

test('diagnostic configuration persists with atomic storage and is restored on plugin reload', async () => {
  const t = await temporary();
  try {
    const first = new Diagnostics(undefined, 500, t.root); await first.initializeModes();
    first.modes.set('TRACE', undefined, 15); await first.persistModes();
    const second = new Diagnostics(undefined, 500, t.root); await second.initializeModes();
    assert.equal(second.modes.get(), 'TRACE'); assert.equal((JSON.parse(await readFile(join(t.root, 'config/diagnostics.json'), 'utf8'))).schemaVersion, 1);
    const unpersisted = new Diagnostics(); await unpersisted.initializeModes(); await unpersisted.persistModes();
  } finally { await t.close(); }
});

test('corrupt storage and invalid Admin actions preserve causes while plugin and Admin remain available', async () => {
  const t = await temporary();
  try {
    await mkdir(join(t.root, 'config')); await writeFile(join(t.root, 'config/features.json'), '{broken');
    const h = mockHost(t.root); const plugin = new HomeKit4K(h.logger, h.api, h.storage);
    await Promise.all([plugin.start(), plugin.start()]);
    const snapshot = await plugin.admin.snapshot(); assert.equal(snapshot.overview.cameras, 0);
    assert.deepEqual(snapshot.featureFlags, { state: 'UNAVAILABLE', defaults: 'OFF' });
    assert.ok(snapshot.diagnostics.some(e => e.errorCode === 'INVALID_STATE'));
    const mode = plugin.storageSchema.find(f => f.key === 'applyDiagnosticMode');
    if (mode?.type !== 'submit') throw new Error('Missing mode action');
    await assert.rejects(async () => { await mode.onClick({ diagnosticModeSelection: 'invalid' }); },
      (error: unknown) => error instanceof ConfigurationError && error.cause instanceof Error);
    assert.ok((await plugin.admin.snapshot()).diagnostics.some(e => e.errorCode === 'ADMIN_ACTION_FAILED'));
    const stop = h.events.listeners(API_EVENT.SHUTDOWN)[0]!();
    assert.ok(stop instanceof Promise); await stop;
    assert.equal(h.events.listenerCount(API_EVENT.SHUTDOWN), 0); await plugin.stop();
  } finally { await t.close(); }
});

test('Admin settings switch persistently between Spanish and English with explanations for each selection', async () => {
  const t = await temporary();
  try {
    const h = mockHost(t.root); const plugin = new HomeKit4K(h.logger, h.api, h.storage); await plugin.start();
    const schema = plugin.storageSchema;
    const field = (key: string) => schema.find(item => item.key === key);
    const labels = (key: string) => {
      const item = field(key);
      return item && 'enumLabels' in item ? item.enumLabels : undefined;
    };
    assert.deepEqual(labels('adminLanguage'), { ES: 'Español', EN: 'English' });
    assert.equal((field('adminLanguage') as { defaultValue?: string } | undefined)?.defaultValue, 'ES');
    assert.equal(field('adminLanguage')?.title, 'Idioma');
    assert.equal(field('admin.overview')?.title, 'RESUMEN');
    assert.equal(field('diagnosticModeSelection')?.title, 'Modo de diagnóstico');
    assert.match(field('diagnosticModeSelection')?.description ?? '', /APAGADO.*NORMAL.*DETALLADO.*RASTREO TEMPORAL/);
    assert.deepEqual(labels('diagnosticModeSelection'), {
      OFF: 'APAGADO — sin diagnóstico adicional', NORMAL: 'NORMAL — actividad habitual',
      VERBOSE: 'DETALLADO — más contexto', TRACE: 'RASTREO TEMPORAL — máximo detalle, con expiración',
    });
    assert.equal(labels('videoRequestedRoute')?.WEBRTC, 'WebRTC — transporte WebRTC');
    assert.match(field('videoRequestedRoute')?.description ?? '', /no inicia esa ruta ni determina passthrough/i);
    for (const key of ['feature.audio.opusExperimental', 'feature.audio.classicTimestampFix',
      'feature.video.multiTierExperimental', 'feature.video.hevcExperimental', 'feature.recording.cmafExperimental']) {
      assert.match(field(key)?.description ?? '', /apagado/);
    }
    h.storage.values.adminLanguage = 'EN';
    const english = plugin.storageSchema;
    const englishField = (key: string) => english.find(item => item.key === key);
    assert.equal(englishField('admin.overview')?.title, 'OVERVIEW');
    assert.equal(englishField('adminLanguage')?.title, 'Language');
    assert.equal(englishField('adminLanguage')?.group, 'PREFERENCES');
    assert.match(englishField('adminLanguage')?.description ?? '', /^Choose the language/);
    assert.equal(englishField('diagnosticModeSelection')?.title, 'Diagnostic mode');
    assert.match(englishField('diagnosticModeSelection')?.description ?? '', /OFF.*NORMAL.*VERBOSE.*TRACE/);
    assert.equal(englishField('videoRequestedRoute')?.title, 'Video route to evaluate');
    assert.match(englishField('videoRequestedRoute')?.description ?? '', /does not start the route or determine passthrough/);
    assert.equal(englishField('feature.video.hevcExperimental')?.title, 'Experimental HEVC video');
    assert.match(englishField('feature.video.hevcExperimental')?.description ?? '', /must stay off during this phase/);
    assert.equal((englishField('adminLanguage') as { enumLabels?: Record<string, string> } | undefined)?.enumLabels?.EN, 'English');
    await plugin.stop();
  } finally { await t.close(); }
});

test('HAP import inspector loads library symbols while publication remains disabled', async () => {
  const hap = new InspectableHapAdapter();
  await Promise.all([hap.initialize(), hap.initialize()]);
  assert.equal(hap.initialized, true); assert.equal(hap.available, true);
  assert.ok(['NATIVE', 'PORTABLE'].includes(hap.cryptoProvider)); assert.match(hap.version ?? '', /^2\.2\.3/);
  assert.ok(hap.capabilities.includes('CameraController'));
  assert.ok(hap.capabilities.includes('SecureVideoController'));
  assert.equal(typeof hap.module?.SecureVideoController, 'function');
  await hap.close(); await hap.close();
  assert.equal(hap.initialized, false); await assert.rejects(hap.initialize(), /closed/);
});

test('redactor preserves technical host/path while removing percent encoded credentials and transport keys', () => {
  const value = new SecretRedactor().text('rtsp://usu%40rio:p%3Ass@192.0.2.20/stream?quality=high&token=fake123\n' +
    'SRTP salt: fake-salt\nSFrame key: fake-key\n-----BEGIN CERTIFICATE-----\nfake-certificate\n-----END CERTIFICATE-----');
  assert.ok(value.includes('rtsp://[REDACTED]@192.0.2.20/stream?quality=high'));
  for (const secret of ['usu%40rio', 'p%3Ass', 'fake123', 'fake-salt', 'fake-key', 'fake-certificate']) assert.ok(!value.includes(secret));
});
