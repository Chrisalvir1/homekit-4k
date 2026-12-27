import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CameraDevice, CameraDeviceSource, SensorLike } from '@camera.ui/sdk';
import { Diagnostics } from '../src/diagnostics/Diagnostics.ts';
import { InspectableHapAdapter, type HapRuntimeModule } from '../src/hap/HapAdapter.ts';
import { IdentityStore } from '../src/identity/IdentityStore.ts';
import { CameraAccessoryManager } from '../src/accessories/CameraAccessoryManager.ts';
import type { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
import type { NativeVideoEngine } from '../src/media/NativeVideoEngine.ts';
import { temporary } from './helpers.ts';
import { buildInfo } from '../src/generated/build-info.ts';

class Observable<T> {
  private listeners = new Set<(value: T) => void>();
  subscribe(listener: (value: T) => void) {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  }
  emit(value: T) { for (const listener of this.listeners) listener(value); }
}

class FakeCharacteristic {
  value: unknown;
  setProps(_props: unknown) { return this; }
  updateValue(value: unknown) { this.value = value; return this; }
  getter?: () => Promise<unknown>;
  setter?: (value: unknown) => Promise<void>;
  onGet(getter: () => Promise<unknown>) { this.getter = getter; return this; }
  onSet(setter: (value: unknown) => Promise<void>) { this.setter = setter; return this; }
  removeOnSet() { this.setter = undefined; return this; }
  sendEventNotification(value: unknown) { this.value = value; }
}

class FakeService {
  readonly characteristics = new Map<unknown, FakeCharacteristic>();
  constructor(readonly name?: string, readonly subtype?: string) {}
  getCharacteristic(type: unknown) {
    let characteristic = this.characteristics.get(type);
    if (!characteristic) { characteristic = new FakeCharacteristic(); this.characteristics.set(type, characteristic); }
    return characteristic;
  }
  addCharacteristic(type: unknown) { return this.getCharacteristic(type); }
  setCharacteristic(type: unknown, value: unknown) { this.getCharacteristic(type).value = value; return this; }
}

class FakeAccessoryInfo {
  static records = new Map<string, FakeAccessoryInfo>();
  pincode = '';
  private pairedValue = false;
  constructor(readonly username: string) {}
  paired() { return this.pairedValue; }
  setPaired(value: boolean) { this.pairedValue = value; }
  save() { FakeAccessoryInfo.records.set(this.username, this); }
  static load(username: string) { return this.records.get(username); }
  static create(username: string) {
    const value = new FakeAccessoryInfo(username); this.records.set(username, value); return value;
  }
  static remove(username: string) { this.records.delete(username); }
}

class FakeAccessory {
  static instances: FakeAccessory[] = [];
  readonly services: FakeService[] = [];
  readonly handlers = new Map<string, Array<() => void>>();
  cancelledSaves = 0;
  flushedSaves = 0;
  unpublished = 0;
  readonly controllerStorage = { save: () => { this.flushedSaves++; }, cancelPendingSave: () => { this.cancelledSaves++; } };
  private setupUri = 'X-HM://012345678ABCD';
  _setupURI?: string;
  constructor(readonly displayName: string, readonly UUID: string) { FakeAccessory.instances.push(this); }
  getService(Type: new (...args: never[]) => FakeService) { return this.services.find(service => service instanceof Type); }
  addService(Type: FakeService | (new (...args: never[]) => FakeService), ...args: never[]) {
    const service = Type instanceof FakeService ? Type : new Type(...args); this.services.push(service); return service;
  }
  configureController(_controller: unknown) {}
  on(event: string, handler: () => void) { this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]); }
  async publish(info: { username: string; pincode: string }) {
    const record = FakeAccessoryInfo.load(info.username) ?? FakeAccessoryInfo.create(info.username);
    record.pincode = info.pincode; record.save();
  }
  setupURI() { return this._setupURI ?? this.setupUri; }
  async unpublish() { this.unpublished++; }
  emit(event: string) { for (const handler of this.handlers.get(event) ?? []) handler(); }
}

class FakeCameraController {
  motionService?: FakeService;
  constructor(options: { sensors?: { motion?: boolean } }) {
    if (options.sensors?.motion) this.motionService = new FakeService();
  }
}

const fakeHap = {
  HAPLibraryVersion: () => '2.3.0-homekit4k.1',
  uuid: { generate: (value: string) => value },
  Accessory: Object.assign(FakeAccessory, { cleanupAccessoryData: (_username: string) => undefined }),
  AccessoryInfo: FakeAccessoryInfo,
  Service: { AccessoryInformation: FakeService, Doorbell: FakeService, Lightbulb: FakeService, Switch: FakeService, Battery: FakeService },
  Characteristic: { Manufacturer: 'manufacturer', Model: 'model', SerialNumber: 'serial', Name: 'name',
    FirmwareRevision: 'firmware',
    MotionDetected: 'motion', On: 'on', Brightness: 'brightness', ProgrammableSwitchEvent: Object.assign('programmable-switch', { SINGLE_PRESS: 0 }) },
  CameraController: FakeCameraController,
} as unknown as HapRuntimeModule;

function hostFixture() {
  const cameraChanges = new Observable<{ property: string }>();
  const detectionEvents = new Observable<{ type: string; event: { id: string; state: string; triggers: Array<{ type: string }> } }>();
  const source = { _id: 'loopback-h264', name: 'Loopback H.264', videoCodec: 'H264',
    generateRTSPUrl: () => 'rtsp://127.0.0.1:18554/camera', createRtpSession: () => ({}) } as unknown as CameraDeviceSource;
  const camera = { id: 'lab-camera', name: 'Synthetic camera', info: {
    manufacturer: 'Fixture', model: 'Fixture model', serialNumber: 'CAM-SERIAL-12345',
  },
    sources: [source], streamSource: source, onPropertyChange: () => cameraChanges, onDetectionEvent: detectionEvents } as unknown as CameraDevice;
  const writes: Array<{ property: string; value: unknown }> = [];
  let currentPosition = { pan: 0.2, tilt: -0.1, zoom: 0.3 };
  const ptz = { id: 'ptz-lab', type: 'ptz', displayName: 'Synthetic PTZ', assignedCameraIds: ['lab-camera'],
    capabilities: ['pan', 'tilt', 'zoom', 'relativeMove', 'absolutePosition', 'velocityControl', 'presets'],
    getValue: (property: string) => property === 'position' ? currentPosition :
      property === 'presets' ? ['Gate', 'Driveway', 'Home'] : undefined,
    updateValue: async (property: string, value: unknown) => { writes.push({ property, value }); },
  } as unknown as SensorLike;
  const host = { snapshot: () => [{ id: camera.id, name: camera.name }], cameraDevice: (id: string) => id === camera.id ? camera : undefined,
    cameraSource: (cameraId: string, sourceId: string) => cameraId === camera.id && sourceId === source._id ? source : undefined,
    sensorsForCamera: (id: string) => id === camera.id ? [ptz] : [] } as unknown as CameraUiAdapter;
  const video = { inspectCamera: async (_cameraId: string, options: { probeSourceId: string }) => [{ sourceId: options.probeSourceId,
    role: 'DEFAULT', codec: { value: 'H264', provenance: 'PROBED' }, width: { value: 1280, provenance: 'PROBED' },
    height: { value: 720, provenance: 'PROBED' }, fps: { value: 30, provenance: 'PROBED' }, inspectedAt: new Date().toISOString(),
    probeStatus: 'AVAILABLE', warnings: [] }] } as unknown as NativeVideoEngine;
  return { camera, ptz, host, video, writes, setPosition: (position: typeof currentPosition) => { currentPosition = position; } };
}

function storageManagerFixture(root: string) {
  const fixture = hostFixture();
  const diagnostics = new Diagnostics();
  const manager = new CameraAccessoryManager(fixture.host,
    { available: true, module: fakeHap } as unknown as InspectableHapAdapter,
    new IdentityStore(root), fixture.video, diagnostics, root,
    async () => ({ binary: '/mock-only-ffmpeg', opus: true, aacLc: true, aacEld: true }));
  return { ...fixture, diagnostics, manager };
}

test('assigned Vimtag exposes its verified white light on the same HomeKit accessory', async () => {
  const t = await temporary();
  FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const fixture = hostFixture();
  Object.defineProperties(fixture.camera, {
    name: { value: 'Cámara ONVIF' },
    nativeId: { value: 'onvif-identity' },
    info: { value: { manufacturer: 'ONVIF', serialNumber: 'VIMTAG-TEST' } },
  });
  let enabled = false;
  const manager = new CameraAccessoryManager(fixture.host,
    { available: true, module: fakeHap } as unknown as InspectableHapAdapter,
    new IdentityStore(t.root), fixture.video, new Diagnostics(), t.root,
    async () => ({ binary: '/mock-only-ffmpeg', opus: true, aacLc: true, aacEld: true }), undefined, {
      forCamera: async camera => {
        assert.equal(camera.info?.serialNumber, 'VIMTAG-TEST');
        return { enabled, speakerConfigured: true, match: 'serial', read: async () => enabled, write: async value => { enabled = value; } };
      },
    });
  try {
    await manager.enable('lab-camera', 'loopback-h264');
    assert.equal(FakeAccessory.instances.length, 1);
    const light = FakeAccessory.instances[0]?.services.find(service => service.subtype === 'hk4k-vimtag-white-light');
    assert.ok(light);
    const on = light.getCharacteristic('on');
    assert.equal(await on.getter?.(), false);
    await on.setter?.(true);
    assert.equal(await on.getter?.(), true);
    assert.ok((await manager.snapshot())[0]?.entities.some(entity => entity.type === 'light'));
  } finally {
    await manager.close();
    await t.close();
    FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  }
});

test('disk-full reconfiguration keeps the previous camera running and succeeds after storage recovery', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const f = storageManagerFixture(t.root);
  try {
    await f.manager.enable('lab-camera', 'loopback-h264');
    const original = FakeAccessory.instances.at(-1)!;
    const replacement = { ...f.camera.sources[0], _id: 'replacement-h264' } as CameraDeviceSource;
    f.camera.sources.push(replacement);
    f.host.cameraSource = (id, sourceId) => id === f.camera.id ? f.camera.sources.find(source => source._id === sourceId) : undefined;
    context.mock.method(f.manager.config, 'update', async () => { throw Object.assign(new Error('simulated disk full'), { code: 'ENOSPC' }); });
    await assert.rejects(f.manager.enable('lab-camera', replacement._id), { code: 'ENOSPC' });
    const working = (await f.manager.snapshot())[0]!;
    assert.equal(working.published, true); assert.equal(working.sourceId, 'loopback-h264');
    assert.equal(original.unpublished, 0); assert.equal(original.cancelledSaves, 0);
    assert.equal((f.manager as unknown as { publicationRetryTimers: Map<string, unknown> }).publicationRetryTimers.size, 1);
    context.mock.restoreAll();
    await f.manager.enable('lab-camera', replacement._id);
    assert.equal((await f.manager.snapshot())[0]!.sourceId, replacement._id);
    assert.equal(original.unpublished, 1);
    assert.equal(FakeAccessory.instances.at(-1)!.UUID, original.UUID, 'source changes preserve the HomeKit identity');
  } finally { context.mock.restoreAll(); await f.manager.close(); await t.close(); FakeAccessoryInfo.records.clear(); }
});

