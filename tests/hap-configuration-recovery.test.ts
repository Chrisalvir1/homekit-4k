import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

interface Info {
  username: string; displayName: string; pincode: string; setupID: string;
  signSk: Buffer; signPk: Buffer;
  pairedClients: Record<string, { publicKey: Buffer; permission: number }>;
  configHash: string; configVersion: number; lastFirmwareVersion: string;
  save(): void;
  addPairedClient(id: string, key: Buffer, permission: number): void;
  checkForCurrentConfigurationNumberIncrement(configuration: unknown[], firmware?: boolean): boolean;
}
const hapManifest = JSON.parse(readFileSync(join(process.cwd(), 'vendor/hap-nodejs/package.json'), 'utf8')) as { type?: string };
const projectRequire = createRequire(import.meta.url);
const installedHapRoot = dirname(dirname(projectRequire.resolve('@homebridge/hap-nodejs')));
const hapLibRoot = hapManifest.type === 'module'
  ? join(installedHapRoot, '.compat-cjs/lib')
  : join(process.cwd(), 'vendor/hap-nodejs/dist/lib');

interface Accessory {
  _accessoryInfo: Info;
  _advertiser: { updateAdvertisement(): void; destroy(): Promise<void> } | undefined;
  controllerStorage: { cancelPendingSave(): void };
  internalHAPRepresentation(): unknown[];
  enqueueConfigurationUpdate(): void;
  unpublish(): Promise<void>;
}

function fixture() {
  if (hapManifest.type === 'module') {
    const compatRequire = createRequire(join(installedHapRoot, '.compat-cjs/index.js'));
    // HAP 2.3.0 registers Service/Characteristic definitions through side
    // effects. Directly loading Accessory.js for fault injection must perform
    // the same initialization as the normal HAP entry point.
    compatRequire(join(installedHapRoot, '.compat-cjs/lib/definitions/index.js'));
  }
  const files = new Map<string, string>();
  const warnings: string[] = [];
  let failure: Error | undefined; let now = 0; let writes = 0; let logThrows = false;
  type Timer = { at: number; callback: () => void; unref(): Timer };
  const timers = new Set<Timer>();
  function load(path: string, overrides: Record<string, unknown>): Record<string, unknown> {
    const resolver = createRequire(join(hapLibRoot, path));
    const exports = {};
    runInNewContext(readFileSync(join(hapLibRoot, path), 'utf8'), {
      exports, Buffer, process, URL, __filename: join(hapLibRoot, path),
      require: (id: string) => {
        const legacyId = id.endsWith('.js') ? id.slice(0, -3) : id;
        return Object.hasOwn(overrides, id) ? overrides[id]
          : Object.hasOwn(overrides, legacyId) ? overrides[legacyId]
            : resolver(id);
      },
      console: { warn(message: string) { if (logThrows) throw new Error('log sink unavailable'); warnings.push(message); } },
      Date: { now: () => now },
      setTimeout(callback: () => void, delay: number) {
        const timer = { at: now + delay, callback, unref() { return this; } };
        timers.add(timer); return timer;
      },
      clearTimeout(timer: Timer) { timers.delete(timer); },
    }, { filename: path });
    return exports;
  }
  const infoModule = load('model/AccessoryInfo.js', { './HAPStorage': { HAPStorage: { storage: () => ({
    getItem(key: string) {
      const value = files.get(key);
      return value === undefined ? undefined : JSON.parse(value);
    },
    setItemSync(key: string, value: unknown) { writes++; if (failure) throw failure; files.set(key, JSON.stringify(value)); },
  }) } } });
  const InfoClass = infoModule.AccessoryInfo as {
    new (username: string): Info;
    load(username: string): Info | null;
  };
  const AccessoryClass = load('Accessory.js', { './model/AccessoryInfo': infoModule }).Accessory as new (name: string, uuid: string) => Accessory;
  function camera(username = 'AA:BB:CC:DD:EE:FF') {
    const info = new InfoClass(username);
    info.addPairedClient('test-controller', Buffer.alloc(32, 2), 1);
    info.save();
    const accessory = new AccessoryClass('Storage test', '2ed3a4c9-5bb4-408d-90ae-b8d6535c55bd');
    let version = 1; let advertisements = 0; let cancelled = 0; let destroyed = 0;
    accessory._accessoryInfo = info;
    accessory.internalHAPRepresentation = () => [{ aid: 1, services: [{ iid: version, characteristics: [] }] }];
    accessory.controllerStorage = { cancelPendingSave() { cancelled++; } };
    accessory._advertiser = { updateAdvertisement() { advertisements++; }, async destroy() { destroyed++; } };
    return { info, accessory, change(next: number) { version = next; accessory.enqueueConfigurationUpdate(); },
      advertisements: () => advertisements, cancelled: () => cancelled, destroyed: () => destroyed };
  }
  return {
    camera, files, warnings,
    loadInfo(username: string) { return InfoClass.load(username); },
    writes: () => writes, pending: () => timers.size,
    nextDelay: () => Math.min(...[...timers].map(timer => timer.at - now)),
    fail(code: string) { failure = Object.assign(new Error('simulated storage failure'), { code }); },
    recover() { failure = undefined; }, failLogger() { logThrows = true; },
    tick(ms: number) {
      const target = now + ms;
      for (;;) {
        const next = [...timers].sort((a, b) => a.at - b.at)[0];
        if (!next || next.at > target) break;
        timers.delete(next); now = next.at; next.callback();
      }
      now = target;
    },
  };
}

