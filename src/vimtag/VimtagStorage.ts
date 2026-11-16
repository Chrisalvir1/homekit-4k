import { open } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { crc32 } from 'node:zlib';
import { decode } from '@msgpack/msgpack';
import type { DeviceStorage } from '@camera.ui/sdk';
import { record } from '../persistence/AtomicJsonStore.ts';

const MAX_STORE_BYTES = 64 * 1024;
const MAG = Buffer.from('CUI1');

export async function importSavedVimtagAccount(storagePath: string, storage: Pick<DeviceStorage, 'values' | 'save'>): Promise<boolean> {
  const root = resolve(storagePath);
  if (basename(root) !== 'camera-ui-homekit-4k' || basename(dirname(root)) !== '@chrisalvir1') return false;
  const canImport = () => {
    const values = storage.values;
    return values.homeKitVimtagImported !== true && !values.homeKitVimtagUsername && !values.homeKitVimtagPassword;
  };
  if (!canImport()) return false;
  const path = join(dirname(dirname(root)), '@local', 'camera-ui-vimtag', 'volume', 'store.cui');
  const file = await open(path, 'r').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!file) return false;

  let contents: Buffer;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 9 || info.size > MAX_STORE_BYTES) return false;
    contents = Buffer.alloc(info.size);
    const { bytesRead } = await file.read(contents, 0, contents.length, 0);
    if (bytesRead !== contents.length) return false;
  } finally {
    await file.close();
  }
  const body = contents.subarray(4, -4);
  if (!contents.subarray(0, 4).equals(MAG) || crc32(body) !== contents.readUInt32LE(contents.length - 4)) return false;
  const decoded: unknown = decode(body);
  if (!record(decoded) || !record(decoded.plugin)) return false;
  const { username, password } = decoded.plugin;
  if (typeof username !== 'string' || !username.trim() || typeof password !== 'string' || !password || !canImport()) return false;

  const values = storage.values;
  const imported = { homeKitVimtagUsername: username.trim(), homeKitVimtagPassword: password, homeKitVimtagImported: true };
  const previous = Object.fromEntries(Object.keys(imported).map(key => [key, values[key]]));
  Object.assign(values, imported);
  try { await storage.save(); }
  catch (error) {
    for (const [key, value] of Object.entries(imported)) {
      if (storage.values[key] !== value) continue;
      if (previous[key] === undefined) delete storage.values[key];
      else storage.values[key] = previous[key];
    }
    throw error;
  }
  return true;
}
