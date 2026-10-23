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
  onSet(_setter: (value: unknown) => Promise<void>) { return this; }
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
  async unpublish() {}
  emit(event: string) { for (const handler of this.handlers.get(event) ?? []) handler(); }
}

class FakeCameraController {
  motionService?: FakeService;
  constructor(options: { sensors?: { motion?: boolean | FakeService } }) {
    if (options.sensors?.motion) {
      this.motionService = options.sensors.motion instanceof FakeService ? options.sensors.motion : new FakeService();
    }
  }
}

const fakeHap = {
  uuid: { generate: (value: string) => value },
  Accessory: Object.assign(FakeAccessory, { cleanupAccessoryData: (_username: string) => undefined }),
  AccessoryInfo: FakeAccessoryInfo,
  Service: { AccessoryInformation: FakeService, Doorbell: FakeService, Lightbulb: FakeService, Switch: FakeService, Battery: FakeService, MotionSensor: FakeService },
  Characteristic: { Manufacturer: 'manufacturer', Model: 'model', SerialNumber: 'serial', Name: 'name', FirmwareRevision: 'firmware',
    MotionDetected: 'motion', On: 'on', Brightness: 'brightness', ProgrammableSwitchEvent: Object.assign('programmable-switch', { SINGLE_PRESS: 0 }) },
  CameraController: FakeCameraController,
} as unknown as HapRuntimeModule;

function hostFixture() {
  const cameraChanges = new Observable<{ property: string }>();
  const detectionEvents = new Observable<{ type: string; event: { id: string; state: string; triggers: Array<{ type: string }> } }>();
  const source = { _id: 'loopback-h264', name: 'Loopback H.264', videoCodec: 'H264',
    generateRTSPUrl: () => 'rtsp://127.0.0.1:18554/camera', createRtpSession: () => ({}) } as unknown as CameraDeviceSource;
  const camera = { id: 'lab-camera', name: 'Synthetic camera', info: { manufacturer: 'Fixture', model: 'Fixture model' },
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
    assert.equal(information.characteristics.get('manufacturer')?.value, 'Chrisalvir');
    assert.equal(information.characteristics.get('model')?.value, 'HomeKit 4K Camera');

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

test('H264 refreshes an incomplete cached probe before rejecting publication after a worker restart', async () => {
  const t = await temporary(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = [];
  const fixture = hostFixture();
  const original = fixture.video.inspectCamera.bind(fixture.video);
  const requests: boolean[] = [];
  fixture.video.inspectCamera = async (id, options = {}) => {
    requests.push(!!options.refresh);
    const measured = await original(id, options);
    return options.refresh ? measured : measured.map(item => ({ ...item, width: undefined, height: undefined }));
  };
  const manager = new CameraAccessoryManager(fixture.host,
    { available: true, module: fakeHap } as unknown as InspectableHapAdapter,
    new IdentityStore(t.root), fixture.video, new Diagnostics(), t.root,
    async () => ({ binary: '/mock-only-ffmpeg', opus: true, aacLc: true, aacEld: true }));
  try {
    await manager.config.update('lab-camera', current => ({ ...current, sourceId: 'loopback-h264', videoMode: 'CLASSIC_H264', exportEnabled: true }));
    await manager.cameraAvailable('lab-camera');
    assert.ok(requests.includes(true), 'incomplete cached SDP must trigger a fresh source measurement');
    assert.equal((await manager.snapshot())[0]!.published, true);
    assert.equal((await manager.snapshot())[0]!.videoMode, 'CLASSIC_H264');
  } finally { await manager.close(); await t.close(); FakeAccessoryInfo.records.clear(); FakeAccessory.instances = []; }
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

test('H264 Camera.UI visual detections and motion events feed HomeKit with the 0.6.25 event semantics', async context => {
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
      type: 'update', event: { id: 'static-label', types: ['object'], labels: ['person'] },
    });
    assert.equal(updatedValue, true, 'H264 visual object events without a motion type must still reach HomeKit');
    (fixture.camera as unknown as { onDetectionEvent: Observable<unknown> }).onDetectionEvent.emit({
      type: 'end', event: { id: 'static-label', state: 'ended' },
    });
    context.mock.timers.tick(1_000);
    assert.equal(updatedValue, false, 'The matching visual event end must release HomeKit motion');
    (fixture.camera as unknown as { onDetectionEvent: Observable<unknown> }).onDetectionEvent.emit({
      type: 'start',
      event: { id: 'evt-1', state: 'active', types: ['motion', 'person', 'vehicle'] },
    });
    assert.equal(updatedValue, true, 'Person/vehicle detection must assert MotionDetected: true in HomeKit');
    context.mock.timers.tick(16_000);
    assert.equal(updatedValue, true, 'An active SDK event must not be cut off after an arbitrary 15 seconds');

    (fixture.camera as unknown as { onDetectionEvent: Observable<unknown> }).onDetectionEvent.emit({
      type: 'end',
      event: { id: 'evt-1', state: 'ended', types: ['motion', 'person', 'vehicle'] },
    });
    assert.equal(updatedValue, false, 'Event end must restore MotionDetected: false');
    const events = (fixture.camera as unknown as { onDetectionEvent: Observable<unknown> }).onDetectionEvent;
    events.emit({ type: 'segment-start', event: { id: 'brief-car', types: ['motion'], segments: [{ detections: [{ label: 'car' }] }] } });
    events.emit({ type: 'end', event: { id: 'brief-car', state: 'ended' } });
    assert.equal(updatedValue, true, 'A same-tick vehicle event must not disappear before HAP sends it');
    context.mock.timers.tick(999);
    assert.equal(updatedValue, true);
    context.mock.timers.tick(1);
    assert.equal(updatedValue, false, 'The brief-event latch must release after one second');

    events.emit({ type: 'start', event: { id: 'deadline-event', state: 'active', types: ['motion'], expectedEndTime: Date.now() + 5_000 } });
    assert.equal(updatedValue, true, 'A motion event with an SDK deadline must assert HomeKit motion');
    context.mock.timers.tick(4_000);
    events.emit({ type: 'update', event: { id: 'deadline-event', state: 'active', types: ['motion'], expectedEndTime: Date.now() + 5_000 } });
    context.mock.timers.tick(4_000);
    assert.equal(updatedValue, true, 'A renewed SDK deadline must keep the same event active');
    context.mock.timers.tick(1_000);
    assert.equal(updatedValue, false, 'A missing aggregate end must release at Camera.UI expectedEndTime');

    events.emit({ type: 'start', event: { id: 'overlap-a', state: 'active', types: ['motion'], expectedEndTime: Date.now() + 5_000 } });
    events.emit({ type: 'start', event: { id: 'overlap-b', state: 'active', types: ['motion'], expectedEndTime: Date.now() + 10_000 } });
    context.mock.timers.tick(5_000);
    assert.equal(updatedValue, true, 'Expiring one event must not clear another active event');
    context.mock.timers.tick(5_000);
    assert.equal(updatedValue, false, 'HomeKit motion must clear when the final SDK deadline expires');

    events.emit({ type: 'start', event: { id: 'ended-before-deadline', state: 'active', types: ['motion'], expectedEndTime: Date.now() + 10_000 } });
    events.emit({ type: 'end', event: { id: 'ended-before-deadline', state: 'ended' } });
    context.mock.timers.tick(10_000);
    assert.equal(updatedValue, false, 'A terminal end must cancel its pending fallback deadline');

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

