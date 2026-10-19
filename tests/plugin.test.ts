import { test } from 'node:test';
import assert from 'node:assert/strict';
import { API_EVENT, getContractValidationErrors, validateContractConsistency } from '@camera.ui/sdk';
import HomeKit4K from '../src/index.ts';
import { contract } from '../contract.ts';
import { temporary, mockHost, mockCamera } from './helpers.ts';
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
test('admin schemas expose only supported fields; export uses host temporary download', async () => {
  const t = await temporary();
  try {
    const h = mockHost(t.root); const plugin = new HomeKit4K(h.logger, h.api, h.storage);
    await plugin.configureCameras([mockCamera()]);
    const fields = plugin.storageSchema;
    assert.ok(fields.some(f => f.key === 'admin.overview'));
    assert.ok(fields.every(f => ['string', 'number', 'boolean', 'button', 'submit'].includes(f.type)));
    const ptzUiBlocker = fields.find(f => f.key === 'homeKitPtzUiBlocker');
    assert.equal(ptzUiBlocker?.type, 'string');
    if (ptzUiBlocker?.type === 'string') assert.equal(await ptzUiBlocker.onGet?.(), 'BLOCKED_BY_CAMERA_UI_ADMIN_SDK');
    const pairingState = fields.find(f => f.key === 'homeKitPairingState');
    assert.equal(pairingState?.type, 'string');
    if (pairingState?.type === 'string') {
      const getSnapshot = plugin.admin.snapshot.bind(plugin.admin);
      h.storage.values.homeKitCameraId = 'lab-camera';
      plugin.admin.snapshot = async () => ({ accessories: [{ cameraId: 'lab-camera', paired: true }] } as never);
      const linked = JSON.parse(await pairingState.onGet?.() as string) as Array<{ pairingStatus: string }>;
      assert.equal(linked[0]?.pairingStatus, 'EMPAREJADO');
      plugin.admin.snapshot = async () => ({ accessories: [{ cameraId: 'lab-camera', paired: false }] } as never);
      const waiting = JSON.parse(await pairingState.onGet?.() as string) as Array<{ pairingStatus: string }>;
      assert.equal(waiting[0]?.pairingStatus, 'PENDIENTE DE EMPAREJAR');
      plugin.admin.snapshot = getSnapshot;
    }
    assert.equal(fields.some(f => /^homeKitPtz(?:Move|zoom|Stop|Preset)|^saveHomeKitPtzPreset|^setHomeKitPtzDefault|^deleteHomeKitPtzPosition|^moveHomeKitPtzPreset|^returnHomeKitPtzDefault/u.test(f.key)), false,
      'Admin must not expose PTZ position editing or movement without its required live video interface');
    const exportField = fields.find(f => f.key === 'exportDiagnosticBundle');
    assert.equal(exportField?.type, 'submit');
    const disableFlags = fields.find(f => f.key === 'disableExperimentalFlags');
    assert.equal(disableFlags?.type, 'submit');
    if (disableFlags?.type === 'submit') await disableFlags.onClick({});
    const savedFlags = await plugin.flags.snapshot();
    assert.deepEqual(Object.values(savedFlags.global), [false, false, false, false, false]);
    if (exportField?.type === 'submit') await exportField.onClick({});
    assert.equal(h.downloads(), 1);
    assert.ok(plugin.admin.getDownloadUrl().includes('temporary-test-token'));
    assert.ok(!JSON.stringify(await plugin.admin.snapshot()).includes('temporary-test-token'));
    const mode = fields.find(f => f.key === 'applyDiagnosticMode');
    if (mode?.type === 'submit') { await mode.onClick({ diagnosticModeSelection: 'TRACE', diagnosticMinutes: 15 });
      assert.equal(plugin.diagnostics.modes.get(), 'TRACE'); }
    await plugin.stop();
  } finally { await t.close(); }
});
