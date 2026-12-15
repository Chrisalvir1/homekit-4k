import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { CameraDevice, SensorLike } from '@camera.ui/sdk';
import * as hap from '@homebridge/hap-nodejs';
import { NativePtzService, calibration, selectPtz, supported } from '../src/hap/NativePtzService.ts';

const C = hap.Characteristic;
const config = calibration('{"sensorId":"motor","feedback":true,"tilt":[-30,60],"pan":[-90,90],"zoom":[1,4],"optical":true}');
function fixture(caps = ['pan','tilt','zoom'], mode = 'confirm') {
  const accessory = new hap.Accessory('Lab', hap.uuid.generate('lab'));
  const events: string[] = [];
  const pos = { pan: 0.5, tilt: 0, zoom: 0.5 };
  const moves: typeof pos[] = [];
  let emit = (_v: {property: string; value?: boolean}) => {};
  let connect = (_v: boolean) => {};
  const sub = { dispose() {} };
  const sensor = { id: 'motor', pluginId: 'vendor', connected: true, type: 'ptz',
    capabilities: [...caps, 'absolutePosition', 'velocityControl'],
    getValue: (key: string) => key === 'position' ? pos : false,
    updateValue: async (key: string, value: unknown) => {
      assert.equal(key, 'velocity');
      assert.deepEqual(value, { panSpeed: 0, tiltSpeed: 0, zoomSpeed: 0 });
      events.push('stop');
    },
    onPropertyChanged: { subscribe(fn: typeof emit) { emit = fn; return sub; } },
    onConnectedChanged: { subscribe(fn: typeof connect) { connect = fn; return sub; } },
  };
  const handle = sensor as unknown as SensorLike;
  const native = new NativePtzService(accessory, hap, handle, config, () => true, () => true, async (p, claim) => {
    if (mode === 'patrol') throw Error('Motor owned by patrol');
    claim();
    moves.push(p);
    if (mode === 'confirm') emit({ property: 'moving', value: true });
    if (mode === 'confirm' || mode === 'echo') {
      Object.assign(pos, p);
      emit({ property: 'position' });
    }
    if (mode === 'confirm') emit({ property: 'moving', value: false });
  }, stage => events.push(stage), 600);
  return { native, service: native.service, pos, moves, events, handle, sensor,
    external: () => emit({property: 'position'}), disconnect: () => { sensor.connected = false; connect(false); } };
}

test('fixed, ambiguous, relative-only and uncalibrated sensors cannot expose absolute axes', () => {
  assert.equal(selectPtz(undefined, []), undefined);
  const sensor = { type: 'ptz', id: 'motor', connected: true, pluginId: 'a', capabilities: ['relativeMove','tilt'] } as unknown as SensorLike;
  const other = { ...sensor, pluginId: 'b' } as SensorLike;
  assert.equal(selectPtz(undefined, [sensor, other]), undefined);
  assert.equal(selectPtz({ assignments: { ptz: { id: 'b', sensorId: 'motor' } } } as CameraDevice, [sensor, other]), other);
  assert.deepEqual(supported(sensor, config), []);
  assert.throws(() => calibration('{"sensorId":"motor","feedback":true,"zoom":[1,4]}'));
  assert.throws(() => calibration('{"sensorId":"motor","feedback":true,"tilt":[0,100]}'));
});

test('tilt-only, external changes, immutable camera power and no phantom axes', async () => {
  const f = fixture(['tilt']);
  assert.equal(f.service.testCharacteristic(C.TargetHorizontalTiltAngle), false);
  assert.equal(f.service.testCharacteristic(C.OpticalZoom), false);
  const current = f.service.getCharacteristic(C.CurrentVerticalTiltAngle);
  assert.equal(await current.handleGetRequest(), 15);
  await assert.rejects(f.service.getCharacteristic(C.On).handleSetRequest(false));
  f.pos.tilt = -1;
  f.external();
  assert.equal(current.value, -30);
  await f.service.getCharacteristic(C.TargetVerticalTiltAngle).handleSetRequest(60);
  assert.deepEqual(f.moves, [{ pan: 0.5, tilt: 1, zoom: 0.5 }]);
  f.native.close();
});

