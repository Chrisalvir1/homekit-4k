import assert from 'node:assert/strict';
import test from 'node:test';
import { cameraSettingsSchema } from '../src/camera-ui/cameraSettingsSchema.ts';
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
  });
  const button = schemas.find(item => item.key === 'homekit4kExport'); const status = schemas.find(item => item.key === 'homekit4kState');
  assert.ok(button?.type === 'submit' && status?.type === 'string');
  await button.onClick({}); await button.onClick({}); assert.equal(calls, 1);
  reject(new Error('probe failed rtsp://user:secret@127.0.0.1/test'));
  await new Promise(resolve => setImmediate(resolve));
  const result = String(await status.onGet?.()); assert.match(result, /probe failed/); assert.ok(!result.includes('secret'));
});