test('a failed first publication is removed from tracking and can be retried', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const f = storageManagerFixture(t.root);
  try {
    context.mock.method(FakeAccessory.prototype, 'publish', async () => { throw new Error('controlled publication failure'); });
    await assert.rejects(f.manager.enable('lab-camera', 'loopback-h264'), /controlled publication failure/);
    assert.equal((await f.manager.snapshot())[0]!.published, false);
    assert.equal((f.manager as unknown as { live: Map<string, unknown> }).live.size, 0);
    assert.equal(FakeAccessory.instances.at(-1)!.unpublished, 1);
    context.mock.restoreAll();
    await f.manager.enable('lab-camera', 'loopback-h264');
    assert.equal((await f.manager.snapshot())[0]!.published, true);
  } finally { context.mock.restoreAll(); await f.manager.close(); await t.close(); FakeAccessoryInfo.records.clear(); }
});

test('a failed failure-status write cannot mask the original error or suppress recovery scheduling', async context => {
  const t = await temporary(); const f = storageManagerFixture(t.root);
  try {
    const original = Object.assign(new Error('original disk-full error'), { code: 'ENOSPC' });
    let attempts = 0;
    context.mock.method(f.manager.config, 'update', async () => {
      if (++attempts === 1) throw original;
      throw new Error('secondary status write failed');
    });
    await assert.rejects(f.manager.enable('lab-camera', 'loopback-h264'), error => error === original);
    assert.equal((f.manager as unknown as { publicationRetryTimers: Map<string, unknown> }).publicationRetryTimers.size, 1);
    assert.ok(f.diagnostics.snapshot().some(event => event.stage === 'publish-failure-persist'));
  } finally { context.mock.restoreAll(); await f.manager.close(); await t.close(); }
});

for (const failure of ['read', 'write'] as const) {
  test(`camera removal completes when its PTZ configuration ${failure} fails`, async context => {
    const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
    const f = storageManagerFixture(t.root);
    try {
      await f.manager.enable('lab-camera', 'loopback-h264');
      const accessory = FakeAccessory.instances.at(-1)!;
      await f.manager.config.update('lab-camera', current => ({ ...current, ptzEnabled: true, patrolEnabled: true }));
      const internals = f.manager as unknown as { stoppingPtz: Set<string>; ptzStateListeners: Set<() => void>; live: Map<string, unknown> };
      internals.ptzStateListeners.add(() => { throw new Error('controlled listener failure'); });
      context.mock.method(f.manager.config, failure === 'read' ? 'get' : 'update', async () => {
        throw Object.assign(new Error('storage unavailable'), { code: failure === 'read' ? 'EIO' : 'ENOSPC' });
      });
      await f.manager.cameraUnavailable('lab-camera');
      assert.equal(internals.stoppingPtz.has('lab-camera'), false);
      assert.equal(internals.live.size, 0); assert.equal(accessory.unpublished, 1); assert.equal(accessory.cancelledSaves, 1);
    } finally { context.mock.restoreAll(); await f.manager.close(); await t.close(); FakeAccessoryInfo.records.clear(); }
  });
}

for (const failure of ['recording', 'live', 'persistence'] as const) {
  test(`accessory teardown still unpublishes when ${failure} cleanup fails`, async context => {
    const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
    const f = storageManagerFixture(t.root);
    try {
      await f.manager.enable('lab-camera', 'loopback-h264');
      const accessory = FakeAccessory.instances.at(-1)!;
      const internals = f.manager as unknown as { live: Map<string, {
        recordingDelegate: { close(): Promise<void> }; delegate: { close(): Promise<void> };
      }> };
      const live = internals.live.get('lab-camera')!;
      if (failure === 'persistence') context.mock.method(accessory.controllerStorage, 'cancelPendingSave', () => { throw new Error('controlled cancel failure'); });
      else context.mock.method(failure === 'recording' ? live.recordingDelegate : live.delegate, 'close', () => {
        if (failure === 'recording') throw new Error('controlled synchronous close failure');
        return Promise.reject(new Error('controlled asynchronous close failure'));
      });
      await f.manager.disable('lab-camera');
      assert.equal(internals.live.size, 0); assert.equal(accessory.unpublished, 1);
      if (failure !== 'persistence') assert.equal(accessory.cancelledSaves, 1);
      const stage = failure === 'persistence' ? 'persistence-cancel' : `${failure}-close`;
      assert.ok(f.diagnostics.snapshot().some(event => event.stage === stage));
    } finally { context.mock.restoreAll(); await f.manager.close(); await t.close(); FakeAccessoryInfo.records.clear(); }
  });
}

test('publication retries may replace an old source but respect explicit stops and an already satisfied source', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const calls: string[] = [];
  let stopped = false;
  const state = {
    closed: false, publicationRetryTimers: new Map(), publicationAttempts: new Map(),
    config: { get: async () => ({ exportStoppedByUser: stopped }) },
    live: new Map([['camera', { sourceId: 'old' }]]), host: { cameraDevice: () => ({}) },
    enable: async (_id: string, source: string) => { calls.push(source); }, diagnostics: { error() {} },
  };
  const retry = (CameraAccessoryManager.prototype as unknown as { schedulePublicationRetry(id: string, source: string): void }).schedulePublicationRetry;
  retry.call(state, 'camera', 'new'); context.mock.timers.tick(10_000);
  await new Promise<void>(resolve => setImmediate(resolve)); assert.deepEqual(calls, ['new']);
  stopped = true;
  retry.call(state, 'camera', 'new'); context.mock.timers.tick(20_000);
  await new Promise<void>(resolve => setImmediate(resolve)); assert.deepEqual(calls, ['new']);
  stopped = false; state.live.set('camera', { sourceId: 'new' });
  retry.call(state, 'camera', 'new'); context.mock.timers.tick(40_000);
  await new Promise<void>(resolve => setImmediate(resolve)); assert.deepEqual(calls, ['new']);
});

