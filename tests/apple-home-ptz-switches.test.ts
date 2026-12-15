import test from 'node:test';
import assert from 'node:assert/strict';
import type { SensorLike } from '@camera.ui/sdk';
import type { Accessory } from '@homebridge/hap-nodejs';
import type { HapRuntimeModule } from '../src/hap/HapAdapter.ts';
import { AppleHomePtzSwitches } from '../src/hap/AppleHomePtzSwitches.ts';

class FakeChar {
  value: unknown = false;
  getHandler?: () => unknown;
  setHandler?: (v: unknown) => Promise<void> | void;
  onGet(fn: () => unknown) { this.getHandler = fn; return this; }
  onSet(fn: (v: unknown) => Promise<void> | void) { this.setHandler = fn; return this; }
  updateValue(v: unknown) { this.value = v; return this; }
}

class FakeService {
  readonly chars = new Map<string, FakeChar>();
  constructor(readonly name: string, readonly subtype: string) {
    this.chars.set('On', new FakeChar());
    this.chars.set('Name', new FakeChar());
  }
  setCharacteristic(key: string, value: unknown) { this.chars.get(key)?.updateValue(value); return this; }
  getCharacteristic(key: string) {
    let ch = this.chars.get(key);
    if (!ch) { ch = new FakeChar(); this.chars.set(key, ch); }
    return ch;
  }
}

class FakeHapStatusError extends Error {
  constructor(readonly hapStatus: number) { super(`HAP ${hapStatus}`); }
}

function fakeHapAndAccessory() {
  const services: FakeService[] = [];
  const accessory = {
    services,
    getService: (subtype: string) => services.find(s => s.subtype === subtype),
    addService: (_type: unknown, name: string, subtype: string) => {
      const s = new FakeService(name, subtype);
      services.push(s);
      return s;
    },
    removeService: (service: FakeService) => {
      const idx = services.indexOf(service);
      if (idx >= 0) services.splice(idx, 1);
    },
  } as unknown as Accessory;
  const hap = {
    Service: { Switch: 'Switch' },
    Characteristic: { On: 'On', Name: 'Name' },
    HAPStatus: { SERVICE_COMMUNICATION_FAILURE: -70402 },
    HapStatusError: FakeHapStatusError,
  } as unknown as HapRuntimeModule;
  return { accessory, hap, services };
}

function fakeSensor(capabilities: string[], connected = true): SensorLike {
  return { id: 'ptz-1', type: 'ptz', connected, capabilities } as unknown as SensorLike;
}

test('AppleHomePtzSwitches never exposes phantom switches when disabled or disconnected', () => {
  const { accessory, hap, services } = fakeHapAndAccessory();
  const switches = new AppleHomePtzSwitches(accessory, hap);
  switches.sync({
    sensor: fakeSensor(['pan', 'tilt', 'relativeMove']),
    ptzEnabled: false,
    presets: [null, null, null, null, null],
    onStep: async () => undefined,
    onPreset: async () => undefined,
  });
  assert.equal(services.length, 0);

  switches.sync({
    sensor: fakeSensor(['pan', 'tilt', 'relativeMove'], false),
    ptzEnabled: true,
    presets: [null, null, null, null, null],
    onStep: async () => undefined,
    onPreset: async () => undefined,
  });
  assert.equal(services.length, 0);
  switches.close();
});

test('AppleHomePtzSwitches exposes functional step and preset switches and removes them when disabled', async () => {
  const { accessory, hap, services } = fakeHapAndAccessory();
  const switches = new AppleHomePtzSwitches(accessory, hap);
  const steps: Array<[number, number]> = [];
  const presets: number[] = [];
  let failNext = false;

  switches.sync({
    sensor: fakeSensor(['pan', 'tilt', 'relativeMove', 'absolutePosition']),
    ptzEnabled: true,
    presets: [
      { name: 'Puerta', position: { pan: 0.2, tilt: 0, zoom: 0 }, savedAt: '2026-12-15T00:00:00Z', includeInPatrol: true },
      null, null, null, null,
    ],
    onStep: async (pan, tilt) => {
      if (failNext) throw new Error('Motor offline');
      steps.push([pan, tilt]);
    },
    onPreset: async slot => { presets.push(slot); },
  });

  assert.deepEqual(services.map(s => s.subtype), ['ptz-step-left', 'ptz-step-right', 'ptz-step-up', 'ptz-step-down', 'ptz-preset-0']);

  const leftOn = services[0]!.getCharacteristic('On') as unknown as FakeChar;
  await leftOn.setHandler!(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(steps, [[-0.25, 0]]);
  assert.equal(leftOn.value, false);

  const presetOn = services[4]!.getCharacteristic('On') as unknown as FakeChar;
  await presetOn.setHandler!(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(presets, [0]);
  assert.equal(presetOn.value, false);

  failNext = true;
  await assert.rejects(() => Promise.resolve(leftOn.setHandler!(true)), FakeHapStatusError);

  switches.sync({
    sensor: fakeSensor(['pan', 'tilt', 'relativeMove', 'absolutePosition']),
    ptzEnabled: false,
    presets: [null, null, null, null, null],
    onStep: async () => undefined,
    onPreset: async () => undefined,
  });
  assert.equal(services.length, 0);
  switches.close();
});