for (const code of ['ENOSPC', 'EDQUOT', 'EIO', 'EROFS', 'EACCES', 'EPERM', 'EMFILE', 'ENFILE', 'EBUSY']) {
  test(`${code}: configuration save rolls back metadata and later saves/advertises the latest state`, () => {
    const f = fixture(); const a = f.camera();
    a.change(1); f.tick(1000);
    const key = 'AccessoryInfo.AABBCCDDEEFF.json';
    const before = f.files.get(key)!;
    const oldHash = a.info.configHash; const oldVersion = a.info.configVersion;
    const beforeAdvertisements = a.advertisements();
    f.fail(code); a.change(2);
    assert.doesNotThrow(() => f.tick(1000));
    assert.equal(f.files.get(key), before); assert.equal(a.info.configHash, oldHash);
    assert.equal(a.info.configVersion, oldVersion); assert.equal(a.advertisements(), beforeAdvertisements);
    assert.equal(f.pending(), 1); assert.equal(f.nextDelay(), 5000);
    f.tick(2000); for (let version = 3; version < 100; version++) a.change(version);
    assert.equal(f.pending(), 1); assert.equal(f.nextDelay(), 3000);
    f.recover(); f.tick(3000);
    const saved = JSON.parse(f.files.get(key)!);
    assert.equal(saved.configVersion, oldVersion + 1);
    assert.deepEqual(saved.pairedClients, JSON.parse(before).pairedClients);
    assert.notEqual(saved.configHash, oldHash);
    assert.equal(a.info.checkForCurrentConfigurationNumberIncrement(a.accessory.internalHAPRepresentation()), false);
    assert.equal(a.advertisements(), beforeAdvertisements + 1); assert.equal(f.pending(), 0);
    assert.match(f.warnings.at(-1)!, /recovered/);
  });
}

test('configuration backoff/warnings stay bounded and another accessory is independent', () => {
  const f = fixture(); const a = f.camera(); const b = f.camera('11:22:33:44:55:66');
  f.tick(1000); f.fail('ENOSPC'); a.change(2); f.tick(1000);
  for (const delay of [5000, 10000, 20000, 40000, 60000, 60000, 60000, 60000]) {
    assert.equal(f.nextDelay(), delay); f.tick(delay); assert.equal(f.pending(), 1);
  }
  assert.equal(f.warnings.length, 2);
  f.recover(); b.change(2); f.tick(1000);
  assert.equal(b.advertisements(), 2); assert.equal(f.pending(), 1);
  f.tick(f.nextDelay()); assert.equal(f.pending(), 0);
});

test('unpublish cancels configuration/controller retries even if the advertiser destroy fails', async () => {
  const f = fixture(); const a = f.camera(); f.fail('ENOSPC'); a.change(2); f.tick(1000);
  a.accessory._advertiser!.destroy = async () => { throw new Error('advertiser shutdown failed'); };
  await assert.rejects(a.accessory.unpublish(), /shutdown failed/);
  assert.equal(f.pending(), 0); assert.equal(a.cancelled(), 1);
  const attempts = f.writes(); f.recover(); a.change(3); f.tick(600_000);
  assert.equal(f.writes(), attempts);
});