test('per-camera HAP accessory has a stable identity, a real setup payload, pairing state, PTZ gate/presets, and idempotent cleanup', async () => {
  const t = await temporary();
  FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  try {
    const fixture = hostFixture();
    const adapter = { available: true, module: fakeHap } as unknown as InspectableHapAdapter;
    const diagnostics = new Diagnostics();
    const manager = new CameraAccessoryManager(fixture.host, adapter, new IdentityStore(t.root), fixture.video, diagnostics, t.root,
      async () => ({ binary: '/mock-only-ffmpeg', opus: true, aacLc: true, aacEld: true }));
    await manager.enable('lab-camera', 'loopback-h264');
    const initial = (await manager.snapshot())[0]!;
    assert.equal(initial.published, true); assert.equal(initial.paired, false);
    assert.equal(initial.videoCodec, 'H264'); assert.equal(initial.width, 1280); assert.equal(initial.height, 720);
    assert.equal(initial.processing, 'UNKNOWN_NOT_VERIFIED'); assert.equal(initial.audio,
      'H264_NORMALIZED_AUDIO_UNVERIFIED');
    assert.deepEqual(initial.ptz, { available: true, enabled: false, patrolEnabled: false, capabilities: fixture.ptz.capabilities,
      nativePresets: ['Gate', 'Driveway', 'Home'], positions: [null, null, null, null, null], patrolIntervalSeconds: 15,
      position: { pan: 0.2, tilt: -0.1, zoom: 0.3 } });
    await assert.rejects(manager.setPtzPatrolEnabled('lab-camera', true), /Enable HomeKit 4K PTZ/u);
    const pairing = await manager.pairing('lab-camera');
    assert.match(pairing?.setupUri ?? '', /^X-HM:\/\/[A-Z0-9]{13}$/u);
    assert.match(pairing?.manualCode ?? '', /^\d{3}-\d{2}-\d{3}$/u);
    assert.match(await manager.pairingQr('lab-camera'), /^data:image\/svg\+xml;base64,/u);
    const accessory = FakeAccessory.instances.at(-1)!;
    const firstManualCode = pairing!.manualCode;
    assert.equal(accessory.displayName, 'Synthetic camera - HomeKit 4K');
    assert.doesNotMatch(accessory.displayName, /[^\p{L}\p{N} '\-.,!?()]/u);
    const information = accessory.services[0]!;
    assert.equal(information.characteristics.get('manufacturer')?.value, 'HomeKit 4k Chrisalvir1');
    assert.equal(information.characteristics.get('model')?.value, 'Fixture Fixture model');
    assert.equal(information.characteristics.get('serial')?.value, 'CAM-SERIAL-12345',
      'HomeKit serial number must use the camera serial when Camera.UI exposes it');
    assert.equal(information.characteristics.get('firmware')?.value, `${buildInfo.packageVersion} HAP Node 2.3.0`,
      'HomeKit firmware must expose the plugin version plus the clean upstream HAP Node version');

    const info = FakeAccessoryInfo.records.values().next().value as FakeAccessoryInfo;
    info.setPaired(true); accessory.emit('paired');
    assert.equal((await manager.snapshot())[0]!.paired, true);
    assert.equal(await manager.pairing('lab-camera'), undefined);
    assert.equal(await manager.pairingQr('lab-camera'), '');

    info.setPaired(false); accessory.emit('unpaired');
    const renewedPairing = await manager.pairing('lab-camera');
    assert.match(renewedPairing?.manualCode ?? '', /^\d{3}-\d{2}-\d{3}$/u);
    assert.notEqual(renewedPairing?.manualCode, firstManualCode, 'unpairing must rotate the manual setup code');
    assert.equal(accessory._setupURI, undefined, 'unpairing must invalidate the cached setup URI before the next QR read');
    assert.match(await manager.pairingQr('lab-camera'), /^data:image\/svg\+xml;base64,/u);
    await manager.setPtzEnabled('lab-camera', true);
    await manager.savePtzPreset('lab-camera', 0, 'Gate');
    fixture.setPosition({ pan: -0.7, tilt: 0.5, zoom: 0.8 });
    await manager.savePtzPreset('lab-camera', 1, 'Driveway');
    fixture.setPosition({ pan: 0.2, tilt: -0.1, zoom: 0.3 });
    await manager.setDefaultPtzPreset('lab-camera', 0);
    await manager.moveToDefaultPtzPreset('lab-camera');
    await manager.setPtzPresetIncludedInPatrol('lab-camera', 1, true);
    await manager.config.update('lab-camera', current => ({ ...current, patrolIntervalSeconds: 5 }));
    await manager.setPtzPatrolEnabled('lab-camera', true);
    assert.equal((await manager.ptzInfo('lab-camera'))?.patrolEnabled, true);
    assert.deepEqual(fixture.writes.at(-1), { property: 'position', value: { pan: 0.2, tilt: -0.1, zoom: 0.3 } });
    await new Promise(resolve => setTimeout(resolve, 5_100));
    assert.deepEqual(fixture.writes.at(-1), { property: 'position', value: { pan: -0.7, tilt: 0.5, zoom: 0.8 } });
    await assert.rejects(manager.moveToPtzPreset('lab-camera', 0), /Stop PTZ patrol/u);
    await assert.rejects(manager.moveToDefaultPtzPreset('lab-camera'), /Stop PTZ patrol/u);
    await manager.setPtzPatrolEnabled('lab-camera', false);
    assert.equal((await manager.ptzInfo('lab-camera'))?.patrolEnabled, false);
    assert.deepEqual(fixture.writes.slice(-2), [
      { property: 'velocity', value: { panSpeed: 0, tiltSpeed: 0, zoomSpeed: 0 } },
      { property: 'position', value: { pan: 0.2, tilt: -0.1, zoom: 0.3 } },
    ]);
    await manager.jogPtz('lab-camera', 0.05, -0.05, 0);
    await manager.stopPtz('lab-camera');
    assert.deepEqual(fixture.writes.map(write => write.property), ['position', 'position', 'position', 'velocity', 'position', 'relativeMove', 'velocity', 'velocity']);
    await assert.rejects(manager.savePtzPreset('lab-camera', 5, 'Out of range'), /slot/u);
    await manager.setPtzEnabled('lab-camera', false);
    await assert.rejects(manager.jogPtz('lab-camera', 0.05, 0, 0), /Enable PTZ/u);
    await manager.close(); await manager.close();
    assert.equal(accessory.cancelledSaves, 1, 'camera disposal cancels outstanding persistence retries exactly once');
    assert.equal(FakeAccessory.instances.at(-1)!.handlers.has('paired'), true);
  } finally { await t.close(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = []; }
});

test('assigned cameras auto-publish from the measured codec and explicit user stops prevent republication', async () => {
  const t = await temporary();
  FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  try {
    const fixture = hostFixture();
    const manager = new CameraAccessoryManager(fixture.host,
      { available: true, module: fakeHap } as unknown as InspectableHapAdapter,
      new IdentityStore(t.root), fixture.video, new Diagnostics(), t.root,
      async () => ({ binary: '/mock-only-ffmpeg', opus: true, aacLc: true, aacEld: true }));
    assert.equal(await manager.provisionIfNeeded('lab-camera'), true);
    const published = (await manager.snapshot())[0]!;
    assert.equal(published.published, true);
    assert.equal(published.sourceId, 'loopback-h264');
    assert.equal(published.videoMode, 'CLASSIC_H264');
    assert.equal((await manager.config.get('lab-camera')).exportEnabled, true);
    await manager.disable('lab-camera');
    assert.equal((await manager.config.get('lab-camera')).exportStoppedByUser, true);
    assert.equal(await manager.provisionIfNeeded('lab-camera'), false);
    assert.equal((await manager.snapshot())[0]!.published, false);
    await manager.close();
  } finally { await t.close(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = []; }
});

test('PTZ patrol ignores native Camera.UI preset names and reports missing default without inventing a target', async () => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  try {
    const fixture = hostFixture();
    const manager = new CameraAccessoryManager(fixture.host, { available: true, module: fakeHap } as unknown as InspectableHapAdapter,
      new IdentityStore(t.root), fixture.video, new Diagnostics(), t.root);
    await manager.setPtzEnabled('lab-camera', true);
    await manager.savePtzPreset('lab-camera', 0, 'Only saved position');
    await manager.config.update('lab-camera', current => ({ ...current, patrolEnabled: true }));
    await assert.rejects(manager.setPtzPatrolEnabled('lab-camera', false), /no saved default position/u);
    assert.equal((await manager.ptzInfo('lab-camera'))?.patrolEnabled, false);
    assert.deepEqual(fixture.writes, [{ property: 'velocity', value: { panSpeed: 0, tiltSpeed: 0, zoomSpeed: 0 } }]);
    await assert.rejects(manager.setPtzPatrolEnabled('lab-camera', true), /at least two saved PTZ positions/u);
    await manager.deletePtzPreset('lab-camera', 0);
    assert.equal((await manager.ptzInfo('lab-camera'))?.positions[0], null);
    await manager.close();
  } finally { await t.close(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = []; }
});

test('Camera detection events for person, vehicle, and visual triggers update HomeKit MotionDetected', async context => {
  const t = await temporary();
  FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  try {
    const fixture = hostFixture();
    const motionChanges = new Observable<{ property: string; value: unknown }>();
    const motion = { id: 'motion-lab', type: 'motion', displayName: 'Motion Sensor', assignedCameraIds: ['lab-camera'],
      capabilities: [], getValue: () => false, updateValue: async () => undefined, onPropertyChanged: motionChanges } as unknown as SensorLike;
    fixture.host.sensorsForCamera = (id: string) => id === 'lab-camera' ? [motion] : [];
    let updatedValue: unknown = undefined;
    class FakeMotionCameraController {
      motionService = {
        updateCharacteristic: (_char: unknown, val: unknown) => { updatedValue = val; },
      };
    }
    const customHap = {
      ...fakeHap,
      CameraController: FakeMotionCameraController,
    } as unknown as HapRuntimeModule;
    const adapter = { available: true, module: customHap } as unknown as InspectableHapAdapter;
    const manager = new CameraAccessoryManager(fixture.host, adapter, new IdentityStore(t.root), fixture.video, new Diagnostics(), t.root,
      async () => ({ binary: '/mock-only-ffmpeg', opus: true, aacLc: true, aacEld: true }));
    await manager.enable('lab-camera', 'loopback-h264');

    context.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    (fixture.camera as unknown as { onDetectionEvent: Observable<unknown> }).onDetectionEvent.emit({
      type: 'start',
      event: { id: 'evt-1', state: 'active', types: ['person', 'vehicle'] },
    });
    assert.equal(updatedValue, true, 'Person/vehicle detection must assert MotionDetected: true in HomeKit');
    context.mock.timers.tick(16_000);
    assert.equal(updatedValue, true, 'An active SDK event must not be cut off after an arbitrary 15 seconds');

    (fixture.camera as unknown as { onDetectionEvent: Observable<unknown> }).onDetectionEvent.emit({
      type: 'end',
      event: { id: 'evt-1', state: 'ended', types: ['person', 'vehicle'] },
    });
    assert.equal(updatedValue, false, 'Event end must restore MotionDetected: false');
    const events = (fixture.camera as unknown as { onDetectionEvent: Observable<unknown> }).onDetectionEvent;
    events.emit({ type: 'segment-start', event: { id: 'brief-car', segments: [{ detections: [{ label: 'car' }] }] } });
    events.emit({ type: 'end', event: { id: 'brief-car', state: 'ended' } });
    assert.equal(updatedValue, true, 'A same-tick vehicle event must not disappear before HAP sends it');
    context.mock.timers.tick(999);
    assert.equal(updatedValue, true);
    context.mock.timers.tick(1);
    assert.equal(updatedValue, false, 'The brief-event latch must release after one second');

    const reused = { id: 'reused', types: ['motion'] };
    events.emit({ type: 'segment-start', event: reused });
    context.mock.timers.tick(45_000);
    assert.equal(updatedValue, false);
    context.mock.timers.tick(500);
    events.emit({ type: 'segment-start', event: reused });
    assert.equal(updatedValue, true, 'New segment must survive the stale update cooldown');
    events.emit({ type: 'segment-end', event: reused });
    context.mock.timers.tick(1_000);
    assert.equal(updatedValue, false);

    const aggregate = { id: 'garage', types: ['motion'], triggers: [{ type: 'motion', lastSeen: 100 }] };
    events.emit({ type: 'segment-start', event: aggregate });
    context.mock.timers.tick(15_000);
    events.emit({ type: 'segment-end', event: { ...aggregate, segments: [{ lastSeen: 110 }] } });
    assert.equal(updatedValue, false);
    context.mock.timers.tick(1_000);
    events.emit({ type: 'update', event: { ...aggregate, types: ['person', 'animal', 'vehicle'], triggers: [] } });
    assert.equal(updatedValue, false, 'Historical categories alone cannot start a new segment');
    events.emit({ type: 'update', event: aggregate });
    assert.equal(updatedValue, false, 'Replayed trigger must not restart a closed segment');
    events.emit({ type: 'update', event: { ...aggregate, triggers: [
      { type: 'motion', lastSeen: 120, occurrences: [[90, 120]] },
    ] } });
    assert.equal(updatedValue, false, 'An extended trigger from before closure is not a new occurrence');
    events.emit({ type: 'update', event: { ...aggregate, triggers: [{ type: 'motion', lastSeen: 111 }] } });
    assert.equal(updatedValue, false, 'Fresh updates wait for 5s after a normal close');
    context.mock.timers.tick(4_000);
    events.emit({ type: 'update', event: { ...aggregate, triggers: [{ type: 'motion', lastSeen: 111 }] } });
    assert.equal(updatedValue, true, 'Fresh motion on the same aggregate is accepted after 5s');
    events.emit({ type: 'end', event: aggregate });
    context.mock.timers.tick(1_000);
    assert.equal(updatedValue, false);

    // Simulate an update-only camera that keeps one ID for the entire evening.
    const persistent = { id: 'persistent', types: ['motion'] };
    events.emit({ type: 'start', event: persistent });
    context.mock.timers.tick(45_000);
    assert.equal(updatedValue, false);
    const release = Date.now();
    const update = (start: number, last: number) => events.emit({ type: 'update',
      event: { ...persistent, triggers: [{ type: 'motion', firstSeen: release - 45_000,
        lastSeen: last, occurrences: [[start, last]] }] } });
    context.mock.timers.tick(500);
    update(release - 45_000, Date.now());
    assert.equal(updatedValue, false, 'Extending a continuous occurrence must not reopen motion');
    update(Date.now(), Date.now());
    assert.equal(updatedValue, false, 'Update-only fresh cues wait 5s so Apple TV can close HDS slots');
    context.mock.timers.tick(4_500);
    update(Date.now(), Date.now());
    assert.equal(updatedValue, true, 'A new occurrence after the 5s cooldown must reopen motion');
    context.mock.timers.tick(45_000);
    update(release + 500, release + 500);
    assert.equal(updatedValue, false, 'Old SDK messages cannot replay an accepted burst');
    context.mock.timers.tick(5_000);
    events.emit({ type: 'segment-update', event: { ...persistent, segments: [{
      firstSeen: Date.now(), detections: [{ label: 'car', moving: false }] }] } });
    assert.equal(updatedValue, true, 'New segment can arrive without a segment-start message after 5s');
    // Static continuous segment (e.g. parked car): new classified attribute wakes motion after 30s cooldown.
    const staticSegStart = Date.now();
    const parked = {
      id: 'parked',
      segmentIndex: 3,
      segments: [{
        firstSeen: staticSegStart,
        detections: [{ label: 'vehicle', maxCount: 6, moving: false }],
        attributes: [{ type: 'clip', label: 'vehicle' }],
      }],
    };
    events.emit({ type: 'segment-start', event: parked });
    context.mock.timers.tick(45_000);
    assert.equal(updatedValue, false);
    const parkedWithNewAttr = {
      ...parked,
      segments: [{
        firstSeen: staticSegStart,
        detections: [{ label: 'vehicle', maxCount: 6, moving: false }],
        attributes: [{ type: 'clip', label: 'vehicle' }, { type: 'clip', label: 'person' }],
      }],
    };
    context.mock.timers.tick(5_000);
    events.emit({ type: 'segment-update', event: parkedWithNewAttr });
    assert.equal(updatedValue, false, 'Attribute-only signature change must respect 30s stale cooldown');
    context.mock.timers.tick(25_000);
    events.emit({ type: 'segment-update', event: parkedWithNewAttr });
    assert.equal(updatedValue, true, 'New attribute on a continuous static segment must rearm after 30s');
    events.emit({ type: 'end', event: parked });
    events.emit({ type: 'end', event: persistent });
    context.mock.timers.tick(1_000);
    assert.equal(updatedValue, false);

    let hostMotionActive = true;
    (motion as unknown as { getValue: () => boolean }).getValue = () => hostMotionActive;
    motionChanges.emit({ property: 'detected', value: true });
    context.mock.timers.tick(45_000);
    assert.equal(updatedValue, true, 'Host motion must keep recording at 45 seconds');
    context.mock.timers.tick(15_000);
    assert.equal(updatedValue, false, 'Stuck host motion sensor must release after 60s so new edges can trigger');
    hostMotionActive = false;
    motionChanges.emit({ property: 'detected', value: false });

    const longEvent = { id: 'continuing-detection', types: ['person', 'vehicle', 'animal'], segments: [{ detections: [{ label: 'vehicle', maxCount: 2, moving: false }] }] };
    events.emit({ type: 'start', event: longEvent });
    hostMotionActive = false;
    motionChanges.emit({ property: 'detected', value: false });
    context.mock.timers.tick(44_000);
    assert.equal(updatedValue, true, 'An active visual event must keep recording after the sensor clears');
    context.mock.timers.tick(1_000);
    assert.equal(updatedValue, false, 'Continuous static events must release after 45s so HomeKit can detect new motion edges');
    events.emit({ type: 'segment-update', event: longEvent });
    assert.equal(updatedValue, false, 'Static segment heartbeats with identical counts must not re-trigger MotionDetected');
    context.mock.timers.tick(1_500);
    events.emit({ type: 'segment-update', event: { ...longEvent, segments: [{ detections: [{ label: 'vehicle', maxCount: 2, moving: false }, { label: 'person', maxCount: 1, moving: false }] }] } });
    assert.equal(updatedValue, false, 'Static signature jitter must respect the 30s non-moving cooldown');
    context.mock.timers.tick(28_500);
    events.emit({ type: 'segment-update', event: { ...longEvent, segments: [{ detections: [{ label: 'vehicle', maxCount: 2, moving: false }, { label: 'person', maxCount: 1, moving: false }] }] } });
    assert.equal(updatedValue, true, 'A newly born object changing segment signature must re-trigger MotionDetected after the 30s cooldown');
    context.mock.timers.tick(45_000);
    assert.equal(updatedValue, false);
    const movingUpdate = { ...longEvent, segments: [{ detections: [{ label: 'vehicle', maxCount: 2, moving: false }, { label: 'person', maxCount: 1, moving: true }] }] };
    context.mock.timers.tick(1_500);
    events.emit({ type: 'segment-update', event: movingUpdate });
    assert.equal(updatedValue, false, 'Update-based movement transition must not rearm at 1.5s before the 5s HomeKit OFF cooldown');
    context.mock.timers.tick(3_499);
    events.emit({ type: 'segment-update', event: movingUpdate });
    assert.equal(updatedValue, false, 'Update-based movement transition must remain held at 4,999ms');
    context.mock.timers.tick(1);
    events.emit({ type: 'segment-update', event: movingUpdate });
    assert.equal(updatedValue, true, 'SDK false -> true movement transition rearms MotionDetected once 5,000ms have elapsed');
    context.mock.timers.tick(45_000);
    assert.equal(updatedValue, false, 'Re-armed continuous segment must expire again after 45s');
    context.mock.timers.tick(5_000);
    events.emit({ type: 'segment-update', event: movingUpdate });
    assert.equal(updatedValue, false, 'Persistent moving=true without a new transition or cue must not rearm indefinitely');
    events.emit({ type: 'end', event: { ...longEvent, state: 'ended' } });
    context.mock.timers.tick(1_000);
    assert.equal(updatedValue, false, 'Recording can finish when all motion sources clear');

    await manager.close();
  } finally { await t.close(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = []; }
});

test('entities discovered after accessory publication are added to its existing HomeKit accessory', async () => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  try {
    const fixture = hostFixture();
    let sensors: SensorLike[] = [];
    fixture.host.sensorsForCamera = (id: string) => id === 'lab-camera' ? sensors : [];
    const diagnostics = new Diagnostics();
    const manager = new CameraAccessoryManager(fixture.host,
      { available: true, module: fakeHap } as unknown as InspectableHapAdapter,
      new IdentityStore(t.root), fixture.video, diagnostics, t.root,
      async () => ({ binary: '/mock-only-ffmpeg', opus: true, aacLc: true, aacEld: true }));
    await manager.enable('lab-camera', 'loopback-h264');
    const accessory = FakeAccessory.instances.at(-1)!;
    const before = accessory.services.length;
    const changes = new Observable<{ property: string; value: unknown }>();
    sensors = [{ id: 'late-light', type: 'light', displayName: 'Late light', assignedCameraIds: ['lab-camera'],
      capabilities: ['brightness'], getValue: (property: string) => property === 'on' ? false : property === 'brightness' ? 25 : undefined,
      updateValue: async () => undefined, onPropertyChanged: changes } as unknown as SensorLike];
    await manager.sensorsChanged();
    assert.ok(accessory.services.length > before, `late-discovered Camera.UI light should create a HomeKit service: ${JSON.stringify(diagnostics.snapshot())}`);
    assert.deepEqual((await manager.snapshot())[0]?.entities.map(entity => entity.id), ['late-light']);
    const serviceCount = accessory.services.length;
    await manager.sensorsChanged();
    assert.equal(accessory.services.length, serviceCount, 'repeated sensor notifications must not duplicate HomeKit services');
    await manager.close();
  } finally { await t.close(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = []; }
});

test('HomeKit export refuses a manually selected mode that conflicts with the measured codec', async () => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  try {
    const fixture = hostFixture();
    const manager = new CameraAccessoryManager(fixture.host,
      { available: true, module: fakeHap } as unknown as InspectableHapAdapter,
      new IdentityStore(t.root), fixture.video, new Diagnostics(), t.root,
      async () => ({ binary: '/mock-only-ffmpeg', opus: true, aacLc: true, aacEld: true }));
    await assert.rejects(manager.enable('lab-camera', 'loopback-h264', 'HKSV3_LOCAL_HEVC'), /conflicts with the confirmed source codec/u);
    assert.equal((await manager.config.get('lab-camera')).exportEnabled, false);
    assert.equal(FakeAccessory.instances.length, 0);
    await manager.close();
  } finally { await t.close(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = []; }
});


test('publication recovery keeps retrying after a long outage and stops on explicit disable', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let attempts = 0; let stopped = false;
  const internals = CameraAccessoryManager.prototype as unknown as {
    schedulePublicationRetry(id: string, source: string): void;
  };
  const state = {
    closed: false, publicationRetryTimers: new Map(), publicationAttempts: new Map(),
    config: { get: async () => ({ exportStoppedByUser: stopped }) }, live: new Map(),
    host: { cameraDevice: () => ({}) }, diagnostics: { error() {} },
    enable: async () => { attempts++; throw new Error('camera offline'); },
    schedulePublicationRetry(id: string, source: string) { internals.schedulePublicationRetry.call(state, id, source); },
  };
  state.schedulePublicationRetry('camera', 'main');
  for (let i = 0; i < 9; i++) {
    context.mock.timers.tick(60_000); await new Promise<void>(resolve => setImmediate(resolve));
  }
  assert.equal(attempts, 9, 'Recovery must not stop after six failed attempts');
  stopped = true;
  context.mock.timers.tick(60_000); await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(attempts, 9); assert.equal(state.publicationRetryTimers.size, 0);
});

test('a confirmed resolution change rebuilds the media graph while retaining pairing and identity', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const f = storageManagerFixture(t.root);
  try {
    await f.manager.enable('lab-camera', 'loopback-h264');
    const original = FakeAccessory.instances.at(-1)!;
    const records = [...FakeAccessoryInfo.records.entries()];
    records[0]![1].setPaired(true);
    const pin = records[0]![1].pincode;
    const inspect = f.video.inspectCamera.bind(f.video);
    context.mock.method(f.video, 'inspectCamera', async (...args: Parameters<typeof inspect>) => {
      const values = await inspect(...args);
      return values.map(value => ({ ...value, width: { ...value.width!, value: 640 }, height: { ...value.height!, value: 360 } }));
    });
    await (f.manager as unknown as { reconcileSourceMedia(id: string): Promise<void> }).reconcileSourceMedia('lab-camera');
    const current = FakeAccessory.instances.at(-1)!;
    assert.notEqual(current, original); assert.equal(original.unpublished, 1);
    assert.equal(original.flushedSaves, 1, 'save current HomeKit settings before replacing the controller');
    assert.equal(current.UUID, original.UUID);
    assert.equal(FakeAccessoryInfo.records.size, 1);
    assert.equal(records[0]![1].pincode, pin); assert.equal(records[0]![1].paired(), true);
    const status = (await f.manager.snapshot())[0]!;
    assert.equal(status.published, true); assert.equal(status.width, 640); assert.equal(status.height, 360);
  } finally { context.mock.restoreAll(); await f.manager.close(); await t.close(); FakeAccessoryInfo.records.clear(); }
});

test('a user stop during an automatic recovery probe prevents later republication', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const f = storageManagerFixture(t.root);
  try {
    await f.manager.enable('lab-camera', 'loopback-h264');
    const original = FakeAccessory.instances.at(-1)!;
    const inspect = f.video.inspectCamera.bind(f.video);
    let release!: () => void; let notify!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { notify = resolve; });
    context.mock.method(f.video, 'inspectCamera', async (...args: Parameters<typeof inspect>) => {
      notify(); await gate; return await inspect(...args);
    });
    const recovery = f.manager.enable('lab-camera', 'loopback-h264', undefined, true);
    await started;
    await f.manager.disable('lab-camera');
    release(); await recovery;
    assert.equal(original.unpublished, 1); assert.equal(FakeAccessory.instances.length, 1);
    assert.equal((await f.manager.config.get('lab-camera')).exportStoppedByUser, true);
    assert.equal((await f.manager.snapshot())[0]!.published, false);
  } finally { context.mock.restoreAll(); await f.manager.close(); await t.close(); FakeAccessoryInfo.records.clear(); }
});

test('one camera failing at startup does not prevent the remaining cameras from recovering', async () => {
  const started: string[] = [];
  const state = {
    host: { snapshot: () => [{ id: 'offline' }, { id: 'h264' }, { id: 'hevc' }] },
    cameraAvailable: async (id: string) => { started.push(id); if (id === 'offline') throw new Error('not ready'); },
    scheduleProvisionRetry() {},
    config: { get: async () => ({ patrolEnabled: false }) }, diagnostics: { error() {} },
  };
  await CameraAccessoryManager.prototype.start.call(state as unknown as CameraAccessoryManager);
  assert.deepEqual(started, ['offline', 'h264', 'hevc']);
});

test('publication retry survives transient configuration read errors and then respects a user stop', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let reads = 0; let publications = 0;
  const retry = (CameraAccessoryManager.prototype as unknown as { schedulePublicationRetry(id: string, source: string): void }).schedulePublicationRetry;
  const state = {
    closed: false, publicationRetryTimers: new Map(), publicationAttempts: new Map(), live: new Map(),
    config: { get: async () => { reads++; if (reads <= 2) throw new Error('transient read error'); return { exportStoppedByUser: true }; } },
    host: { cameraDevice: () => ({}) }, enable: async () => { publications++; }, diagnostics: { error() {} },
    schedulePublicationRetry(id: string, source: string) { retry.call(state, id, source); },
  };
  state.schedulePublicationRetry('camera', 'main');
  for (let i = 0; i < 3; i++) { context.mock.timers.tick(60_000); await new Promise<void>(resolve => setImmediate(resolve)); }
  assert.equal(reads, 3); assert.equal(publications, 0); assert.equal(state.publicationRetryTimers.size, 0);
});

