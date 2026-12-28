import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { stat } from 'node:fs/promises';
import { test } from 'node:test';
import { connect as mqttConnect } from 'mqtt';
import type { SensorLike } from '@camera.ui/sdk';
import { CameraAccessoryManager } from '../src/accessories/CameraAccessoryManager.ts';
import type { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
import { Diagnostics } from '../src/diagnostics/Diagnostics.ts';
import { MqttPtzBridge } from '../src/mqtt/MqttPtzBridge.ts';
import { MqttSettingsStore } from '../src/mqtt/MqttSettingsStore.ts';
import { temporary } from './helpers.ts';

class FakeMqttClient extends EventEmitter {
  connected = false;
  ended = false;
  readonly published: Array<{ topic: string; payload: string; retain: boolean }> = [];
  readonly subscriptions: string[] = [];
  publish(topic: string, payload: string, options: { retain: boolean }, callback?: (error?: Error) => void) {
    this.published.push({ topic, payload, retain: options.retain }); callback?.();
  }
  subscribe(topic: string, _options: unknown, callback?: (error?: Error) => void) {
    this.subscriptions.push(topic); callback?.();
  }
  end(_force: boolean, callback?: () => void) { this.ended = true; this.connected = false; callback?.(); }
  setConnected(value: boolean) { this.connected = value; }
}

class FakeObservable<T> {
  private readonly listeners = new Set<(value: T) => void>();
  subscribe(listener: (value: T) => void) { this.listeners.add(listener); return { dispose: () => { this.listeners.delete(listener); } }; }
  emit(value: T) { for (const listener of this.listeners) listener(value); }
}

function fakeSensor(id: string, type: string, values: Record<string, unknown>, capabilities: string[] = []): SensorLike {
  const propertyChanged = new FakeObservable<{ property: string; value: unknown; timestamp: number }>();
  const capabilitiesChanged = new FakeObservable<string[]>();
  const connectedChanged = new FakeObservable<boolean>();
  const assignmentChanged = new FakeObservable<readonly string[]>();
  const sensor = { id, type, name: id, displayName: id, connected: true, assignedCameraIds: ['lab-camera'], capabilities,
    onPropertyChanged: propertyChanged, onCapabilitiesChanged: capabilitiesChanged, onConnectedChanged: connectedChanged,
    onAssignmentChanged: assignmentChanged, hasCapability: (capability: string) => capabilities.includes(capability),
    getValue: (property: string) => values[property], getValues: () => values,
    updateValue: async (property: string, value: unknown) => { values[property] = value; propertyChanged.emit({ property, value, timestamp: Date.now() }); },
  } as unknown as SensorLike;
  return sensor;
}

test('MQTT credentials persist privately, remain absent from public state, and invalid broker settings fail closed', async () => {
  const t = await temporary();
  try {
    const store = new MqttSettingsStore(t.root);
    assert.equal((await store.get()).host, '');
    await store.update({ host: '127.0.0.1', port: 8883, tls: true, username: 'lab-user', password: 'lab-only-secret',
      baseTopic: 'homekit4k/lab', discoveryPrefix: 'homeassistant' });
    const publicView = await store.publicView();
    assert.deepEqual(publicView, { host: '127.0.0.1', port: 8883, tls: true, username: 'lab-user',
      baseTopic: 'homekit4k/lab', discoveryPrefix: 'homeassistant' });
    assert.equal('password' in publicView, false);
    assert.equal('discoveryIds' in publicView, false);
    const fileStat = await stat(`${t.root}/mqtt/settings.json`);
    assert.equal(fileStat.mode & 0o777, 0o600);
    await assert.rejects(store.update({ host: 'mqtt://127.0.0.1' }), /hostname or IP/u);
    await assert.rejects(store.update({ port: 65536 }), /port/u);
    await assert.rejects(store.update({ baseTopic: 'homekit4k//unsafe' }), /topic prefix/u);
    assert.equal((await store.get()).password, 'lab-only-secret');
  } finally { await t.close(); }
});

test('MQTT bridge exports Camera.UI entities and one PTZ patrol switch per camera, applies commands, and ignores retained commands', async () => {
  const t = await temporary();
  try {
    const client = new FakeMqttClient();
    let patrolEnabled = false;
    const speakerCommands: string[] = [];
    let speakerCameras = ['lab-camera'];
    const listeners = new Set<(cameraId: string, value: boolean) => void>();
    const accessoryManager = {
      speakerAlertCameras: () => speakerCameras,
      playSpeakerAlert: async (cameraId: string) => { speakerCommands.push(cameraId); },
      snapshot: async () => [{ cameraId: 'lab-camera', name: 'Synthetic camera', published: true, paired: false,
        processing: 'UNKNOWN_NOT_VERIFIED', audio: 'NOT_ADVERTISED_UNVERIFIED', entities: [],
        ptz: { available: true, enabled: true, patrolEnabled, capabilities: ['pan', 'tilt', 'absolutePosition', 'velocityControl'],
          positions: [{ name: 'Front', position: { pan: 0, tilt: 0, zoom: 0 }, includeInPatrol: true },
            { name: 'Driveway', position: { pan: 0.2, tilt: 0, zoom: 0 }, includeInPatrol: true }, null, null, null],
          defaultPositionSlot: 1, patrolIntervalSeconds: 15 } }],
      onPtzPatrolStateChanged: (listener: (cameraId: string, value: boolean) => void) => {
        listeners.add(listener); return () => { listeners.delete(listener); };
      },
      setPtzPatrolEnabled: async (_cameraId: string, value: boolean) => {
        patrolEnabled = value; for (const listener of listeners) listener('lab-camera', value);
      },
    } as unknown as CameraAccessoryManager;
    const values: Array<{ property: string; value: unknown }> = [];
    const light = fakeSensor('camera-light', 'light', { on: false, brightness: 0 }, ['brightness']);
    const motion = fakeSensor('camera-motion', 'motion', { detected: false });
    const siren = fakeSensor('camera-siren', 'siren', { active: false, volume: 0 }, ['volume']);
    const battery = fakeSensor('camera-battery', 'battery', { level: 82, charging: 'NOT_CHARGING', low: false }, ['charging', 'lowBattery']);
    const nativePtz = fakeSensor('camera-ptz', 'ptz', { presets: ['Home', 'Driveway'], position: { pan: 0, tilt: 0, zoom: 0 } }, ['presets']);
    const originalLightUpdate = light.updateValue.bind(light);
    Object.defineProperty(light, 'updateValue', { value: async (property: string, value: unknown) => {
      values.push({ property, value }); await originalLightUpdate(property, value);
    } });
    const sirenWrites: Array<{ property: string; value: unknown }> = [];
    const originalSirenUpdate = siren.updateValue.bind(siren);
    Object.defineProperty(siren, 'updateValue', { value: async (property: string, value: unknown) => {
      sirenWrites.push({ property, value }); await originalSirenUpdate(property, value);
    } });
    const cameraUi = { allSensors: () => [light, motion, siren, battery, nativePtz],
      cameraDevice: (id: string) => id === 'lab-camera' ? { id, name: 'Synthetic camera' } : undefined } as unknown as CameraUiAdapter;
    const injectedConnect = ((options: { host?: string; port?: number; protocol?: string }) => {
      assert.equal(options.host, '127.0.0.1'); assert.equal(options.port, 1883); assert.equal(options.protocol, 'mqtt');
      queueMicrotask(() => { client.setConnected(true); client.emit('connect'); });
      return client;
    }) as unknown as typeof mqttConnect;
    const bridge = new MqttPtzBridge(cameraUi, accessoryManager, new Diagnostics(), t.root, injectedConnect);
    await bridge.settings.update({ discoveryIds: ['lab-camera'] });
    await bridge.configure({ host: '127.0.0.1' });
    await new Promise(resolve => setTimeout(resolve, 0));
    const discovery = client.published.filter(item => item.topic.startsWith('homeassistant/switch/') && item.topic.endsWith('/patrol/config') && item.payload);
    assert.equal(discovery.length, 0, 'PTZ patrol must never be exported to MQTT');
    assert.ok(client.published.some(item => item.topic === 'homeassistant/switch/lab-camera/ptz_enabled/config' && item.payload === ''),
      'migration must remove the former Camera.UI native-preset switch');
    assert.ok(!client.subscriptions.includes('homekit4k/+/patrol/set'), 'must not subscribe to PTZ patrol commands');
    assert.ok(client.subscriptions.includes('homekit4k/entities/+/set'));
    assert.equal(client.published.filter(item => item.topic.startsWith('homeassistant/light/') && item.topic.endsWith('/config')).length, 1);
    assert.equal(client.published.filter(item => item.topic.startsWith('homeassistant/siren/') && item.topic.endsWith('/config')).length, 1);
    assert.equal(client.published.filter(item => item.topic.startsWith('homeassistant/binary_sensor/') && item.topic.endsWith('/config')).length, 2);
    assert.equal(client.published.filter(item => item.topic.startsWith('homeassistant/sensor/') && item.topic.endsWith('/config')).length, 2);
    assert.equal(client.published.filter(item => item.topic.includes('camera-ptz')).length, 0, 'PTZ must not create per-property or per-preset MQTT entities');

    const button = client.published.find(item => item.topic.startsWith('homeassistant/button/'))!;
    const alert = JSON.parse(button.payload) as { command_topic: string; payload_press: string; retain: boolean };
    assert.equal(button.retain, true);
    assert.equal(alert.retain, false);
    assert.equal(alert.payload_press, 'PRESS');
    client.emit('message', alert.command_topic, Buffer.from('PRESS'), { retain: true });
    client.emit('message', alert.command_topic, Buffer.from('ON'), { retain: false });
    client.emit('message', alert.command_topic, Buffer.from('PRESS'), { retain: false });
    assert.deepEqual(speakerCommands, ['lab-camera']);
    await bridge.refresh();
    speakerCameras = [];
    await bridge.refresh();
    assert.ok(client.published.some(item => item.topic === button.topic && item.payload === '' && item.retain));
    client.emit('message', alert.command_topic, Buffer.from('PRESS'), { retain: false });
    assert.deepEqual(speakerCommands, ['lab-camera']);

    client.emit('message', 'homekit4k/lab-camera/patrol/set', Buffer.from('ON'), { retain: false });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(patrolEnabled, false, 'PTZ patrol commands over MQTT must be ignored');

    const lightDiscovery = client.published.find(item => item.topic.startsWith('homeassistant/light/') && item.topic.endsWith('/config'))!;
    const lightConfig = JSON.parse(lightDiscovery.payload) as { command_topic: string };
    client.emit('message', lightConfig.command_topic, Buffer.from('{"state":"ON","brightness":128}'), { retain: false });
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(values, [{ property: 'on', value: true }, { property: 'brightness', value: 50 }]);
    assert.ok(client.published.some(item => item.payload.includes('"state":"ON"') && item.topic.includes('/entities/')));
    const sirenDiscovery = client.published.find(item => item.topic.startsWith('homeassistant/siren/') && item.topic.endsWith('/config'))!;
    const sirenConfig = JSON.parse(sirenDiscovery.payload) as { command_topic: string };
    client.emit('message', sirenConfig.command_topic, Buffer.from('{"state":"ON","volume_level":0.5}'), { retain: false });
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(sirenWrites, [{ property: 'active', value: true }, { property: 'volume', value: 50 }]);
    assert.deepEqual(await bridge.snapshot(), { configured: true, connected: true, discoveryPrefix: 'homeassistant',
      baseTopic: 'homekit4k', entities: 6, ptzSwitches: 0 });
    await bridge.close(); await bridge.close();
    assert.equal(client.ended, true);
  } finally { await t.close(); }
});

test('MQTT bridge does not advertise patrol from native Camera.UI presets without saved-position movement and stop capabilities', async () => {
  const t = await temporary();
  try {
    const client = new FakeMqttClient();
    const accessoryManager = {
      snapshot: async () => [{ cameraId: 'lab-camera', name: 'Synthetic camera', published: false, paired: false,
        processing: 'UNKNOWN_NOT_VERIFIED', audio: 'NOT_ADVERTISED_UNVERIFIED', entities: [],
        ptz: { available: true, enabled: false, patrolEnabled: false, capabilities: ['pan', 'presets'],
          positions: [{ name: 'Manual 1', position: { pan: 0, tilt: 0, zoom: 0 }, includeInPatrol: true },
            { name: 'Manual 2', position: { pan: 0, tilt: 0, zoom: 0 }, includeInPatrol: true }, null, null, null],
          defaultPositionSlot: 1, patrolIntervalSeconds: 15 } }],
      onPtzPatrolStateChanged: () => () => undefined,
    } as unknown as CameraAccessoryManager;
    const cameraUi = { allSensors: () => [], cameraDevice: () => undefined } as unknown as CameraUiAdapter;
    const injectedConnect = ((_options: unknown) => {
      queueMicrotask(() => { client.setConnected(true); client.emit('connect'); });
      return client;
    }) as unknown as typeof mqttConnect;
    const bridge = new MqttPtzBridge(cameraUi, accessoryManager, new Diagnostics(), t.root, injectedConnect);
    await bridge.configure({ host: '127.0.0.1' });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(client.published.filter(item => item.topic.startsWith('homeassistant/switch/') && item.topic.endsWith('/config')).length, 0);
    assert.equal((await bridge.snapshot()).ptzSwitches, 0);
    await bridge.close();
  } finally { await t.close(); }
});

test('MQTT bridge exports Vimtag white lights for Home Assistant, applies commands, syncs HomeKit changes, and clears removed lights', async () => {
  const t = await temporary();
  try {
    const client = new FakeMqttClient();
    let vimtagLights = [{ cameraId: 'vimtag-cam', enabled: false }];
    const lightCommands: Array<{ cameraId: string; enabled: boolean }> = [];
    const lightListeners = new Set<() => void>();
    const lightStateListeners = new Set<(cameraId: string, enabled: boolean) => void>();
    const accessoryManager = {
      snapshot: async () => [],
      onPtzPatrolStateChanged: () => () => undefined,
      vimtagLightCameras: () => vimtagLights.map(item => ({ ...item })),
      onVimtagLightsChanged: (listener: () => void) => {
        lightListeners.add(listener); return () => { lightListeners.delete(listener); };
      },
      onVimtagLightStateChanged: (listener: (cameraId: string, enabled: boolean) => void) => {
        lightStateListeners.add(listener); return () => { lightStateListeners.delete(listener); };
      },
      setVimtagLight: async (cameraId: string, enabled: boolean) => {
        lightCommands.push({ cameraId, enabled });
        vimtagLights = vimtagLights.map(item => item.cameraId === cameraId ? { ...item, enabled } : item);
      },
    } as unknown as CameraAccessoryManager;
    const cameraUi = {
      allSensors: () => [],
      cameraDevice: (id: string) => id === 'vimtag-cam' ? { id, name: 'VIMTAG COCHERA' } : undefined,
    } as unknown as CameraUiAdapter;
    const injectedConnect = ((_options: unknown) => {
      queueMicrotask(() => { client.setConnected(true); client.emit('connect'); });
      return client;
    }) as unknown as typeof mqttConnect;
    const bridge = new MqttPtzBridge(cameraUi, accessoryManager, new Diagnostics(), t.root, injectedConnect);
    await bridge.configure({ host: '127.0.0.1' });
    await new Promise(resolve => setTimeout(resolve, 10));

    const discovery = client.published.find(item => item.topic.startsWith('homeassistant/light/') && item.topic.endsWith('/config') && item.payload);
    assert.ok(discovery, 'Vimtag white light discovery must be published');
    const config = JSON.parse(discovery.payload) as {
      name: string; schema: string; command_topic: string; state_topic: string; availability_topic: string;
      brightness: boolean; supported_color_modes: string[];
    };
    assert.equal(config.name, 'Luz blanca VIMTAG COCHERA');
    assert.equal(config.schema, 'json');
    assert.equal(config.brightness, false);
    assert.deepEqual(config.supported_color_modes, ['onoff']);
    assert.ok(client.published.some(item => item.topic === config.availability_topic && item.payload === 'online' && item.retain));
    assert.ok(client.published.some(item => item.topic === config.state_topic && item.payload === '{"state":"OFF"}' && item.retain));
    assert.equal((await bridge.snapshot()).entities, 1);

    client.emit('message', config.command_topic, Buffer.from('{"state":"ON"}'), { retain: false });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(lightCommands, [{ cameraId: 'vimtag-cam', enabled: true }]);
    assert.ok(client.published.some(item => item.topic === config.state_topic && item.payload === '{"state":"ON"}' && item.retain));

    for (const listener of lightStateListeners) listener('vimtag-cam', false);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(client.published.filter(item => item.topic === config.state_topic).at(-1)?.payload, '{"state":"OFF"}');

    vimtagLights = [];
    for (const listener of lightListeners) listener();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(client.published.some(item => item.topic === discovery.topic && item.payload === '' && item.retain));
    assert.equal((await bridge.snapshot()).entities, 0);

    await bridge.close();
  } finally { await t.close(); }
});

test('MQTT bridge still exports camera light entities and Vimtag white lights when speakerAlertsOnly is enabled', async () => {
  const t = await temporary();
  try {
    const client = new FakeMqttClient();
    const light = fakeSensor('camera-light', 'light', { on: false }, []);
    const motion = fakeSensor('camera-motion', 'motion', { detected: false });
    const accessoryManager = {
      snapshot: async () => [],
      onPtzPatrolStateChanged: () => () => undefined,
      vimtagLightCameras: () => [{ cameraId: 'vimtag-cam', enabled: true }],
    } as unknown as CameraAccessoryManager;
    const cameraUi = {
      allSensors: () => [light, motion],
      cameraDevice: (id: string) => ({ id, name: id }),
    } as unknown as CameraUiAdapter;
    const injectedConnect = ((_options: unknown) => {
      queueMicrotask(() => { client.setConnected(true); client.emit('connect'); });
      return client;
    }) as unknown as typeof mqttConnect;
    const bridge = new MqttPtzBridge(cameraUi, accessoryManager, new Diagnostics(), t.root, injectedConnect);
    await bridge.configure({ host: '127.0.0.1', speakerAlertsOnly: true });
    await new Promise(resolve => setTimeout(resolve, 10));

    assert.equal(client.published.filter(item => item.topic.startsWith('homeassistant/light/') && item.topic.endsWith('/config')).length, 2);
    assert.equal(client.published.filter(item => item.topic.startsWith('homeassistant/binary_sensor/') && item.topic.endsWith('/config')).length, 0);
    assert.equal((await bridge.snapshot()).entities, 2);
    await bridge.close();
  } finally { await t.close(); }
});

test('MQTT bridge exports Vimtag privacy mode switch and camera sirens even when speakerAlertsOnly is enabled', async () => {
  const t = await temporary();
  try {
    const client = new FakeMqttClient();
    let privacyEnabled = false;
    const privacyCommands: boolean[] = [];
    const siren = fakeSensor('cam-siren', 'siren', { active: false }, ['active']);
    const accessoryManager = {
      snapshot: async () => [],
      onPtzPatrolStateChanged: () => () => undefined,
      vimtagPrivacyCameras: () => [{ cameraId: 'vimtag-1', enabled: privacyEnabled }],
      onVimtagPrivacyChanged: () => () => undefined,
      onVimtagPrivacyStateChanged: () => () => undefined,
      setVimtagPrivacy: async (_cameraId: string, enabled: boolean) => {
        privacyEnabled = enabled;
        privacyCommands.push(enabled);
      },
    } as unknown as CameraAccessoryManager;
    const cameraUi = {
      allSensors: () => [siren],
      cameraDevice: () => ({ id: 'vimtag-1', name: 'VIMTAG OFICINA' }),
    } as unknown as CameraUiAdapter;
    const injectedConnect = ((_options: unknown) => {
      queueMicrotask(() => { client.setConnected(true); client.emit('connect'); });
      return client;
    }) as unknown as typeof mqttConnect;
    const bridge = new MqttPtzBridge(cameraUi, accessoryManager, new Diagnostics(), t.root, injectedConnect);
    await bridge.configure({ host: '127.0.0.1', speakerAlertsOnly: true });
    await new Promise(resolve => setTimeout(resolve, 10));

    assert.equal(client.published.filter(item => item.topic.startsWith('homeassistant/siren/') && item.topic.endsWith('/config')).length, 1);
    const privacyConfig = client.published.find(item => item.topic.startsWith('homeassistant/switch/') && item.topic.endsWith('/config') && item.payload);
    assert.ok(privacyConfig, 'Vimtag privacy mode must be published as a Home Assistant switch');
    const parsed = JSON.parse(privacyConfig.payload) as { name: string; icon: string; command_topic: string; state_topic: string };
    assert.equal(parsed.name, 'Modo privacidad VIMTAG OFICINA');
    assert.equal(parsed.icon, 'mdi:eye-off');
    client.emit('message', parsed.command_topic, Buffer.from('ON'), { retain: false });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(privacyCommands, [true]);
    assert.ok(client.published.some(item => item.topic === parsed.state_topic && item.payload === 'ON' && item.retain));
    assert.equal((await bridge.snapshot()).ptzSwitches, 0);
    await bridge.close();
  } finally { await t.close(); }
});

test('MQTT bridge exports Vimtag siren and handles instant ON/OFF commands', async () => {
  const t = await temporary();
  try {
    const client = new FakeMqttClient();
    const sirenCommands: boolean[] = [];
    const sirenStateListeners = new Set<(cameraId: string, enabled: boolean) => void>();
    const accessoryManager = {
      snapshot: async () => [],
      onPtzPatrolStateChanged: () => () => undefined,
      vimtagSirenCameras: () => [{ cameraId: 'vimtag-1', enabled: false }],
      onVimtagSirenChanged: () => () => undefined,
      onVimtagSirenStateChanged: (listener: (cameraId: string, enabled: boolean) => void) => {
        sirenStateListeners.add(listener);
        return () => { sirenStateListeners.delete(listener); };
      },
      setVimtagSiren: async (cameraId: string, enabled: boolean) => {
        sirenCommands.push(enabled);
        for (const listener of sirenStateListeners) listener(cameraId, enabled);
      },
    } as unknown as CameraAccessoryManager;
    const cameraUi = {
      allSensors: () => [],
      cameraDevice: () => ({ id: 'vimtag-1', name: 'VIMTAG COCHERA' }),
    } as unknown as CameraUiAdapter;
    const injectedConnect = ((_options: unknown) => {
      queueMicrotask(() => { client.setConnected(true); client.emit('connect'); });
      return client;
    }) as unknown as typeof mqttConnect;
    const bridge = new MqttPtzBridge(cameraUi, accessoryManager, new Diagnostics(), t.root, injectedConnect);
    await bridge.configure({ host: '127.0.0.1', speakerAlertsOnly: true });
    await new Promise(resolve => setTimeout(resolve, 10));

    const sirenConfig = client.published.find(item => item.topic.startsWith('homeassistant/siren/') && item.topic.endsWith('/config') && item.payload);
    assert.ok(sirenConfig, 'Vimtag siren must be published as a Home Assistant siren');
    const parsed = JSON.parse(sirenConfig.payload) as { name: string; icon: string; command_topic: string; state_topic: string; payload_on: string; payload_off: string };
    assert.equal(parsed.name, 'Sirena VIMTAG COCHERA');
    assert.equal(parsed.icon, 'mdi:alarm-light');
    assert.equal(parsed.payload_on, 'ON');
    assert.equal(parsed.payload_off, 'OFF');
    assert.equal((await bridge.snapshot()).entities, 1);

    client.emit('message', parsed.command_topic, Buffer.from('ON'), { retain: false });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(sirenCommands, [true]);
    assert.equal(client.published.filter(item => item.topic === parsed.state_topic).at(-1)?.payload, 'ON');

    client.emit('message', parsed.command_topic, Buffer.from('{"state":"OFF"}'), { retain: false });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(sirenCommands, [true, false]);
    assert.equal(client.published.filter(item => item.topic === parsed.state_topic).at(-1)?.payload, 'OFF');

    await bridge.close();
  } finally { await t.close(); }
});
