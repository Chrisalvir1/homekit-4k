import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { IdentityStore } from '../src/identity/IdentityStore.ts';
import { FeatureFlagStore, featureFlags } from '../src/config/FeatureFlagStore.ts';
import { VersionManager } from '../src/version/VersionManager.ts';
import { temporary } from './helpers.ts';
test('identity survives reload and concurrent creation, with owner-only permissions', async () => {
  const t = await temporary();
  try {
    const store = new IdentityStore(t.root);
    const ids = await Promise.all(Array.from({ length: 20 }, () => store.getOrCreate('camera')));
    assert.equal(new Set(ids.map(i => i.accessoryId)).size, 1);
    assert.deepEqual(await new IdentityStore(t.root).getOrCreate('camera'), ids[0]);
    assert.notEqual((await store.getOrCreate('another-camera')).accessoryId, ids[0]!.accessoryId);
    assert.equal((await stat(join(t.root, 'identity/identities.json'))).mode & 0o777, 0o600);
    assert.equal((await stat(join(t.root, 'identity'))).mode & 0o777, 0o700);
  } finally { await t.close(); }
});
test('migrates explicit v0 without regenerating identity', async () => {
  const t = await temporary();
  try {
    await mkdir(join(t.root, 'identity'));
    await writeFile(join(t.root, 'identity/identities.json'), JSON.stringify({ schemaVersion: 0, cameras: { camera: 'existing-accessory-id' } }));
    const store = new IdentityStore(t.root);
    await store.migrate();
    assert.equal((await store.getOrCreate('camera')).accessoryId, 'existing-accessory-id');
    assert.equal(JSON.parse(await readFile(join(t.root, 'identity/identities.json'), 'utf8')).schemaVersion, 1);
  } finally { await t.close(); }
});
test('existing identities and migrations do not rewrite unchanged state', async () => {
  const t = await temporary();
  try {
    const store = new IdentityStore(t.root);
    const identity = await store.getOrCreate('camera');
    const path = join(t.root, 'identity/identities.json');
    const before = await stat(path);
    await store.migrate();
    const ids = await Promise.all(Array.from({ length: 20 }, () => new IdentityStore(t.root).getOrCreate('camera')));
    assert.ok(ids.every(id => id.accessoryId === identity.accessoryId));
    const after = await stat(path);
    assert.equal(after.ino, before.ino, 'no atomic replacement for unchanged identities');
    assert.equal(after.mtimeMs, before.mtimeMs);
  } finally { await t.close(); }
});
test('a full disk allows existing identity reads but never invents a successfully saved new identity', async context => {
  const t = await temporary();
  try {
    const store = new IdentityStore(t.root);
    const identity = await store.getOrCreate('existing-camera');
    const path = join(t.root, 'identity/identities.json');
    const before = await readFile(path, 'utf8');
    let writes = 0;
    context.mock.method(fsPromises, 'open', async () => {
      writes++;
      throw Object.assign(new Error('simulated disk full'), { code: 'ENOSPC' });
    });
    syncBuiltinESMExports();
    await store.migrate();
    assert.deepEqual(await store.getOrCreate('existing-camera'), identity);
    assert.equal(writes, 0);
    await assert.rejects(store.getOrCreate('new-camera'), { code: 'ENOSPC' });
    assert.equal(writes, 1);
    assert.equal(await readFile(path, 'utf8'), before);
    assert.deepEqual(await store.getOrCreate('existing-camera'), identity);
    context.mock.restoreAll(); syncBuiltinESMExports();
    const created = await store.getOrCreate('new-camera');
    assert.notEqual(created.accessoryId, identity.accessoryId);
    assert.deepEqual(await new IdentityStore(t.root).getOrCreate('new-camera'), created);
  } finally {
    context.mock.restoreAll(); syncBuiltinESMExports();
    await t.close();
  }
});
test('fails closed on corrupt/future state and does not overwrite it', async () => {
  const t = await temporary();
  try {
    await mkdir(join(t.root, 'identity'));
    const path = join(t.root, 'identity/identities.json');
    for (const raw of ['{broken', '{"schemaVersion":99,"identities":{}}']) {
      await writeFile(path, raw);
      await assert.rejects(new IdentityStore(t.root).getOrCreate('camera'), /refusing to reset/);
      assert.equal(await readFile(path, 'utf8'), raw);
    }
  } finally { await t.close(); }
});
test('feature flags default OFF, persist and isolate camera overrides', async () => {
  const t = await temporary();
  try {
    const store = new FeatureFlagStore(t.root);
    for (const flag of featureFlags) assert.equal(await store.enabled(flag), false);
    await store.set('audio.classicTimestampFix', true, 'camera-A');
    assert.equal(await store.enabled('audio.classicTimestampFix', 'camera-B'), false);
    assert.equal(await new FeatureFlagStore(t.root).enabled('audio.classicTimestampFix', 'camera-A'), true);
    await store.set('video.hevcExperimental', true);
    await store.set('video.hevcExperimental', false, 'camera-A');
    assert.equal(await store.enabled('video.hevcExperimental', 'camera-A'), false);
    assert.equal(await store.enabled('video.hevcExperimental', 'camera-B'), true);
    await assert.rejects(store.set('unknown' as never, true));
  } finally { await t.close(); }
});
test('special camera IDs cannot mutate object prototypes', async () => {
  const t = await temporary();
  try {
    const identity = await new IdentityStore(t.root).getOrCreate('__proto__');
    assert.ok(identity.accessoryId);
    const flags = new FeatureFlagStore(t.root);
    await flags.set('video.hevcExperimental', true, '__proto__');
    assert.equal(await flags.enabled('video.hevcExperimental', '__proto__'), true);
    assert.equal(await flags.enabled('video.hevcExperimental', 'other'), false);
  } finally { await t.close(); }
});
test('version channels are explicit and no updater exists', () => {
  const stable = new VersionManager({ packageVersion: '0.1.0', buildVersion: 'fixture-build', gitCommit: null, releaseChannel: 'stable' });
  assert.deepEqual(stable.snapshot(), stable.info);
  assert.equal(new VersionManager({ ...stable.info, packageVersion: '0.2.0-beta.1', releaseChannel: 'beta' }).info.releaseChannel, 'beta');
  assert.throws(() => new VersionManager({ ...stable.info, packageVersion: '0.2.0-beta.1' }));
});