test('patrol recovery storage errors on one camera do not interrupt the remaining startup', async () => {
  const started: string[] = [];
  const state = {
    host: { snapshot: () => [{ id: 'patrol' }, { id: 'other' }] }, cameraAvailable: async (id: string) => { started.push(id); },
    config: { get: async (id: string) => ({ patrolEnabled: id === 'patrol' }), update: async () => { throw new Error('disk unavailable'); } },
    setPtzPatrolEnabled: async () => { throw new Error('not ready'); }, diagnostics: { error() {} },
  };
  await CameraAccessoryManager.prototype.start.call(state as unknown as CameraAccessoryManager);
  assert.deepEqual(started, ['patrol', 'other']);
});

test('an unknown-codec recovery result cannot overwrite a stop saved after its configuration read', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const f = storageManagerFixture(t.root);
  let release!: () => void;
  try {
    await f.manager.enable('lab-camera', 'loopback-h264');
    Object.assign(f.camera.sources[0]!, { videoCodec: undefined });
    context.mock.method(f.video, 'inspectCamera', async () => []);
    const get = f.manager.config.get.bind(f.manager.config); let reads = 0; let notify!: () => void;
    const checkpoint = new Promise<void>(resolve => { notify = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    context.mock.method(f.manager.config, 'get', async (id: string) => {
      const config = await get(id);
      if (++reads === 1) { notify(); await gate; }
      return config;
    });
    const recovery = f.manager.enable('lab-camera', 'loopback-h264', undefined, true);
    await checkpoint; await f.manager.disable('lab-camera'); release(); await recovery;
    assert.equal((await get('lab-camera')).exportStoppedByUser, true);
    assert.equal((f.manager as unknown as { publicationRetryTimers: Map<string, unknown> }).publicationRetryTimers.size, 0);
  } finally { release?.(); context.mock.restoreAll(); await f.manager.close(); await t.close(); FakeAccessoryInfo.records.clear(); }
});


test('an unavailable probe cannot rebuild a working accessory from declared metadata', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const f = storageManagerFixture(t.root);
  try {
    await f.manager.enable('lab-camera', 'loopback-h264');
    const original = FakeAccessory.instances.at(-1)!;
    context.mock.method(f.video, 'inspectCamera', async () => [{ sourceId: 'loopback-h264', probeStatus: 'UNAVAILABLE',
      codec: { value: 'HEVC', provenance: 'DECLARED', observedAt: new Date().toISOString() } }]);
    await (f.manager as unknown as { reconcileSourceMedia(id: string): Promise<void> }).reconcileSourceMedia('lab-camera');
    assert.equal(original.unpublished, 0);
    assert.equal(FakeAccessory.instances.at(-1), original);
  } finally { context.mock.restoreAll(); await f.manager.close(); await t.close(); FakeAccessoryInfo.records.clear(); }
});

