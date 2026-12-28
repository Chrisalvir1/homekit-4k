import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Accessory, AccessoryInfo, Categories, HAPStorage, PermissionTypes, uuid } from '@homebridge/hap-nodejs';

const sharedDir = mkdtempSync(join(tmpdir(), 'hk4k-hap240-config-'));
HAPStorage.setCustomStoragePath(sharedDir);
after(() => rmSync(sharedDir, { recursive: true, force: true }));

function withTempStorage(run: (dir: string) => Promise<void> | void) {
  return async () => {
    await run(sharedDir);
  };
}

test('HAP 2.4.0 AccessoryInfo loads and saves v0.6.31 pairing files without changing identity or pairing material', withTempStorage(async dir => {
  const username = 'AA:BB:CC:DD:EE:66';
  const key = AccessoryInfo.persistKey(username);
  const original = AccessoryInfo.create(username);
  original.displayName = 'Cochera Test';
  original.category = Categories.CAMERA;
  original.pincode = '123-45-678';
  const clientKey = Buffer.alloc(32, 0x42);
  original.addPairedClient('apple-home-hub-test', clientKey, PermissionTypes.ADMIN);
  await original.save();

  const file = join(dir, key);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const persistedBefore = JSON.parse(readFileSync(file, 'utf8')) as { signPk: string; pairedClients: Record<string, string> };

  // Re-initialize storage path to force reload from disk.
  HAPStorage.storage().initSync({ dir });
  const reloaded = AccessoryInfo.load(username);
  assert.ok(reloaded);
  assert.equal(reloaded.signPk.toString('hex'), persistedBefore.signPk);
  assert.equal(reloaded.pairedClients['apple-home-hub-test']?.publicKey.toString('hex'), clientKey.toString('hex'));

  await reloaded.save();
  const persistedAfter = JSON.parse(readFileSync(file, 'utf8')) as { signPk: string; pairedClients: Record<string, string> };
  assert.equal(persistedAfter.signPk, persistedBefore.signPk);
  assert.deepEqual(persistedAfter.pairedClients, persistedBefore.pairedClients);
}));

test('HAP 2.4.0 AccessoryInfo persists configVersion increment asynchronously with atomic storage', withTempStorage(async dir => {
  const username = 'AA:BB:CC:DD:EE:77';
  const info = AccessoryInfo.create(username);
  info.displayName = 'Recámara Test';
  info.category = Categories.CAMERA;
  info.pincode = '234-56-789';
  const changed = info.checkForCurrentConfigurationNumberIncrement([{ aid: 1, services: [{ type: '3E', iid: 1, characteristics: [] }] }], true);
  assert.equal(changed, true);
  await info.save();

  const file = join(dir, AccessoryInfo.persistKey(username));
  const persisted = JSON.parse(readFileSync(file, 'utf8')) as { configVersion: number; configHash: string };
  assert.ok(persisted.configVersion >= 2);
  assert.ok(persisted.configHash.length > 0);
}));

test('HAP 2.4.0 Accessory.unpublish cancels pending controller saves even if advertiser destroy fails', withTempStorage(async () => {
  const accessory = new Accessory('Unpublish Test', uuid.generate('hk4k-unpublish-cancel'));
  let cancelled = 0;
  let destroyed = 0;
  const origCancel = accessory.controllerStorage.cancelPendingSave.bind(accessory.controllerStorage);
  accessory.controllerStorage.cancelPendingSave = () => { cancelled++; origCancel(); };
  (accessory as unknown as { _advertiser?: { destroy(): Promise<void> } })._advertiser = {
    async destroy() { destroyed++; throw new Error('advertiser destroy failure'); },
  };
  await assert.rejects(() => accessory.unpublish(), /advertiser destroy failure/);
  assert.equal(cancelled, 1);
  assert.equal(destroyed, 1);
}));

test('HAP 2.4.0 AccessoryInfo handles unreadable JSON files safely without overwriting them', withTempStorage(dir => {
  const username = 'AA:BB:CC:DD:EE:88';
  const key = AccessoryInfo.persistKey(username);
  const file = join(dir, key);
  writeFileSync(file, '{corrupt json');
  HAPStorage.storage().initSync({ dir });
  assert.equal(AccessoryInfo.load(username), null);
  assert.equal(readFileSync(file, 'utf8'), '{corrupt json');
}));
