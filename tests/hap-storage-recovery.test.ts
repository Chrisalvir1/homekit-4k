import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Accessory, HAPStorage, uuid } from '@homebridge/hap-nodejs';
import { ControllerStorage } from '@homebridge/hap-nodejs/dist/lib/model/ControllerStorage.js';

const sharedDir = mkdtempSync(join(tmpdir(), 'hk4k-hap240-storage-'));
HAPStorage.setCustomStoragePath(sharedDir);
after(() => rmSync(sharedDir, { recursive: true, force: true }));

function withTempStorage(run: (dir: string) => Promise<void> | void) {
  return async () => {
    await run(sharedDir);
  };
}

test('HAP 2.4.0 HAPFileStorage writes atomically with 0600 permissions and skips byte-identical rewrites', withTempStorage(async dir => {
  const store = HAPStorage.storage();
  const key = 'ByteIdentical.test.json';
  const file = join(dir, key);
  const payload = { version: 1, label: 'camera-A' };

  store.setItemSync(key, payload);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), payload);
  assert.equal(statSync(file).mode & 0o777, 0o600);

  const before = statSync(file).mtimeMs;
  await new Promise(resolve => setTimeout(resolve, 20));
  store.setItemSync(key, payload);
  const after = statSync(file).mtimeMs;
  assert.equal(after, before, 'byte-identical record must not be rewritten');
}));

test('HAP 2.4.0 HAPFileStorage rewrites missing or externally changed files on setItemSync', withTempStorage(dir => {
  const store = HAPStorage.storage();
  const key = 'ChangedRecord.test.json';
  const file = join(dir, key);
  const payload = { version: 1, paired: true };

  store.setItemSync(key, payload);
  rmSync(file);
  store.setItemSync(key, payload);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), payload);

  writeFileSync(file, JSON.stringify({ version: 0, paired: false }));
  store.setItemSync(key, payload);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), payload);
}));

test('HAP 2.4.0 HAPFileStorage preserves existing file and throws visibly on write failure', withTempStorage(dir => {
  const store = HAPStorage.storage();
  const key = 'Protected.test.json';
  const file = join(dir, key);
  const original = { paired: true, client: 'home-hub' };
  store.setItemSync(key, original);

  chmodSync(dir, 0o555);
  try {
    assert.throws(() => store.setItemSync(key, { paired: false, client: 'corrupt' }));
  } finally {
    chmodSync(dir, 0o755);
  }
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), original);
  assert.deepEqual(store.getItem(key), original);
}));

test('HAP 2.4.0 ControllerStorage restores v0.6.31 Secure Video state without losing data', withTempStorage(async dir => {
  const username = 'AA:BB:CC:DD:EE:44';
  const key = ControllerStorage.persistKey(username);
  const accUuid = uuid.generate('hk4k-restore-v0631');
  const legacyState = {
    accessories: {
      [accUuid]: [
        {
          type: 'secure-video',
          controllerData: {
            data: {
              homeKitCameraActive: 1,
              operatingModeIndicator: 1,
              globalStreamingEnabled: true,
              recordingManagement: {
                recordingActive: true,
                recordingAudioActive: true,
                configurationHash: { algorithm: 'sha256', hash: 'abc' },
              },
            },
          },
        },
      ],
    },
  };
  writeFileSync(join(dir, key), JSON.stringify(legacyState));
  HAPStorage.storage().initSync({ dir });

  let restored: unknown;
  let changeHandler: (() => void) | undefined;
  const accessory = new Accessory('Restore Test', accUuid);
  const controller = {
    controllerId: () => 'secure-video',
    setupStateChangeDelegate: (handler?: () => void) => { changeHandler = handler; },
    serialize: () => restored,
    deserialize: (data: unknown) => { restored = data; },
    constructServices: () => ({}),
    configureServices: () => undefined,
    handleControllerAdded: () => undefined,
    handleControllerRemoved: () => undefined,
    handleFactoryReset: () => undefined,
    initWithServices: () => undefined,
  };
  accessory.controllerStorage.trackController(controller as never);
  accessory.controllerStorage.load(username);

  assert.deepEqual(restored, legacyState.accessories[accUuid]![0]!.controllerData.data);
  assert.equal(typeof changeHandler, 'function');
  assert.equal(typeof accessory.controllerStorage.cancelPendingSave, 'function');
  accessory.controllerStorage.cancelPendingSave();
}));

test('HAP 2.4.0 ControllerStorage.cancelPendingSave cancels pending microtask save and retire stops future writes', withTempStorage(async dir => {
  const username = 'AA:BB:CC:DD:EE:55';
  const key = ControllerStorage.persistKey(username);
  const file = join(dir, key);
  const accUuid = uuid.generate('hk4k-cancel-save');
  const accessory = new Accessory('Cancel Test', accUuid);
  let changeHandler: (() => void) | undefined;
  let value: unknown = { active: true };
  const controller = {
    controllerId: () => 'camera',
    setupStateChangeDelegate: (handler?: () => void) => { changeHandler = handler; },
    serialize: () => value,
    deserialize: (data: unknown) => { value = data; },
    constructServices: () => ({}),
    configureServices: () => undefined,
    handleControllerAdded: () => undefined,
    handleControllerRemoved: () => undefined,
    handleFactoryReset: () => undefined,
    initWithServices: () => undefined,
  };
  accessory.controllerStorage.trackController(controller as never);
  accessory.controllerStorage.load(username);

  value = { active: false };
  changeHandler?.();
  accessory.controllerStorage.cancelPendingSave();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(HAPStorage.records().getItem(key), undefined, 'cancelled microtask save must not write');

  accessory.controllerStorage.retire();
  value = { active: true };
  changeHandler?.();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.throws(() => readFileSync(file, 'utf8'), { code: 'ENOENT' });
}));