test('paired camera blocks controller mode switches via enable and locks its H.264 recording resolution across FPS jitter', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const f = storageManagerFixture(t.root);
  try {
    await f.manager.enable('lab-camera', 'loopback-h264');
    const original = FakeAccessory.instances.at(-1)!;
    const record = FakeAccessoryInfo.records.values().next().value as FakeAccessoryInfo;
    record.setPaired(true);
    const savedBefore = await f.manager.config.get('lab-camera');
    assert.deepEqual(savedBefore.recordingResolution, [1280, 720, 30]);

    // Retrying publication on an already-satisfied paired live camera must not tear it down.
    await f.manager.enable('lab-camera', 'loopback-h264', undefined, true);
    assert.equal(original.unpublished, 0);
    assert.equal(FakeAccessory.instances.at(-1), original);

    // Switching a paired H.264 camera to an HEVC source must be rejected without unpublishing.
    const hevcSource = { ...f.camera.sources[0], _id: 'hevc-source', videoCodec: 'HEVC' } as unknown as CameraDeviceSource;
    f.camera.sources.push(hevcSource);
    f.host.cameraSource = (id, sourceId) => id === f.camera.id ? f.camera.sources.find(source => source._id === sourceId) : undefined;
    const inspect = f.video.inspectCamera.bind(f.video);
    context.mock.method(f.video, 'inspectCamera', async (cameraId: string, options: { probeSourceId: string }) => {
      if (options.probeSourceId === 'hevc-source') {
        return [{ sourceId: 'hevc-source', role: 'DEFAULT', codec: { value: 'HEVC', provenance: 'PROBED' },
          width: { value: 2560, provenance: 'PROBED' }, height: { value: 1440, provenance: 'PROBED' },
          fps: { value: 20, provenance: 'PROBED' }, inspectedAt: new Date().toISOString(), probeStatus: 'AVAILABLE', warnings: [] }];
      }
      const values = await inspect(cameraId, options);
      return values.map(value => ({ ...value, width: { ...value.width!, value: 1920 },
        height: { ...value.height!, value: 1080 }, fps: { ...value.fps!, value: 15 } }));
    });

    await assert.rejects(f.manager.enable('lab-camera', 'hevc-source'), /emparejada en Apple Home/u);
    assert.equal(original.unpublished, 0, 'blocked mode switch must leave paired accessory running');
    assert.equal((await f.manager.config.get('lab-camera')).videoMode, 'CLASSIC_H264');
    assert.equal((await f.manager.config.get('lab-camera')).sourceId, 'loopback-h264');

    // A normal H.264 repair/re-publish with different FPS/dimensions keeps the locked recordingResolution.
    await f.manager.enable('lab-camera', 'loopback-h264');
    assert.deepEqual((await f.manager.config.get('lab-camera')).recordingResolution, [1280, 720, 30]);
    assert.equal(FakeAccessory.instances.at(-1)!.UUID, original.UUID);
  } finally { context.mock.restoreAll(); await f.manager.close(); await t.close(); FakeAccessoryInfo.records.clear(); }
});

test('paired camera publishes from persisted verified profile after outage even if exportEnabled was cleared and probe is offline', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const f1 = storageManagerFixture(t.root);
  let f2: ReturnType<typeof storageManagerFixture> | undefined;
  try {
    await f1.manager.enable('lab-camera', 'loopback-h264');
    const [record] = [...FakeAccessoryInfo.records.values()];
    record!.setPaired(true);
    // Simulate prior v0.7.2 outage state where exportEnabled was cleared to false while not stopped by user.
    await f1.manager.config.update('lab-camera', current => ({ ...current, exportEnabled: false, exportStoppedByUser: false }));
    await f1.manager.close();

    FakeAccessory.instances = [];
    f2 = storageManagerFixture(t.root);
    let cameraOnline = false;
    const inspect = f2.video.inspectCamera.bind(f2.video);
    context.mock.method(f2.video, 'inspectCamera', async (...args: Parameters<typeof inspect>) => {
      if (!cameraOnline) return [{ sourceId: args[1]?.probeSourceId ?? 'loopback-h264', role: 'DEFAULT', inspectedAt: new Date().toISOString(), probeStatus: 'UNAVAILABLE', warnings: [] }];
      return await inspect(...args);
    });

    await f2.manager.start();
    const afterBoot = (await f2.manager.snapshot())[0]!;
    assert.equal(afterBoot.published, true, 'paired camera must stay published in HomeKit while booting');
    assert.equal(afterBoot.paired, true);
    assert.equal((await f2.manager.config.get('lab-camera')).exportEnabled, true);
    const bootAccessory = FakeAccessory.instances.at(-1)!;

    // Once camera comes online with matching H.264 profile, reconcile confirms in place without unpublishing.
    cameraOnline = true;
    await (f2.manager as unknown as { reconcileSourceMedia(id: string): Promise<void> }).reconcileSourceMedia('lab-camera');
    assert.equal(bootAccessory.unpublished, 0);
    assert.equal((await f2.manager.snapshot())[0]!.published, true);
  } finally {
    context.mock.restoreAll();
    await f1.manager.close();
    if (f2) await f2.manager.close();
    await t.close();
    FakeAccessoryInfo.records.clear();
  }
});

