import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const hapManifest = JSON.parse(readFileSync(join(process.cwd(), 'vendor/hap-nodejs/package.json'), 'utf8')) as { type?: string };
const projectRequire = createRequire(import.meta.url);
const installedHapRoot = dirname(dirname(projectRequire.resolve('@homebridge/hap-nodejs')));
const hapModelRoot = hapManifest.type === 'module'
  ? join(installedHapRoot, '.compat-cjs/lib/model')
  : join(process.cwd(), 'vendor/hap-nodejs/dist/lib/model');

interface Controller {
  setupStateChangeDelegate(handler?: () => void): void;
  controllerId(): string;
  serialize(): unknown;
  deserialize(data: unknown): void;
}
interface Storage {
  dir: string;
  getItem(key: string): unknown;
  setItemSync(key: string, value: unknown): void;
  removeItemSync(key: string): void;
}
interface ControllerStore {
  trackController(controller: Controller): void;
  purgeControllerData(controller: Controller): void;
  load(username: string): void;
  save(): void;
  cancelPendingSave(): void;
}

// Execute the actual maintained vendor runtime, with isolated disk/clock/log
// adapters. Never fill a real disk or install a process exception handler.
function fixture() {
  const hapRequire = createRequire(join(hapModelRoot, 'ControllerStorage.js'));
  const files = new Map<string, string>();
  const warnings: string[] = [];
  let now = 0;
  let error: Error | undefined;
  let failureStage: 'read' | 'mkdir' | 'write' | 'rename' | 'remove' = 'write';
  let attempts = 0;
  let logThrows = false;
  type Timer = { at: number; callback: () => void; unref(): Timer };
  const timers = new Set<Timer>();
  const io = (stage: typeof failureStage) => { if (stage === failureStage && error) throw error; };
  const disk = {
    readFileSync(path: string) {
      io('read');
      if (!files.has(path)) throw Object.assign(new Error('missing file'), { code: 'ENOENT' });
      return files.get(path);
    },
    mkdirSync() { io('mkdir'); },
    writeFileSync(path: string, value: string) { attempts++; io('write'); files.set(path, value); },
    renameSync(from: string, to: string) { io('rename'); files.set(to, files.get(from)!); files.delete(from); },
    unlinkSync(path: string) { files.delete(path); },
    rmSync(path: string) { attempts++; io('remove'); files.delete(path); },
  };
  function load(name: string, overrides: Record<string, unknown>): Record<string, unknown> {
    const exports = {};
    runInNewContext(readFileSync(join(hapModelRoot, name), 'utf8'), {
      exports, __filename: join(hapModelRoot, name), process: { pid: 12345 },
      require: (id: string) => {
        const legacyId = id.endsWith('.js') ? id.slice(0, -3) : id;
        return Object.hasOwn(overrides, id) ? overrides[id]
          : Object.hasOwn(overrides, legacyId) ? overrides[legacyId]
            : hapRequire(id);
      },
      console: { warn(message: string) { if (logThrows) throw new Error('log sink unavailable'); warnings.push(message); } },
      Date: { now: () => now },
      setTimeout(callback: () => void, delay: number) {
        const timer = { at: now + delay, callback, unref() { return this; } };
        timers.add(timer); return timer;
      },
      clearTimeout(timer: Timer) { timers.delete(timer); },
    }, { filename: name });
    return exports;
  }
  const FileStore = load('HAPFileStorage.js', { 'node:fs': disk }).HAPFileStorage as new () => Storage;
  const store = new FileStore();
  store.dir = '/virtual-homekit';
  const ControllerStorage = load('ControllerStorage.js', { './HAPStorage': { HAPStorage: { storage: () => store } } })
    .ControllerStorage as new (accessory: { UUID: string }) => ControllerStore;
  function camera(id = 'camera-A', username = 'AA:BB:CC:DD:EE:FF', persisted?: unknown, controllerId = 'camera') {
    let onChange: (() => void) | undefined;
    let value: unknown;
    const controller: Controller = {
      setupStateChangeDelegate(handler) { onChange = handler; },
      controllerId: () => controllerId, serialize: () => value, deserialize(data) { value = data; },
    };
    let writesBeforeRestore = attempts;
    if (persisted !== undefined) {
      const key = `ControllerStorage.${username.replace(/:/gu, '').toUpperCase()}.json`;
      store.setItemSync(key, persisted);
      writesBeforeRestore = attempts;
    }
    const state = new ControllerStorage({ UUID: id });
    state.trackController(controller); state.load(username);
    return {
      state, controller, writesBeforeRestore,
      current: () => value,
      change(next: unknown) { value = next; onChange!(); },
    };
  }
  return {
    camera, store, files, warnings,
    fail(code: string, stage = failureStage) { error = Object.assign(new Error('simulated storage failure'), { code }); failureStage = stage; },
    recover() { error = undefined; },
    failLogger() { logThrows = true; },
    attempts: () => attempts, pending: () => timers.size,
    nextDelay: () => Math.min(...[...timers].map(timer => timer.at - now)),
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
  test(`${code}: background save survives, preserves the old file and recovers latest camera state`, () => {
    const f = fixture(); const a = f.camera();
    a.change({ recording: false }); f.tick(100);
    const path = '/virtual-homekit/ControllerStorage.AABBCCDDEEFF.json';
    const before = f.files.get(path);
    f.fail(code); a.change({ recording: true });
    assert.doesNotThrow(() => f.tick(100));
    assert.equal(f.files.get(path), before);
    assert.equal(f.pending(), 1); assert.equal(f.nextDelay(), 5000);
    assert.equal(f.warnings.length, 1); assert.match(f.warnings[0]!, new RegExp(code));
    for (let i = 0; i < 100; i++) a.change({ recording: true, latest: i });
    assert.equal(f.pending(), 1); assert.equal(f.nextDelay(), 5000);
    f.tick(4999); assert.equal(f.files.get(path), before);
    f.recover(); f.tick(1);
    assert.deepEqual(JSON.parse(f.files.get(path)!).accessories['camera-A'][0].controllerData.data,
      { recording: true, latest: 99 });
    assert.equal(f.pending(), 0); assert.match(f.warnings.at(-1)!, /recovered/);
    assert.equal([...f.files.keys()].some(name => name.endsWith('.tmp')), false);
  });
}

test('repeated failures have capped backoff, bounded warnings and cannot starve another camera', () => {
  const f = fixture(); const a = f.camera(); const b = f.camera('camera-B', '11:22:33:44:55:66');
  f.fail('ENOSPC'); a.change({ active: true }); f.tick(100);
  for (const delay of [5000, 10000, 20000, 40000, 60000, 60000, 60000, 60000]) {
    assert.equal(f.pending(), 1); assert.equal(f.nextDelay(), delay); f.tick(delay);
  }
  assert.equal(f.warnings.length, 2);
  f.recover(); b.change({ active: true }); f.tick(100);
  assert.ok(f.files.has('/virtual-homekit/ControllerStorage.112233445566.json'));
  assert.equal(f.pending(), 1);
  f.tick(f.nextDelay()); assert.equal(f.pending(), 0);
  // Successful recovery resets the backoff and warning budget for a new outage.
  f.fail('ENOSPC'); a.change({ active: false }); f.tick(100);
  assert.equal(f.nextDelay(), 5000);
  assert.equal(f.warnings.length, 4);
});

test('mkdir/rename failures are contained and temporary writes are cleaned up', () => {
  for (const stage of ['mkdir', 'rename'] as const) {
    const f = fixture(); const a = f.camera();
    a.change({ v: 1 }); f.tick(100);
    const before = [...f.files.entries()];
    f.fail('ENOSPC', stage); a.change({ v: 2 });
    assert.doesNotThrow(() => f.tick(100));
    assert.deepEqual([...f.files.entries()], before);
    f.recover(); f.tick(5000); assert.equal(f.pending(), 0);
  }
});

test('a failed deletion remains pending until the old state is actually removed', () => {
  const f = fixture(); const a = f.camera();
  a.change({ active: true }); f.tick(100);
  f.fail('ENOSPC', 'remove'); a.state.purgeControllerData(a.controller);
  assert.doesNotThrow(() => f.tick(100)); assert.equal(f.files.size, 1);
  f.recover(); f.tick(5000); assert.equal(f.files.size, 0); assert.equal(f.pending(), 0);
});

test('disposing/unlinking a camera cancels retries and cannot recreate deleted state', () => {
  const f = fixture(); const a = f.camera();
  f.fail('ENOSPC'); a.change({ active: true }); f.tick(100);
  const attempts = f.attempts(); a.state.cancelPendingSave();
  f.recover(); f.tick(600_000);
  assert.equal(f.pending(), 0); assert.equal(f.files.size, 0); assert.equal(f.attempts(), attempts);
});

test('a failed log sink cannot interrupt persistence recovery', () => {
  const f = fixture(); const a = f.camera(); f.failLogger(); f.fail('ENOSPC');
  a.change({ active: true }); assert.doesNotThrow(() => f.tick(100));
  f.recover(); assert.doesNotThrow(() => f.tick(5000)); assert.equal(f.pending(), 0);
});

test('unchanged HAP state remains usable on a full disk without claiming to save new pairing data', () => {
  const f = fixture();
  const key = 'AccessoryInfo.TEST.json';
  const state = { pairedClients: { existing: 'test-public-key' }, configVersion: 1 };
  f.store.setItemSync(key, state);
  const writes = f.attempts(); f.fail('ENOSPC');
  assert.doesNotThrow(() => f.store.setItemSync(key, structuredClone(state)));
  assert.equal(f.attempts(), writes);
  assert.throws(() => f.store.setItemSync(key, { ...state, pairedClients: { newClient: 'new-test-key' } }), { code: 'ENOSPC' });
  assert.deepEqual(JSON.parse(f.files.get(`/virtual-homekit/${key}`)!), state);
});

test('missing or externally changed HAP files are never treated as already persisted', () => {
  const f = fixture(); const key = 'AccessoryInfo.TEST.json'; const path = `/virtual-homekit/${key}`;
  const state = { configVersion: 1 };
  f.store.setItemSync(key, state); f.files.delete(path); f.fail('ENOSPC');
  assert.throws(() => f.store.setItemSync(key, state), { code: 'ENOSPC' });
  f.files.set(path, JSON.stringify({ configVersion: 2 }));
  assert.throws(() => f.store.setItemSync(key, state), { code: 'ENOSPC' });
  f.recover(); f.store.setItemSync(key, state);
  assert.deepEqual(JSON.parse(f.files.get(path)!), state);
});

test('HAP read errors are surfaced instead of falling back to a speculative overwrite', () => {
  const f = fixture(); f.fail('EIO', 'read');
  assert.throws(() => f.store.setItemSync('AccessoryInfo.TEST.json', { paired: true }), { code: 'EIO' });
  assert.equal(f.attempts(), 0);
});

test('unexpected errors and direct security-sensitive writes are not reported as success', () => {
  const f = fixture(); const a = f.camera(); f.fail('ENOSPC');
  assert.throws(() => f.store.setItemSync('AccessoryInfo.TEST.json', { paired: true }), { code: 'ENOSPC' });
  assert.equal(f.store.getItem('AccessoryInfo.TEST.json'), undefined);
  a.change({ active: true }); assert.throws(() => a.state.save(), { code: 'ENOSPC' });
  f.fail('NOT_AN_IO_ERROR'); assert.throws(() => f.tick(100), { code: 'NOT_AN_IO_ERROR' });
  assert.equal(f.pending(), 0);
});


test('v0.6.31 ControllerStorage restores existing Secure Video controller data without migration rewrite', () => {
  const f = fixture();
  const username = 'AA:BB:CC:DD:EE:FF';
  const accessoryUUID = 'existing-camera-uuid';
  const persistedControllerState = {
    homeKitCameraActive: 1,
    operatingModeIndicator: 0,
    globalStreamingEnabled: true,
    webrtcStreamingEnabled: true,
    rtpStreamingEnabled: true,
    motionEnabled: true,
    motionZonesActive: 1,
    recordingManagement: { recordingActive: true },
    keys: [],
    eventSequenceNumber: '17',
  };
  const persisted = {
    accessories: {
      [accessoryUUID]: [{
        type: 'secure-video',
        controllerData: { data: persistedControllerState },
      }],
    },
  };

  const expectedPersisted = structuredClone(persisted);
  const a = f.camera(accessoryUUID, username, persisted, 'secure-video');
  const path = '/virtual-homekit/ControllerStorage.AABBCCDDEEFF.json';
  assert.deepEqual(a.current(), persistedControllerState,
    'HAP 2.3.0 must deserialize the v0.6.31 secure-video controller payload unchanged');
  assert.equal(f.attempts(), a.writesBeforeRestore, 'restoring an existing controller must not rewrite storage');
  assert.deepEqual(JSON.parse(f.files.get(path)!), expectedPersisted,
    'the original controller file must remain byte-semantically unchanged after restore');

  const next = { ...persistedControllerState, eventSequenceNumber: '18', rtpStreamingEnabled: false };
  a.change(next);
  f.tick(100);
  const saved = JSON.parse(f.files.get(path)!);
  assert.equal(saved.accessories[accessoryUUID][0].type, 'secure-video');
  assert.deepEqual(saved.accessories[accessoryUUID][0].controllerData.data, next,
    'subsequent saves must keep the v0.6.31 ControllerStorage envelope and controller identifier');
});
