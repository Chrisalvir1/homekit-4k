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