test('transient recovery failure preserves previously enabled exportEnabled state on disk', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const f = storageManagerFixture(t.root);
  try {
    await f.manager.enable('lab-camera', 'loopback-h264');
    assert.equal((await f.manager.config.get('lab-camera')).exportEnabled, true);
    context.mock.method(f.video, 'inspectCamera', async () => [{ sourceId: 'loopback-h264', role: 'DEFAULT', inspectedAt: new Date().toISOString(), probeStatus: 'UNAVAILABLE', warnings: [] }]);
    await assert.rejects(f.manager.enable('lab-camera', 'loopback-h264', undefined, true), /could not confirm/u);
    assert.equal((await f.manager.config.get('lab-camera')).exportEnabled, true);
  } finally { context.mock.restoreAll(); await f.manager.close(); await t.close(); FakeAccessoryInfo.records.clear(); }
});

test('startup bounds concurrent probes to two host probes so multi-camera recovery never hits probe capacity errors', async () => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const diagnostics = new Diagnostics();
  const identities = new IdentityStore(t.root);
  let inFlight = 0; let peakInFlight = 0;
  const cameras = [0, 1, 2, 3].map(i => {
    const src = { _id: `src-${i}`, name: `Source ${i}`, videoCodec: 'H264',
      generateRTSPUrl: () => `rtsp://127.0.0.1:18554/cam-${i}`, createRtpSession: () => ({}) } as unknown as CameraDeviceSource;
    return { id: `cam-${i}`, name: `Camera ${i}`, info: { manufacturer: 'Fixture', model: 'Model', serialNumber: `SER-${i}` },
      sources: [src], streamSource: src, onPropertyChange: () => new Observable(), onDetectionEvent: new Observable() } as unknown as CameraDevice;
  });
  const host = {
    snapshot: () => cameras.map(c => ({ id: c.id, name: c.name })),
    cameraDevice: (id: string) => cameras.find(c => c.id === id),
    cameraSource: (id: string, sid: string) => cameras.find(c => c.id === id)?.sources.find(s => s._id === sid),
    sensorsForCamera: () => [],
  } as unknown as CameraUiAdapter;
  const video = {
    inspectCamera: async (_cameraId: string, options: { probeSourceId: string }) => {
      inFlight++; peakInFlight = Math.max(peakInFlight, inFlight);
      if (inFlight > 2) throw new Error('Video probe capacity reached');
      await new Promise(resolve => setTimeout(resolve, 15));
      inFlight--;
      return [{ sourceId: options.probeSourceId, role: 'DEFAULT',
        codec: { value: 'H264', provenance: 'PROBED' }, width: { value: 1280, provenance: 'PROBED' },
        height: { value: 720, provenance: 'PROBED' }, fps: { value: 30, provenance: 'PROBED' },
        inspectedAt: new Date().toISOString(), probeStatus: 'AVAILABLE', warnings: [] }];
    },
  } as unknown as NativeVideoEngine;
  const manager = new CameraAccessoryManager(host,
    { available: true, module: fakeHap } as unknown as InspectableHapAdapter,
    identities, video, diagnostics, t.root,
    async () => ({ binary: '/mock-only-ffmpeg', opus: true, aacLc: true, aacEld: true }));
  try {
    for (const c of cameras) {
      await manager.config.update(c.id, current => ({ ...current, sourceId: `src-${c.id.split('-')[1]}`, videoMode: 'CLASSIC_H264', exportEnabled: true }));
    }
    await manager.start();
    const statuses = await manager.snapshot();
    assert.equal(statuses.filter(s => s.published).length, 4);
    assert.equal(peakInFlight <= 2, true, `expected peak concurrent probes <= 2, got ${peakInFlight}`);
  } finally { await manager.close(); await t.close(); FakeAccessoryInfo.records.clear(); }
});

test('paired camera retains persisted videoMode during startup publish even if host source declares conflicting codec', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const f1 = storageManagerFixture(t.root);
  let f2: ReturnType<typeof storageManagerFixture> | undefined;
  try {
    await f1.manager.enable('lab-camera', 'loopback-h264');
    const [record] = [...FakeAccessoryInfo.records.values()];
    record!.setPaired(true);
    // Simulate a Ring camera paired as HKSV3_LOCAL_HEVC whose host declaration reports H264 before live probe settles.
    await f1.manager.config.update('lab-camera', current => ({ ...current, videoMode: 'HKSV3_LOCAL_HEVC', recordingResolution: [1920, 1080, 20] }));
    await f1.manager.close();

    FakeAccessory.instances = [];
    f2 = storageManagerFixture(t.root);
    (f2.camera.sources[0] as { videoCodec?: string }).videoCodec = 'H264';
    context.mock.method(f2.video, 'inspectCamera', async (_id: string, opts: { probeSourceId: string; refresh?: boolean }) => [{
      sourceId: opts.probeSourceId, role: 'DEFAULT', inspectedAt: new Date().toISOString(),
      probeStatus: 'UNAVAILABLE', warnings: [],
    }]);
    await f2.manager.start();
    assert.equal((await f2.manager.config.get('lab-camera')).videoMode, 'HKSV3_LOCAL_HEVC');
  } finally {
    context.mock.restoreAll();
    await f1.manager.close();
    if (f2) await f2.manager.close();
    await t.close();
    FakeAccessoryInfo.records.clear();
  }
});

test('native disabled by default, relative PTZ preserved and stalled velocity stopped on deadline', async () => {
  const t = await temporary();
  const f = hostFixture();
  const manager = new CameraAccessoryManager(f.host, { available: true, module: fakeHap } as unknown as InspectableHapAdapter,
    new IdentityStore(t.root), f.video, new Diagnostics(), t.root);
  try {
    assert.ok(!(await manager.config.get(f.camera.id)).nativePtz);
    await manager.setPtzEnabled(f.camera.id, true);
    Object.assign(f.ptz, { connected: true, capabilities: ['pan','relativeMove'] });
    await manager.movePtzRelative(f.camera.id, 0.1, 0, 0);
    assert.equal(f.writes.at(-1)?.property, 'relativeMove');
    await manager.configureNative(f.camera.id, false, '{"sensorId":"ptz-lab","pan":[-60,60],"feedback":true}');
    await assert.rejects(manager.configureNative(f.camera.id, true));
    const speeds: number[] = [];
    Object.assign(f.ptz, { capabilities: ['pan','velocityControl'],
      updateValue: async (_key: string, v: { panSpeed: number }) => {
        speeds.push(v.panSpeed);
        if (v.panSpeed) await new Promise(() => {});
      } });
    await assert.rejects(manager.jogPtz(f.camera.id, 0.2, 0, 0), /timeout/u);
    assert.deepEqual(speeds, [0.2, 0]);
  } finally { await manager.close(); await t.close(); }
});

test('host motion sensors expire per-sensor after 60s despite positive heartbeats and isolate overlapping sensors', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  try {
    const fixture = hostFixture();
    const hapEdges: boolean[] = [];
    class FakeMotionCameraController {
      motionService = {
        updateCharacteristic: (_char: unknown, val: unknown) => { hapEdges.push(Boolean(val)); },
      };
    }
    let valA = false;
    let valB = false;
    const changesA = new Observable<{ property: string; value: unknown }>();
    const changesB = new Observable<{ property: string; value: unknown }>();
    const sensorA = { id: 'onvif-a', type: 'motion', displayName: 'ONVIF A', assignedCameraIds: ['lab-camera'],
      capabilities: [], getValue: (p: string) => p === 'detected' ? valA : undefined,
      updateValue: async () => undefined, onPropertyChanged: changesA } as unknown as SensorLike;
    const sensorB = { id: 'onvif-b', type: 'motion', displayName: 'ONVIF B', assignedCameraIds: ['lab-camera'],
      capabilities: [], getValue: (p: string) => p === 'detected' ? valB : undefined,
      updateValue: async () => undefined, onPropertyChanged: changesB } as unknown as SensorLike;
    let activeSensors: SensorLike[] = [sensorA, sensorB];
    fixture.host.sensorsForCamera = (id: string) => id === 'lab-camera' ? activeSensors : [];

    context.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const manager = new CameraAccessoryManager(
      fixture.host,
      { available: true, module: { ...fakeHap, CameraController: FakeMotionCameraController } as unknown as HapRuntimeModule } as unknown as InspectableHapAdapter,
      new IdentityStore(t.root), fixture.video, new Diagnostics(), t.root,
      async () => ({ binary: '/mock-only-ffmpeg', opus: true, aacLc: true, aacEld: true }),
    );
    await manager.enable('lab-camera', 'loopback-h264');
    assert.deepEqual(hapEdges, [false], 'Initial idle sensors emit a single false baseline');

    // Sensor A activates at t=0 and emits repeated positive heartbeats every 5s.
    valA = true;
    changesA.emit({ property: 'detected', value: true });
    assert.deepEqual(hapEdges, [false, true]);
    for (let elapsed = 5_000; elapsed < 60_000; elapsed += 5_000) {
      context.mock.timers.tick(5_000);
      changesA.emit({ property: 'detected', value: true });
      assert.equal(hapEdges.at(-1), true, `Sensor A must remain active before 60s (at ${elapsed}ms)`);
    }
    // At exactly 60s from activation, Sensor A expires despite the heartbeats.
    context.mock.timers.tick(5_000);
    assert.deepEqual(hapEdges, [false, true, false], 'Sensor A must release at 60s from real activation');

    // Further positive heartbeats from Sensor A must not clear its stale state.
    context.mock.timers.tick(5_000);
    changesA.emit({ property: 'detected', value: true });
    context.mock.timers.tick(10_000);
    changesA.emit({ property: 'detected', value: true });
    assert.deepEqual(hapEdges, [false, true, false], 'Positive heartbeats on an expired sensor must not re-trigger HAP');

    // Sensor B activates independently while Sensor A is still stuck stale.
    valB = true;
    changesB.emit({ property: 'detected', value: true });
    assert.deepEqual(hapEdges, [false, true, false, true], 'A second sensor activation must contribute independently');
    context.mock.timers.tick(10_000);

    // Sensor B returning to false must NOT reactivate stale Sensor A.
    valB = false;
    changesB.emit({ property: 'detected', value: false });
    assert.deepEqual(hapEdges, [false, true, false, true, false], 'Sensor B clearing must not revive stale Sensor A');

    // An independent visual event still activates and releases cleanly while Sensor A remains stale.
    const events = (fixture.camera as unknown as { onDetectionEvent: Observable<unknown> }).onDetectionEvent;
    events.emit({ type: 'start', event: { id: 'vis-overlap', types: ['person'] } });
    assert.equal(hapEdges.at(-1), true);
    context.mock.timers.tick(2_000);
    events.emit({ type: 'end', event: { id: 'vis-overlap', state: 'ended' } });
    assert.equal(hapEdges.at(-1), false);

    // Real false -> true transition on Sensor A rearms it for a fresh 60s window.
    valA = false;
    changesA.emit({ property: 'detected', value: false });
    assert.equal(hapEdges.at(-1), false);
    context.mock.timers.tick(1_000);
    valA = true;
    changesA.emit({ property: 'detected', value: true });
    assert.deepEqual(hapEdges, [false, true, false, true, false, true, false, true], 'Real false -> true on Sensor A must rearm');

    // Unassigning an active sensor via sensorsChanged clears its state and releases HomeKit motion.
    context.mock.timers.tick(2_000);
    activeSensors = [sensorB];
    await manager.sensorsChanged();
    assert.equal(hapEdges.at(-1), false, 'Unassigning active Sensor A must release motion');

    // Re-activate Sensor B, close manager with 60s timer pending, and verify no post-close callback fires.
    valB = true;
    changesB.emit({ property: 'detected', value: true });
    assert.equal(hapEdges.at(-1), true);
    const edgeCountBeforeClose = hapEdges.length;
    await manager.close();
    context.mock.timers.tick(120_000);
    changesB.emit({ property: 'detected', value: false });
    assert.equal(hapEdges.length, edgeCountBeforeClose, 'Disposed accessory must cancel pending sensor timers and ignore callbacks');
  } finally { await t.close(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = []; }
});

