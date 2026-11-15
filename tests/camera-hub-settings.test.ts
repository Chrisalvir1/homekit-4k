import assert from 'node:assert/strict';
import test from 'node:test';
import { cameraSettingsSchema } from '../src/camera-ui/cameraSettingsSchema.ts';
import { brandedHomeKitPlaceholderQr } from '../src/accessories/CameraAccessoryManager.ts';
import { mockCamera } from './helpers.ts';

test('per-camera Hub form routes its branded QR and PIN to that camera without global Admin selectors', async () => {
  const requested: string[] = [];
  const schemas = cameraSettingsSchema(mockCamera('hevc-camera'), {
    accessoryPairingQr: async (id: string) => { requested.push(id); return 'data:image/svg+xml;base64,fixture'; },
    accessoryPairing: async (id: string) => { requested.push(id); return { manualCode: '123-45-679' }; },
  } as never, async () => undefined);
  const qr = schemas.find(item => item.key === 'homekit4kQr'); const pin = schemas.find(item => item.key === 'homekit4kPin');
  assert.ok(qr?.type === 'string' && pin?.type === 'string');
  assert.ok('format' in qr); assert.equal(qr.format, 'image'); assert.equal(await qr.onGet?.(), 'data:image/svg+xml;base64,fixture');
  assert.equal(await pin.onGet?.(), '123-45-679'); assert.deepEqual(requested, ['hevc-camera', 'hevc-camera']);
});

test('per-camera export button is removed and changing video source triggers automatic re-export', async () => {
  let publishedSource = '';
  const schemas = cameraSettingsSchema(mockCamera(), { snapshot: async () => ({ accessories: [] }) } as never, async source => {
    publishedSource = source;
  });
  const exportButton = schemas.find(item => item.key === 'homekit4kExport');
  assert.equal(exportButton, undefined, 'homekit4kExport button must be eliminated because cameras auto-export');
  const sourceField = schemas.find(item => item.key === 'homekit4kSource');
  assert.ok(sourceField?.type === 'string');
  if ('onSet' in sourceField && typeof sourceField.onSet === 'function') {
    await sourceField.onSet('source-secondary', 'source-main');
    assert.equal(publishedSource, 'source-secondary');
  }
});

test('per-camera Hub form provides QR and PIN automatically on camera load', async () => {
  const liveQr = 'data:image/svg+xml;base64,fixture-live-qr';
  const schemas = cameraSettingsSchema(mockCamera('office-cam'), {
    accessoryPairingQr: async () => liveQr,
    snapshot: async () => ({ accessories: [{ cameraId: 'office-cam', published: true, paired: false }] }),
    accessoryPairing: async () => ({ manualCode: '111-22-333' }),
  } as never, async () => undefined);
  const qr = schemas.find(item => item.key === 'homekit4kQr');
  const pin = schemas.find(item => item.key === 'homekit4kPin');
  assert.ok(qr?.type === 'string' && pin?.type === 'string');
  assert.equal(await qr.onGet?.(), liveQr);
  assert.equal(await pin.onGet?.(), '111-22-333');
});

test('per-camera Hub form explains the confirmed H.264 2K conversion plan', async () => {
  const schemas = cameraSettingsSchema(mockCamera('two-k-h264'), {
    snapshot: async () => ({ accessories: [{ cameraId: 'two-k-h264', videoMode: 'CLASSIC_H264', videoCodec: 'H264', width: 2560, height: 1440 }] }),
  } as never, async () => undefined);
  const plan = schemas.find(item => item.key === 'homekit4kVideoCompatibility');
  assert.ok(plan?.type === 'string');
  if ('onGet' in plan && typeof plan.onGet === 'function') {
    const message = await plan.onGet();
    assert.match(String(message), /2560×1440/);
    assert.match(String(message), /1920×1080/);
    assert.match(String(message), /H\.265\/HEVC/);
  }
});

test('brandedHomeKitPlaceholderQr generates valid SVG data URIs with appropriate badges and styling', () => {
  const configuring = brandedHomeKitPlaceholderQr('CONFIGURANDO', ['Iniciando...'], 'CONFIGURANDO', 'Test Cam', 'info');
  assert.match(configuring, /^data:image\/svg\+xml;base64,/);
  const configuringSvg = Buffer.from(configuring.split(',')[1]!, 'base64').toString('utf8');
  assert.match(configuringSvg, /CONFIGURANDO/);
  assert.match(configuringSvg, /Test Cam/);

  const paired = brandedHomeKitPlaceholderQr('EMPAREJADA', ['Vinculada a HomeKit'], 'EMPAREJADA', 'Test Cam', 'success');
  const pairedSvg = Buffer.from(paired.split(',')[1]!, 'base64').toString('utf8');
  assert.match(pairedSvg, /EMPAREJADA/);
  assert.match(pairedSvg, /stroke="#10B981"/);
});


test('manual retry queues publication instead of waiting for slow media probes', async () => {
  const requested: string[] = [];
  const camera = mockCamera('retry-camera');
  camera.sources.push({ ...camera.sources[0]!, _id: 'source-secondary' });
  const schemas = cameraSettingsSchema(camera, {
    snapshot: async () => ({ accessories: [{ cameraId: 'retry-camera', sourceId: 'source-secondary' }] }),
    queueHomeKitPublication: (cameraId: string, sourceId: string) => { requested.push(cameraId, sourceId); },
  } as never, async () => undefined);
  const retry = schemas.find(item => item.key === 'homekit4kRetryPublication');
  assert.ok(retry?.type === 'submit');
  const result = await retry.onClick?.({} as never);
  assert.deepEqual(requested, ['retry-camera', 'source-secondary']);
  assert.match(JSON.stringify(result), /Sondeo solicitado/);
  assert.doesNotMatch(JSON.stringify(result), /Accesorio publicado/);
});