test('pan/tilt burst and calibrated optical zoom share one position write', async () => {
  const f = fixture();
  const pan = f.service.getCharacteristic(C.TargetHorizontalTiltAngle);
  await Promise.all([pan.handleSetRequest(30), pan.handleSetRequest(-45),
    f.service.getCharacteristic(C.TargetVerticalTiltAngle).handleSetRequest(60),
    f.service.getCharacteristic(C.OpticalZoom).handleSetRequest(4)]);
  assert.deepEqual(f.moves, [{ pan: -0.5, tilt: 1, zoom: 1 }]);
  assert.ok(f.events.includes('PTZ_POSITION_CONFIRMED'));
  f.native.close();
});

for (const reason of ['disconnect', 'timeout', 'shutdown', 'patrol', 'echo']) {
  test('no invented confirmation and safe motor ownership on ' + reason, async () => {
    const f = fixture(['tilt'], reason);
    const done = assert.rejects(f.service.getCharacteristic(C.TargetVerticalTiltAngle).handleSetRequest(60));
    await wait(185);
    if (reason === 'disconnect') f.disconnect();
    if (reason === 'shutdown') f.native.close();
    await done;
    assert.equal(f.events.includes('stop'), reason !== 'patrol');
    assert.ok(!f.events.includes('PTZ_POSITION_CONFIRMED'));
    if (reason !== 'shutdown') f.native.close();
  });
}

test('live accessory survives native enable, assignment loss and disable with autotrack interlock', async () => {
  const { CameraAccessoryManager } = await import('../src/accessories/CameraAccessoryManager.ts');
  const { Diagnostics } = await import('../src/diagnostics/Diagnostics.ts');
  const { temporary } = await import('./helpers.ts');
  const tmp = await temporary();
  const f = fixture();
  f.native.close();
  const accessory = new hap.Accessory('Camera', hap.uuid.generate('existing-camera'));
  const before = [...accessory.services];
  const camera = { disabled: false, ptzAutotrack: { enabled: true } };
  let sensors = [f.handle];
  const host = { cameraDevice: () => camera, sensorsForCamera: () => sensors };
  const manager = new CameraAccessoryManager(host as never, { module: hap, available: true } as never,
    undefined as never, undefined as never, new Diagnostics(), tmp.root);
  const state = manager as unknown as { live: Map<string, unknown>; syncNative(id: string, live: unknown): Promise<void> };
  const live = { accessory, nativeReady: true };
  try {
    await manager.setPtzEnabled('id', true);
    state.live.set('id', live);
    await manager.configureNative('id', false, JSON.stringify(config));
    assert.deepEqual(accessory.services, before);
    await manager.configureNative('id', true);
    const service = accessory.services.at(-1)!;
    assert.equal(accessory.services.length, before.length + 1);
    await assert.rejects(service.getCharacteristic(C.TargetVerticalTiltAngle).handleSetRequest(60));
    assert.deepEqual(f.events.filter(s => s === 'stop'), []);
    sensors = [];
    await state.syncNative('id', live);
    assert.equal(accessory.services.at(-1), service);
    await assert.rejects(service.getCharacteristic(C.CurrentVerticalTiltAngle).handleGetRequest());
    await manager.configureNative('id', false);
    assert.deepEqual(accessory.services, before);
  } finally { state.live.clear(); await manager.close(); await tmp.close(); }
});

test('guided calibration binds measured axes to the selected sensor and rejects unsafe ranges', async () => {
  const { measuredCalibration } = await import('../src/camera-ui/ptzCalibration.ts');
  const f = fixture();
  const form = { nativeFeedback: true, rangetilt: '45, -30', rangepan: '' };
  assert.deepEqual(JSON.parse(measuredCalibration(f.handle, form)), { sensorId: 'motor', feedback: true, tilt: [45,-30] });
  for (const bad of [{ nativeFeedback: false }, { rangetilt: '0,' }, { rangetilt: '-100,100' }, { rangezoom: '1,3' }])
    assert.throws(() => measuredCalibration(f.handle, { ...form, ...bad }));
  f.disconnect();
  assert.throws(() => measuredCalibration(f.handle, form));
  f.native.close();
});
