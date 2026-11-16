import type { CameraDevice } from '@camera.ui/sdk';
import { matchVimtagCamera } from '../src/vimtag/VimtagLights.ts';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { encode } from '@msgpack/msgpack';
import { importSavedVimtagAccount } from '../src/vimtag/VimtagStorage.ts';
import { temporary } from './helpers.ts';

test('imports the sibling Vimtag account once and preserves manually configured credentials', async () => {
  const t = await temporary();
  try {
    const saved = join(t.root, '@local', 'camera-ui-vimtag', 'volume');
    await mkdir(saved, { recursive: true });
    const body = Buffer.from(encode({ plugin: { username: 'lab@example.test', password: 'fixture-password' } }));
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32LE(crc32(body));
    await writeFile(join(saved, 'store.cui'), Buffer.concat([Buffer.from('CUI1'), body, checksum]));
    const root = join(t.root, '@chrisalvir1', 'camera-ui-homekit-4k');
    let saves = 0;
    const values: Record<string, unknown> = { homeKitVimtagUsername: 'manual@example.test' };
    const storage = { values, save: async () => { saves++; } };
    assert.equal(await importSavedVimtagAccount(root, storage), false);
    assert.equal(saves, 0);
    delete values.homeKitVimtagUsername;
    assert.equal(await importSavedVimtagAccount(root, storage), true);
    assert.equal(values.homeKitVimtagUsername, 'lab@example.test');
    assert.equal(values.homeKitVimtagPassword, 'fixture-password');
    delete values.homeKitVimtagUsername;
    delete values.homeKitVimtagPassword;
    assert.equal(await importSavedVimtagAccount(root, storage), false);
    assert.equal(saves, 1);
  } finally { await t.close(); }
});

test('links an existing Vimtag ONVIF camera by unique alias only when serial matching is unavailable', () => {
  const camera = { id: 'existing-homekit-camera-id', nativeId: 'onvif-id', name: 'Vimtag Jardín',
    info: { serialNumber: 'unrelated-onvif-id' } } as CameraDevice;
  const inventory = [{ id: 'SERIAL-1', name: 'JARDIN' }, { id: 'SERIAL-2', name: 'COCHERA' }];
  assert.deepEqual(matchVimtagCamera(camera, inventory, undefined, true), { id: 'SERIAL-1', match: 'alias' });
  assert.deepEqual(matchVimtagCamera({ ...camera, nativeId: 'SERIAL-2' }, inventory, undefined, true), { id: 'SERIAL-2', match: 'serial' });
  assert.equal(matchVimtagCamera(camera, [...inventory, { id: 'SERIAL-3', name: 'JARDIN' }], undefined, true), undefined);
  assert.equal(matchVimtagCamera(camera, inventory, 'MISSING', true), undefined);
  assert.equal(matchVimtagCamera(camera, inventory, undefined, false), undefined);
  assert.equal(matchVimtagCamera({ ...camera, name: 'Jardín' }, inventory, undefined, true), undefined);
});

test('a confirmed cloud alias can explicitly link a differently named camera', () => {
  const gym = { id: 'existing-gym-accessory', name: 'VIMTAG GYM' } as CameraDevice;
  const inventory = [{ id: 'fixture-gym', name: 'AREA DE CAFE' }, { id: 'fixture-other', name: 'SALA' }];
  assert.equal(matchVimtagCamera(gym, inventory, undefined, true), undefined);
  assert.deepEqual(matchVimtagCamera(gym, inventory, 'alias:Área de café'), { id: 'fixture-gym', match: 'override' });
  assert.equal(matchVimtagCamera(gym, [...inventory, { id: 'duplicate-cafe', name: 'Área de Café' }], 'alias:AREA DE CAFE'), undefined);
});
