import { test } from 'node:test';
import assert from 'node:assert/strict';
import { API_EVENT, getContractValidationErrors, validateContractConsistency } from '@camera.ui/sdk';
import HomeKit4K from '../src/index.ts';
import { contract } from '../contract.ts';
import { temporary, mockHost, mockCamera } from './helpers.ts';
import { cameraSettingsSchema } from '../src/camera-ui/cameraSettingsSchema.ts';
test('real SDK entry instantiates, contract validates, metadata stays live and no media starts', async () => {
  const t = await temporary();
  try {
    const h = mockHost(t.root); const plugin = new HomeKit4K(h.logger, h.api, h.storage);
    assert.deepEqual(getContractValidationErrors(contract), []); validateContractConsistency(contract);
    // Camera.UI can assign a camera before it emits the lifecycle start event.
    // The first assignment must await startup before the accessory manager sees it.
    const camera = mockCamera(); const hapStates: boolean[] = [];
    const reconcile = plugin.accessories.cameraAvailable.bind(plugin.accessories);
    plugin.accessories.cameraAvailable = async id => { hapStates.push(plugin.hap.initialized); await reconcile(id); };
    await plugin.configureCameras([camera]);
    assert.equal(plugin.hap.initialized, true, JSON.stringify({ hap: plugin.hap.state, errors: h.logs }));
    assert.ok(hapStates.length >= 1);
    assert.ok(hapStates.every(Boolean));
    let snapshot = await plugin.admin.snapshot();
    assert.equal(snapshot.overview.cameras, 1); assert.equal(snapshot.overview.activeSessions, 0);
    assert.equal(snapshot.cameras[0]!.homekitState, 'NOT_PUBLISHED');
    assert.equal(snapshot.overview.cameraUiVersion, null);
    assert.equal(plugin.hap.available, true); assert.ok(['NATIVE', 'PORTABLE'].includes(plugin.hap.cryptoProvider));
    assert.equal(plugin.recording.available, false);
    Object.assign(camera, { name: 'Renamed at host', connected: false });
    snapshot = await plugin.admin.snapshot();
    assert.equal(snapshot.cameras[0]!.name, 'Renamed at host'); assert.equal(snapshot.cameras[0]!.connected, false);
    const identity = await plugin.identities.getOrCreate(camera.id);
    await plugin.onCameraReleased(camera.id);
    assert.deepEqual(await plugin.identities.getOrCreate(camera.id), identity);
    const messages = (await plugin.admin.snapshot()).diagnostics.map(item => item.message);
    assert.equal(messages.includes('HAP runtime is not initialized'), false);
    await Promise.all([plugin.stop(), plugin.stop()]);
    assert.equal(h.events.listenerCount(API_EVENT.SHUTDOWN), 0);
  } finally { await t.close(); }
});
test('admin schemas keep camera controls and leave diagnostics and updates to Camera.UI', async () => {
  const t = await temporary();
  try {
    const h = mockHost(t.root); const plugin = new HomeKit4K(h.logger, h.api, h.storage);
    await plugin.configureCameras([mockCamera()]);
    const fields = plugin.storageSchema;
    assert.ok(fields.some(f => f.key === 'adminLanguage'));
    assert.ok(fields.every(f => ['string', 'number', 'boolean', 'button', 'submit'].includes(f.type)));
    for (const key of ['admin.overview', 'admin.cameras', 'admin.sessions', 'admin.accessories', 'admin.versions',
      'admin.diagnostics', 'homeKitCameraId', 'homeKitSourceId', 'enableHomeKitCamera', 'homeKitPairingState',
      'homeKitPairingQr', 'homeKitPairingCode', 'disableHomeKitCamera', 'unlinkHomeKitCamera', 'homeKitMqttHost',
      'homeKitMqttPassword', 'saveHomeKitMqtt', 'exportDiagnosticBundle', 'gitHubUpdateStatus', 'applyGitHubUpdate']) {
      assert.equal(fields.some(f => f.key === key), false, `${key} should not be in global plugin settings`);
    }
    const perCamera = cameraSettingsSchema(mockCamera(), plugin.admin, async () => undefined);
    assert.ok(perCamera.some(field => field.key === 'homekit4kQr'));
    assert.ok(perCamera.some(field => field.key === 'homekit4kUnlink'));
    assert.equal(fields.some(f => /^homeKitPtz(?:Move|zoom|Stop|Preset)|^saveHomeKitPtzPreset|^setHomeKitPtzDefault|^deleteHomeKitPtzPosition|^moveHomeKitPtzPreset|^returnHomeKitPtzDefault/u.test(f.key)), false,
      'Admin must not expose PTZ position editing or movement without its required live video interface');
    const disableFlags = fields.find(f => f.key === 'disableExperimentalFlags');
    assert.equal(disableFlags, undefined);
    const savedFlags = await plugin.flags.snapshot();
    assert.deepEqual(savedFlags.global, {}, 'unused experimental flags are absent from persisted global settings');
    await plugin.stop();
  } finally { await t.close(); }
});

test('camera batch configures later cameras after one camera fails provisioning', async () => {
  const t = await temporary();
  const host = mockHost(t.root);
  const plugin = new HomeKit4K(host.logger, host.api, host.storage);
  try {
    const provisioned: string[] = [];
    plugin.accessories.provisionIfNeeded = async id => {
      if (id === 'broken-camera') throw new Error('simulated provisioning failure');
      provisioned.push(id);
      return true;
    };
    await plugin.configureCameras([mockCamera('broken-camera'), mockCamera('healthy-camera')]);
    assert.deepEqual(provisioned, ['healthy-camera']);
    assert.ok(host.logs.some(log => log.includes('simulated provisioning failure')));
  } finally {
    await plugin.stop();
    await t.close();
  }
});
