import assert from 'node:assert/strict';
import test from 'node:test';
import { adminSchema } from '../src/camera-ui/adminSchema.ts';
import { cameraSettingsSchema } from '../src/camera-ui/cameraSettingsSchema.ts';

test('global plugin settings expose diagnostics while HomeKit controls live on each camera', () => {
  const storage = { values: { adminLanguage: 'ES' }, setValue: async () => undefined };
  const schemas = adminSchema({} as never, { error: () => undefined } as never, storage as never);
  const hiddenKeys = ['videoCameraId', 'videoFixturePath', 'captureVideoMediaSample', 'captureAudioLab',
    'feature.audio.opusExperimental', 'feature.video.hevcExperimental', 'disableExperimentalFlags',
    'admin.videoDiagnostics', 'admin.audioDiagnostics', 'admin.featureFlags', 'admin.diagnostics',
    'diagnosticCameraId', 'diagnosticMinutes', 'diagnosticModeSelection', 'diagnosticMode', 'applyDiagnosticMode',
    'exportDiagnosticBundle', 'diagnosticDownload', 'gitHubUpdateStatus', 'checkGitHubUpdate', 'applyGitHubUpdate'];
  for (const key of hiddenKeys) assert.equal(schemas.some(schema => schema.key === key), false, `${key} should be hidden from regular Admin`);
  for (const key of ['admin.overview', 'admin.cameras', 'admin.sessions', 'admin.accessories', 'admin.versions',
    'homeKitCameraId', 'homeKitSourceId', 'enableHomeKitCamera', 'homeKitPairingQr', 'homeKitPairingCode',
    'homeKitMqttHost', 'homeKitMqttPassword', 'saveHomeKitMqtt']) {
    assert.equal(schemas.some(schema => schema.key === key), false, `${key} should not appear in global plugin settings`);
  }
  assert.deepEqual(schemas.map(schema => schema.key), ['homekit4kMqttHost', 'homekit4kMqttPort', 'homekit4kMqttUser', 'homekit4kMqttPassword',
    'homekit4kMqttTls', 'homekit4kMqttDiscovery', 'homekit4kMqttSpeakerOnly', 'homekit4kConnectMqtt', 'adminLanguage', 'homeKitVimtagUsername', 'homeKitVimtagPassword', 'homeKitVimtagImported', 'homeKitVimtagCameraMap', 'homeKitTalkbackRoutes', 'homekit4kGlobalDiagnosticMode',
    'homekit4kGlobalLogPreview', 'homekit4kRefreshGlobalLog', 'homekit4kDownloadGlobalLog',
    'homekit4kGlobalLogDownloadUrl', 'ptzCameraId', 'homeKitPtzUiBlocker',
    'homeKitPtzState', 'homeKitPtzPatrolEnabled', 'homeKitPtzEnabled', 'homeKitPtzAutotrackingNote']);
});

test('per-camera Camera.UI form retains source selection, QR, unpublish, and unlink controls', async () => {
  const camera = { id: 'cam-1', sources: [{ _id: 'main', name: 'Main' }], streamSource: { _id: 'main' } };
  const called: string[] = [];
  const admin = {
    snapshot: async () => ({ accessories: [{ cameraId: 'cam-1', published: true }] }),
    accessoryPairingQr: async () => 'qr-image',
    accessoryPairing: async () => ({ manualCode: '111-22-333' }),
    unlinkHomeKitCamera: async () => { called.push('unlink'); },
    disableHomeKitCamera: async () => { called.push('stop'); },
  };
  const fields = cameraSettingsSchema(camera as never, admin as never, async () => undefined);
  assert.ok(fields.some(field => field.key === 'homekit4kSource'));
  const qr = fields.find(field => field.key === 'homekit4kQr');
  assert.equal(qr?.type, 'string');
  if (qr?.type === 'string') assert.equal(await qr.onGet?.(), 'qr-image');
  for (const key of ['homekit4kState', 'homekit4kPin', 'homekit4kUnlink', 'homekit4kStop']) {
    assert.ok(fields.some(field => field.key === key), `${key} stays with its camera`);
  }
  const unlink = fields.find(field => field.key === 'homekit4kUnlink');
  const stop = fields.find(field => field.key === 'homekit4kStop');
  if (unlink?.type === 'submit') await unlink.onClick({});
  if (stop?.type === 'submit') await stop.onClick({});
  assert.deepEqual(called, ['unlink', 'stop']);
});

test('Camera.UI submit fields work in both browser and nested SDK payloads', async () => {
  const connections: unknown[] = [];
  const files: unknown[] = [];
  const admin = {
    configureMqtt: async (settings: unknown) => { connections.push(settings); },
    setSpeakerAlertAudio: async (id: string, file: string) => { files.push([id, file]); },
  };
  const global = adminSchema(admin as never, {} as never, { values: {} } as never)
    .find(field => field.key === 'homekit4kConnectMqtt');
  const camera = cameraSettingsSchema({ id: 'jardin', name: 'Vimtag Jardín', sources: [] } as never,
    admin as never, async () => undefined).find(field => field.key === 'homekit4kImportSpeakerAlertAudio');
  assert.equal(global?.type, 'submit');
  assert.equal(camera?.type, 'submit');
  const mqttFields = { homekit4kMqttHost: 'broker.local', homekit4kMqttUser: 'test', homekit4kMqttPort: 1883 };
  const audioFields = { homekit4kSpeakerAlertAudio: '/audio/alert.mp3' };
  for (const input of [mqttFields, { config: mqttFields }]) {
    assert.equal((await global.onClick(input))?.toast?.type, 'success');
  }
  assert.deepEqual(connections, Array.from({ length: 2 }, () => ({
    host: 'broker.local', username: 'test', port: 1883, tls: false, password: undefined,
    discoveryPrefix: undefined, speakerAlertsOnly: true,
  })));
  for (const input of [audioFields, { config: audioFields }]) {
    assert.equal((await camera.onClick(input))?.toast?.type, 'success');
  }
  assert.deepEqual(files, [['jardin', '/audio/alert.mp3'], ['jardin', '/audio/alert.mp3']]);
});