test('failed firmware metadata saves roll back and direct pairing writes still fail visibly', () => {
  const f = fixture(); const a = f.camera(); f.fail('ENOSPC');
  const before = a.info.lastFirmwareVersion;
  assert.throws(() => a.info.checkForCurrentConfigurationNumberIncrement([], true), { code: 'ENOSPC' });
  assert.equal(a.info.lastFirmwareVersion, before);
  a.info.addPairedClient('new-controller', Buffer.alloc(32, 3), 1);
  assert.throws(() => a.info.save(), { code: 'ENOSPC' });
  assert.equal(JSON.parse(f.files.get('AccessoryInfo.AABBCCDDEEFF.json')!).pairedClients['new-controller'], undefined);
});

test('a log sink failure cannot interrupt configuration recovery and unrelated errors are not hidden', () => {
  const f = fixture(); const a = f.camera(); f.failLogger(); f.fail('ENOSPC');
  a.change(2); assert.doesNotThrow(() => f.tick(1000));
  f.recover(); assert.doesNotThrow(() => f.tick(5000)); assert.equal(f.pending(), 0);
  f.fail('PROGRAMMING_ERROR'); a.change(3);
  assert.throws(() => f.tick(1000), { code: 'PROGRAMMING_ERROR' });
});

test('an advertisement failure after a successful save is retried without losing its pending update', () => {
  const f = fixture(); const a = f.camera();
  const update = a.accessory._advertiser!.updateAdvertisement;
  a.accessory._advertiser!.updateAdvertisement = () => { throw Object.assign(new Error('advertiser I/O failure'), { code: 'EIO' }); };
  a.change(2); assert.doesNotThrow(() => f.tick(1000));
  const writes = f.writes();
  a.accessory._advertiser!.updateAdvertisement = update; f.tick(5000);
  assert.equal(a.advertisements(), 1); assert.equal(f.writes(), writes); assert.equal(f.pending(), 0);
});


test('v0.6.31 AccessoryInfo pairing file loads and rewrites without changing identity or pairing material', () => {
  const f = fixture();
  const username = 'AA:BB:CC:DD:EE:FF';
  const key = 'AccessoryInfo.AABBCCDDEEFF.json';
  const controllerId = 'old-home-controller';
  const signSk = Buffer.alloc(64, 0x41);
  const signPk = Buffer.alloc(32, 0x42);
  const controllerKey = Buffer.alloc(32, 0x43);
  const persisted = {
    displayName: 'Existing HomeKit 4K camera',
    category: 17,
    pincode: '031-45-154',
    signSk: signSk.toString('hex'),
    signPk: signPk.toString('hex'),
    pairedClients: { [controllerId]: controllerKey.toString('hex') },
    pairedClientsPermission: { [controllerId]: 1 },
    configVersion: 23,
    configHash: 'v0631-existing-config-hash',
    setupID: 'A1B2',
    lastFirmwareVersion: '2.2.3-homekit4k.2',
  };
  f.files.set(key, JSON.stringify(persisted));

  const info = f.loadInfo(username);
  assert.ok(info, 'the HAP 2.3.0 runtime must load the existing v0.6.31 pairing file');
  assert.equal(f.writes(), 0, 'loading an existing pairing must not rewrite it');
  assert.equal(info.username, username);
  assert.equal(info.displayName, persisted.displayName);
  assert.equal(info.pincode, persisted.pincode);
  assert.equal(info.setupID, persisted.setupID);
  assert.equal(info.configVersion, persisted.configVersion);
  assert.equal(info.configHash, persisted.configHash);
  assert.equal(info.lastFirmwareVersion, persisted.lastFirmwareVersion);
  assert.equal(info.signSk.toString('hex'), persisted.signSk);
  assert.equal(info.signPk.toString('hex'), persisted.signPk);
  assert.equal(info.pairedClients[controllerId]?.publicKey.toString('hex'), persisted.pairedClients[controllerId]);
  assert.equal(info.pairedClients[controllerId]?.permission, 1);

  info.save();
  const rewritten = JSON.parse(f.files.get(key)!);
  assert.equal(rewritten.signSk, persisted.signSk);
  assert.equal(rewritten.signPk, persisted.signPk);
  assert.deepEqual(rewritten.pairedClients, persisted.pairedClients);
  assert.deepEqual(rewritten.pairedClientsPermission, persisted.pairedClientsPermission);
  assert.equal(rewritten.pincode, persisted.pincode);
  assert.equal(rewritten.setupID, persisted.setupID);
  assert.equal(rewritten.configVersion, persisted.configVersion);
  assert.equal(rewritten.configHash, persisted.configHash);
});