test('visual update rearm enforces 5s from observable HomeKit OFF edge, preserves cooldown cues, and ignores noise/late aggregates', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  try {
    const fixture = hostFixture();
    const hapEdges: Array<{ at: number; active: boolean }> = [];
    class FakeMotionCameraController {
      motionService = {
        updateCharacteristic: (_char: unknown, val: unknown) => { hapEdges.push({ at: Date.now(), active: Boolean(val) }); },
      };
    }
    let hostVal = false;
    const hostChanges = new Observable<{ property: string; value: unknown }>();
    const hostSensor = { id: 'host-motion', type: 'motion', displayName: 'Host Motion', assignedCameraIds: ['lab-camera'],
      capabilities: [], getValue: (p: string) => p === 'detected' ? hostVal : undefined,
      updateValue: async () => undefined, onPropertyChanged: hostChanges } as unknown as SensorLike;
    fixture.host.sensorsForCamera = (id: string) => id === 'lab-camera' ? [hostSensor] : [];

    context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    const manager = new CameraAccessoryManager(
      fixture.host,
      { available: true, module: { ...fakeHap, CameraController: FakeMotionCameraController } as unknown as HapRuntimeModule } as unknown as InspectableHapAdapter,
      new IdentityStore(t.root), fixture.video, new Diagnostics(), t.root,
      async () => ({ binary: '/mock-only-ffmpeg', opus: true, aacLc: true, aacEld: true }),
    );
    await manager.enable('lab-camera', 'loopback-h264');
    const events = (fixture.camera as unknown as { onDetectionEvent: Observable<unknown> }).onDetectionEvent;

    // 1) Event A expires at +45s while host sensor stays active until +48s:
    //    update-based rearm must measure 5,000ms from the HomeKit OFF edge (+48s -> +53s), not +45s -> +50s.
    events.emit({ type: 'start', event: { id: 'overlap-evt', types: ['motion'] } });
    context.mock.timers.tick(10_000);
    hostVal = true;
    hostChanges.emit({ property: 'detected', value: true });
    context.mock.timers.tick(35_000); // t = +45s: overlap-evt expires, but hostSensor keeps HomeKit ON
    assert.equal(hapEdges.at(-1)?.active, true);
    context.mock.timers.tick(3_000); // t = +48s: hostSensor clears -> observable HomeKit OFF edge!
    hostVal = false;
    hostChanges.emit({ property: 'detected', value: false });
    assert.equal(hapEdges.at(-1)?.active, false);

    // Valid resumed-trigger observation arrives at +51.5s (+3.5s after HomeKit OFF, +6.5s after staleAt):
    // must be held at +51.5s and +52.999s, and NOT lost when +53.0s arrives!
    context.mock.timers.tick(3_500); // +3,500ms after OFF
    events.emit({ type: 'update', event: { id: 'overlap-evt', triggers: [{ type: 'motion', lastSeen: Date.now() }] } });
    assert.equal(hapEdges.at(-1)?.active, false, 'Must hold at 3.5s after observable HomeKit OFF edge');
    context.mock.timers.tick(1_499); // +4,999ms after OFF
    events.emit({ type: 'update', event: { id: 'overlap-evt', triggers: [{ type: 'motion', lastSeen: Date.now() }] } });
    assert.equal(hapEdges.at(-1)?.active, false, 'Must still hold at 4,999ms after observable HomeKit OFF edge');
    context.mock.timers.tick(1); // +5,000ms after OFF
    events.emit({ type: 'update', event: { id: 'overlap-evt', triggers: [{ type: 'motion', lastSeen: Date.now() }] } });
    assert.equal(hapEdges.at(-1)?.active, true, 'Cue observed during cooldown must rearm once 5,000ms from OFF completes');

    // On the next 45s expiry, that consumed cue must NOT be reused indefinitely; continuous 1s night noise stays false.
    context.mock.timers.tick(45_000);
    assert.equal(hapEdges.at(-1)?.active, false);
    for (let i = 0; i < 20; i++) {
      context.mock.timers.tick(1_000);
      events.emit({ type: 'update', event: { id: 'overlap-evt', triggers: [{ type: 'motion', lastSeen: Date.now() }] } });
      events.emit({ type: 'update', event: { id: 'overlap-evt', types: ['audio'], triggers: [{ type: 'audio', firstSeen: Date.now(), lastSeen: Date.now() }] } });
      assert.equal(hapEdges.at(-1)?.active, false, 'Steady 1s night noise and audio-only updates must not create artificial edges');
    }

    // Out-of-order (inverted) occurrences array rearms after 5s cooldown.
    const freshOccStart = Date.now();
    events.emit({
      type: 'update',
      event: {
        id: 'overlap-evt',
        triggers: [{ type: 'person', occurrences: [[freshOccStart, freshOccStart + 500], [freshOccStart - 90_000, freshOccStart - 85_000]] }],
      },
    });
    assert.equal(hapEdges.at(-1)?.active, true, 'Newest occurrence in inverted order must rearm after cooldown');
    events.emit({ type: 'end', event: { id: 'overlap-evt', state: 'ended' } });
    context.mock.timers.tick(1_000);
    assert.equal(hapEdges.at(-1)?.active, false);

    // 2) segment-end without segments[0].lastSeen followed by late timestamp-less aggregate & audio-only update.
    events.emit({ type: 'segment-start', event: { id: 'no-ts-seg', segments: [{ detections: [{ label: 'person' }] }] } });
    assert.equal(hapEdges.at(-1)?.active, true);
    context.mock.timers.tick(2_000);
    events.emit({ type: 'segment-end', event: { id: 'no-ts-seg', types: ['person'] } });
    assert.equal(hapEdges.at(-1)?.active, false);
    context.mock.timers.tick(1_000);
    events.emit({ type: 'update', event: { id: 'no-ts-seg', types: ['person', 'vehicle'] } });
    events.emit({ type: 'update', event: { id: 'no-ts-seg', triggers: [{ type: 'person' }, { type: 'audio', lastSeen: Date.now() }] } });
    assert.equal(hapEdges.at(-1)?.active, false, 'Late aggregate without fresh visual SDK timestamp must stay ignored after segment-end');
    // Genuine new event or segment-start passes immediately.
    events.emit({ type: 'segment-start', event: { id: 'no-ts-seg', segments: [{ detections: [{ label: 'person' }] }] } });
    assert.equal(hapEdges.at(-1)?.active, true);
    events.emit({ type: 'end', event: { id: 'no-ts-seg', state: 'ended' } });
    context.mock.timers.tick(1_000);
    assert.equal(hapEdges.at(-1)?.active, false);

    // 3) segment-end blocks BOTH update and segment-update replaying the closed segment/timestamps,
    //    preserves the 5s staleMotionEvents margin on a previously expired event, and lets genuine segment-start pass immediately.
    const closedSeg = {
      id: 'seg-replay',
      segmentIndex: 7,
      segments: [{ firstSeen: Date.now(), lastSeen: Date.now() + 2_000, detections: [{ label: 'person', moving: true }] }],
    };
    events.emit({ type: 'segment-start', event: closedSeg });
    assert.equal(hapEdges.at(-1)?.active, true);
    context.mock.timers.tick(2_000);
    events.emit({ type: 'segment-end', event: closedSeg });
    assert.equal(hapEdges.at(-1)?.active, false);
    context.mock.timers.tick(6_000);
    // Late update and segment-update carrying the exact same closed segment and repeated timestamps must NOT reactivate.
    events.emit({ type: 'update', event: closedSeg });
    events.emit({ type: 'segment-update', event: closedSeg });
    assert.equal(hapEdges.at(-1)?.active, false, 'Repeated segments/timestamps after segment-end must not reopen motion');

    // A normal close before the 45s expiry must also enforce the OFF margin.
    const normalClose = { ...closedSeg, id: 'normal-close', segmentIndex: 1 };
    events.emit({ type: 'segment-start', event: normalClose });
    context.mock.timers.tick(2_000);
    events.emit({ type: 'segment-end', event: normalClose });
    assert.equal(hapEdges.at(-1)?.active, false);
    context.mock.timers.tick(1_500);
    const nextSegment = {
      ...normalClose,
      segmentIndex: 2,
      segments: [{ firstSeen: Date.now(), detections: [{ label: 'person', moving: true }] }],
    };
    events.emit({ type: 'segment-update', event: nextSegment });
    assert.equal(hapEdges.at(-1)?.active, false, 'Normal close must hold a fresh update at 1,500ms');
    context.mock.timers.tick(3_499);
    events.emit({ type: 'update', event: nextSegment });
    assert.equal(hapEdges.at(-1)?.active, false, 'Normal close must hold a fresh update at 4,999ms');
    context.mock.timers.tick(1);
    events.emit({ type: 'segment-update', event: nextSegment });
    assert.equal(hapEdges.at(-1)?.active, true, 'Fresh update may rearm exactly 5,000ms after a normal close');
    context.mock.timers.tick(1_000);
    events.emit({ type: 'end', event: { id: normalClose.id, state: 'ended' } });

    // Now let seg-replay run past 45s into staleMotionEvents, then receive segment-end:
    // a subsequent segment-update (even with a newer segmentIndex/firstSeen) must STILL wait 5s from OFF,
    // whereas a genuine segment-start enters immediately.
    const restartedSeg = {
      id: 'seg-replay',
      segmentIndex: 8,
      segments: [{ firstSeen: Date.now(), detections: [{ label: 'person', moving: true }] }],
    };
    events.emit({ type: 'segment-start', event: restartedSeg });
    assert.equal(hapEdges.at(-1)?.active, true, 'Genuine segment-start enters immediately after segment-end');
    context.mock.timers.tick(45_000); // stale release -> HomeKit OFF at t0
    assert.equal(hapEdges.at(-1)?.active, false);
    context.mock.timers.tick(1_000); // t0 + 1s: delayed segment-end arrives for segment 8
    events.emit({
      type: 'segment-end',
      event: { ...restartedSeg, segments: [{ firstSeen: restartedSeg.segments[0]!.firstSeen, lastSeen: Date.now(), detections: [{ label: 'person', moving: true }] }] },
    });
    context.mock.timers.tick(500); // t0 + 1.5s (< 5s from HomeKit OFF!)
    const seg9 = {
      id: 'seg-replay',
      segmentIndex: 9,
      segments: [{ firstSeen: Date.now(), detections: [{ label: 'person', moving: true }] }],
    };
    events.emit({ type: 'segment-update', event: seg9 });
    assert.equal(hapEdges.at(-1)?.active, false, 'segment-end must not wipe staleMotionEvents and let segment-update bypass the 5s margin');
    context.mock.timers.tick(3_499); // t0 + 4,999ms
    events.emit({ type: 'segment-update', event: seg9 });
    assert.equal(hapEdges.at(-1)?.active, false, 'Must remain held at 4,999ms');
    // Verify genuine segment-start bypasses the remaining 1ms immediately:
    events.emit({ type: 'segment-start', event: seg9 });
    assert.equal(hapEdges.at(-1)?.active, true, 'Genuine segment-start still enters immediately during stale cooldown');
    events.emit({ type: 'end', event: { id: 'seg-replay', state: 'ended' } });
    context.mock.timers.tick(1_000);
    assert.equal(hapEdges.at(-1)?.active, false);

    // 4) Tristate moving: true -> absent -> true must NOT rearm, while true -> explicit false -> true MUST rearm after 5s.
    const triStart = Date.now();
    const triBase = {
      id: 'tristate-moving',
      segmentIndex: 17,
      segments: [{ firstSeen: triStart, detections: [{ label: 'person', maxCount: 1, moving: true }] }],
    };
    events.emit({ type: 'segment-start', event: triBase });
    assert.equal(hapEdges.at(-1)?.active, true);
    context.mock.timers.tick(45_000); // expires with wasMoving = true
    assert.equal(hapEdges.at(-1)?.active, false);
    context.mock.timers.tick(2_000);
    // Partial updates where `moving` is omitted (both trigger-only update and segment detection without `moving` property)
    events.emit({ type: 'update', event: { id: 'tristate-moving', types: ['person'] } });
    events.emit({
      type: 'segment-update',
      event: { id: 'tristate-moving', segmentIndex: 17, segments: [{ firstSeen: triStart, detections: [{ label: 'person', maxCount: 1 }] }] },
    });
    context.mock.timers.tick(4_000); // >= 5s after OFF
    events.emit({ type: 'segment-update', event: triBase });
    assert.equal(hapEdges.at(-1)?.active, false, 'true -> absent -> true must NOT be treated as a new false -> true movement transition');

    // Explicit moving: false followed by moving: true DOES rearm (since >= 5s from OFF has already elapsed).
    events.emit({
      type: 'segment-update',
      event: { id: 'tristate-moving', segmentIndex: 17, segments: [{ firstSeen: triStart, detections: [{ label: 'person', maxCount: 1, moving: false }] }] },
    });
    assert.equal(hapEdges.at(-1)?.active, false);
    events.emit({ type: 'segment-update', event: triBase });
    assert.equal(hapEdges.at(-1)?.active, true, 'Explicit true -> false -> true movement transition must rearm once 5s OFF margin is satisfied');
    events.emit({ type: 'end', event: { id: 'tristate-moving', state: 'ended' } });
    context.mock.timers.tick(1_000);
    assert.equal(hapEdges.at(-1)?.active, false);

    await manager.close();
  } finally { await t.close(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = []; }
});

