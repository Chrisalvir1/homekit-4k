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

test('per-camera export returns before a long probe completes, prevents duplicate jobs and exposes sanitized failure', async () => {
  let calls = 0; let reject!: (error: Error) => void;
  const task = new Promise<void>((_, fail) => { reject = fail; });
  const schemas = cameraSettingsSchema(mockCamera(), { snapshot: async () => ({ accessories: [] }) } as never, async source => {
    assert.equal(source, 'source-main'); calls++; await task;
  }, { exportWaitMs: 50 });
  const button = schemas.find(item => item.key === 'homekit4kExport'); const status = schemas.find(item => item.key === 'homekit4kState');
  assert.ok(button?.type === 'submit' && status?.type === 'string');
  await button.onClick({}); await button.onClick({}); assert.equal(calls, 1);
  reject(new Error('probe failed rtsp://user:secret@127.0.0.1/test'));
  await new Promise(resolve => setImmediate(resolve));
  const result = String(await status.onGet?.()); assert.match(result, /probe failed/); assert.ok(!result.includes('secret'));
});

test('per-camera export awaits publication and yields QR immediately without requiring modal reload', async () => {
  let published = false;
  const liveQr = 'data:image/svg+xml;base64,fixture-live-qr';
  const schemas = cameraSettingsSchema(mockCamera('office-cam'), {
    accessoryPairingQr: async () => (published ? liveQr : 'data:image/svg+xml;base64,fixture-placeholder'),
    snapshot: async () => ({ accessories: [{ cameraId: 'office-cam', published, paired: false }] }),
    accessoryPairing: async () => (published ? { manualCode: '111-22-333' } : undefined),
  } as never, async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
    published = true;
  });
  const button = schemas.find(item => item.key === 'homekit4kExport');
  const qr = schemas.find(item => item.key === 'homekit4kQr');
  const pin = schemas.find(item => item.key === 'homekit4kPin');
  assert.ok(button?.type === 'submit' && qr?.type === 'string' && pin?.type === 'string');

  // Before clicking export, onGet gives placeholder (never empty string)
  assert.equal(await qr.onGet?.(), 'data:image/svg+xml;base64,fixture-placeholder');

  // Clicking export awaits the publication job
  const response = await button.onClick({});
  assert.equal(response?.toast?.type, 'success');
  assert.match(response?.toast?.message ?? '', /¡Cámara exportada a HomeKit!/);

  // When onClick completes, onGet immediately returns the live QR and PIN
  assert.equal(await qr.onGet?.(), liveQr);
  assert.equal(await pin.onGet?.(), '111-22-333');
});

test('brandedHomeKitPlaceholderQr generates valid SVG data URIs with appropriate badges and styling', () => {
  const unexported = brandedHomeKitPlaceholderQr('NO EXPORTADA', ['Línea 1', 'Línea 2'], 'LISTA', 'Test Cam', 'info');
  assert.match(unexported, /^data:image\/svg\+xml;base64,/);
  const unexportedSvg = Buffer.from(unexported.split(',')[1]!, 'base64').toString('utf8');
  assert.match(unexportedSvg, /NO EXPORTADA/);
  assert.match(unexportedSvg, /Test Cam/);
  assert.match(unexportedSvg, /LISTA/);
  assert.match(unexportedSvg, /stroke="#3B82F6"/);

  const paired = brandedHomeKitPlaceholderQr('EMPAREJADA', ['Vinculada a HomeKit'], 'EMPAREJADA', 'Test Cam', 'success');
  const pairedSvg = Buffer.from(paired.split(',')[1]!, 'base64').toString('utf8');
  assert.match(pairedSvg, /EMPAREJADA/);
  assert.match(pairedSvg, /stroke="#10B981"/);
});
