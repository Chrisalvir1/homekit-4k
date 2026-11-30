import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { temporary } from './helpers.ts';
import { IdentityStore } from '../src/identity/IdentityStore.ts';
import { AccessoryConfigStore } from '../src/accessories/AccessoryConfigStore.ts';
import { FeatureFlagStore } from '../src/config/FeatureFlagStore.ts';
import { MqttSettingsStore } from '../src/mqtt/MqttSettingsStore.ts';

test('v0.6.61 saved camera identities, audio, PTZ, MQTT and HEVC settings remain byte-identical on upgrade', async () => {
  const t = await temporary();
  try {
    const h264 = {
      exportEnabled: true, exportStoppedByUser: false, recordingAudioDefaultInitialized: true,
      recordingAudioPolicyVersion: 2, sourceId: 'source-gate', videoMode: 'CLASSIC_H264',
      ptzEnabled: true, patrolEnabled: false, patrolIntervalSeconds: 30,
      presets: [{ name: 'Entrance', position: { pan: 0.2, tilt: -0.3, zoom: 0.8 },
        savedAt: '2026-11-18T00:00:00.000Z', includeInPatrol: true }, null, null, null, null],
      defaultPreset: 0, tracking: { person: true, animal: false, vehicle: true },
    };
    const hevc = {
      exportEnabled: true, exportStoppedByUser: false, recordingAudioDefaultInitialized: true,
      recordingAudioPolicyVersion: 2, sourceId: 'source-patio', videoMode: 'HKSV3_LOCAL_HEVC',
      ptzEnabled: false, patrolEnabled: false, patrolIntervalSeconds: 15,
      presets: [null, null, null, null, null],
      tracking: { person: true, animal: true, vehicle: false },
    };
    const snapshots: Record<string, object> = {
      'identity/identities.json': { schemaVersion: 1, identities: {
        'gate-h264': { accessoryId: 'stable-accessory-gate', createdAt: '2026-11-01T00:00:00.000Z' },
        'patio-hevc': { accessoryId: 'stable-accessory-patio', createdAt: '2026-11-01T00:00:00.000Z' },
      } },
      'accessories/config.json': { schemaVersion: 1, cameras: { 'gate-h264': h264, 'patio-hevc': hevc } },
      'config/features.json': { schemaVersion: 1, global: { 'audio.classicTimestampFix': true },
        cameras: { 'patio-hevc': { 'video.hevcExperimental': true } } },
      'mqtt/settings.json': { host: 'mqtt.local', port: 1883, tls: false, username: 'homekit',
        password: 'fixture-not-a-real-secret', baseTopic: 'homekit4k',
        discoveryPrefix: 'homeassistant', discoveryIds: ['camera_gate', 'camera_patio'], speakerAlertsOnly: true },
    };
    const preserved = new Map<string, { bytes: Buffer; inode: number; modified: number }>();
    for (const [relative, value] of Object.entries(snapshots)) {
      const path = join(t.root, relative);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
      const info = await stat(path);
      preserved.set(relative, { bytes: await readFile(path), inode: info.ino, modified: info.mtimeMs });
    }

    const identities = new IdentityStore(t.root);
    assert.equal((await identities.getOrCreate('gate-h264')).accessoryId, 'stable-accessory-gate');
    assert.equal((await identities.getOrCreate('patio-hevc')).accessoryId, 'stable-accessory-patio');
    await identities.migrate();

    const cameras = new AccessoryConfigStore(t.root);
    assert.deepEqual(await cameras.exportEnabled(), ['gate-h264', 'patio-hevc']);
    assert.deepEqual(await cameras.get('gate-h264'), h264);
    assert.deepEqual(await cameras.get('patio-hevc'), hevc);

    const flags = new FeatureFlagStore(t.root);
    assert.equal(await flags.enabled('audio.classicTimestampFix', 'gate-h264'), true);
    assert.equal(await flags.enabled('video.hevcExperimental', 'patio-hevc'), true);

    const mqtt = await new MqttSettingsStore(t.root).get();
    assert.equal(mqtt.password, 'fixture-not-a-real-secret');
    assert.deepEqual(mqtt.discoveryIds, ['camera_gate', 'camera_patio']);

    for (const [relative, before] of preserved) {
      const path = join(t.root, relative);
      const after = await stat(path);
      assert.deepEqual(await readFile(path), before.bytes, `${relative} content changed`);
      assert.equal(after.ino, before.inode, `${relative} replaced on disk`);
      assert.equal(after.mtimeMs, before.modified, `${relative} rewritten on disk`);
    }
  } finally {
    await t.close();
  }
});