test('removing and re-registering sensors with the same ID unsubscribes stale instances and rebinds new instances without duplicating HAP services', async context => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  try {
    context.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const fixture = hostFixture();
    const hapEdges: boolean[] = [];
    class FakeMotionCameraController {
      motionService = {
        updateCharacteristic: (_char: unknown, val: unknown) => { hapEdges.push(Boolean(val)); },
      };
    }
    const motionChanges1 = new Observable<{ property: string; value: unknown }>();
    const motionChanges2 = new Observable<{ property: string; value: unknown }>();
    let det1 = false;
    let det2 = false;
    const motion1 = { id: 'same-motion-id', type: 'motion', displayName: 'Motion', assignedCameraIds: ['lab-camera'],
      capabilities: [], getValue: (p: string) => p === 'detected' ? det1 : undefined,
      updateValue: async () => undefined, onPropertyChanged: motionChanges1 } as unknown as SensorLike;
    const motion2 = { id: 'same-motion-id', type: 'motion', displayName: 'Motion', assignedCameraIds: ['lab-camera'],
      capabilities: [], getValue: (p: string) => p === 'detected' ? det2 : undefined,
      updateValue: async () => undefined, onPropertyChanged: motionChanges2 } as unknown as SensorLike;

    const lightChanges1 = new Observable<{ property: string; value: unknown }>();
    const lightChanges2 = new Observable<{ property: string; value: unknown }>();
    const lightWrites1: unknown[] = [];
    const lightWrites2: unknown[] = [];
    const light1 = { id: 'same-light-id', type: 'light', displayName: 'Floodlight', assignedCameraIds: ['lab-camera'],
      capabilities: ['brightness'], getValue: (p: string) => p === 'on' ? false : p === 'brightness' ? 50 : undefined,
      updateValue: async (_p: string, v: unknown) => { lightWrites1.push(v); }, onPropertyChanged: lightChanges1 } as unknown as SensorLike;
    const light2 = { id: 'same-light-id', type: 'light', displayName: 'Floodlight', assignedCameraIds: ['lab-camera'],
      capabilities: ['brightness'], getValue: (p: string) => p === 'on' ? false : p === 'brightness' ? 80 : undefined,
      updateValue: async (_p: string, v: unknown) => { lightWrites2.push(v); }, onPropertyChanged: lightChanges2 } as unknown as SensorLike;

    const sirenChanges = new Observable<{ property: string; value: unknown }>();
    const siren = { id: 'siren-id', type: 'siren', displayName: 'Siren', assignedCameraIds: ['lab-camera'],
      capabilities: [], getValue: () => false, updateValue: async () => undefined,
      onPropertyChanged: sirenChanges } as unknown as SensorLike;
    let currentSensors: SensorLike[] = [motion1, light1, siren];
    fixture.host.sensorsForCamera = (id: string) => id === 'lab-camera' ? currentSensors : [];

    const manager = new CameraAccessoryManager(
      fixture.host,
      { available: true, module: { ...fakeHap, CameraController: FakeMotionCameraController } as unknown as HapRuntimeModule } as unknown as InspectableHapAdapter,
      new IdentityStore(t.root), fixture.video, new Diagnostics(), t.root,
      async () => ({ binary: '/mock-only-ffmpeg', opus: true, aacLc: true, aacEld: true }),
    );
    await manager.enable('lab-camera', 'loopback-h264');
    const accessory = FakeAccessory.instances.at(-1)!;
    const initialServiceCount = accessory.services.length;
    const lightService = accessory.services.find(s => s.name === light1.displayName)!;
    const sirenService = accessory.services.find(s => s.name === siren.displayName)!;
    const onChar = lightService.getCharacteristic(fakeHap.Characteristic.On);
    const brightnessChar = lightService.getCharacteristic(fakeHap.Characteristic.Brightness);
    const sirenChar = sirenService.getCharacteristic(fakeHap.Characteristic.On);
    assert.ok(onChar.setter && brightnessChar.setter && sirenChar.setter);

    det1 = true;
    motionChanges1.emit({ property: 'detected', value: true });
    assert.equal(hapEdges.at(-1), true);
    context.mock.timers.tick(1_500);

    // 1) Remove both sensors and reconcile.
    currentSensors = [];
    await manager.sensorsChanged();
    assert.equal(hapEdges.at(-1), false, 'Removing active motion sensor must clear motion state');
    assert.equal(onChar.setter, undefined);
    assert.equal(brightnessChar.setter, undefined);
    assert.equal(sirenChar.setter, undefined);

    // Old sensor instance #1 emitting after removal must be ignored.
    motionChanges1.emit({ property: 'detected', value: true });
    assert.equal(hapEdges.at(-1), false, 'Disposed first motion instance must not trigger HomeKit');

    // 2) Re-register brand-new SensorLike instances with the EXACT SAME sensor IDs.
    currentSensors = [motion2, light2, siren];
    await manager.sensorsChanged();
    assert.equal(accessory.services.length, initialServiceCount, 'Re-registering same light ID must reuse existing HAP service without duplicates');

    det2 = true;
    motionChanges2.emit({ property: 'detected', value: true });
    assert.equal(hapEdges.at(-1), true, 'New motion sensor instance with same ID must drive HomeKit MotionDetected');

    assert.ok(sirenChar.setter, 'Re-registering restores the siren command on the same service');
    await lightService.getCharacteristic(fakeHap.Characteristic.On).setter?.(true);
    assert.deepEqual(lightWrites1, [], 'Old light instance must not receive commands');
    assert.deepEqual(lightWrites2, [true], 'New light instance must receive HomeKit On commands');
    lightChanges1.emit({ property: 'on', value: false });
    lightChanges2.emit({ property: 'on', value: true });
    assert.equal(onChar.value, true, 'New light instance property updates must drive HAP characteristic');

    await manager.close();
  } finally { await t.close(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = []; }
});
