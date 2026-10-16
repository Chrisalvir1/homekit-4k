import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Subject, LightControl, LightCapability, API_EVENT } from '@camera.ui/sdk';
import type { CameraDevice, SensorLike } from '@camera.ui/sdk';
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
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

test('HAP import inspector loads library symbols while publication remains disabled', async () => {
  const hap = new InspectableHapAdapter();
  await Promise.all([hap.initialize(), hap.initialize()]);
  assert.equal(hap.initialized, true); assert.equal(hap.available, true);
  assert.ok(['NATIVE', 'PORTABLE'].includes(hap.cryptoProvider)); assert.match(hap.version ?? '', /^2\.2\.3/);
  assert.ok(hap.capabilities.includes('CameraController')); await hap.close(); await hap.close();
  assert.equal(hap.initialized, false); await assert.rejects(hap.initialize(), /closed/);
});

test('redactor preserves technical host/path while removing percent encoded credentials and transport keys', () => {
  const value = new SecretRedactor().text('rtsp://usu%40rio:p%3Ass@192.0.2.20/stream?quality=high&token=fake123\n' +
    'SRTP salt: fake-salt\nSFrame key: fake-key\n-----BEGIN CERTIFICATE-----\nfake-certificate\n-----END CERTIFICATE-----');
  assert.ok(value.includes('rtsp://[REDACTED]@192.0.2.20/stream?quality=high'));
  for (const secret of ['usu%40rio', 'p%3Ass', 'fake123', 'fake-salt', 'fake-key', 'fake-certificate']) assert.ok(!value.includes(secret));
});
