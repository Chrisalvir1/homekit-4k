import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deriveSrtpSessionKeys, SrtpContext } from '../src/hap/SrtpContext.ts';
import { AccessoryConfigStore } from '../src/accessories/AccessoryConfigStore.ts';
import { brandedHomeKitSetupQr, formatHomeKitPin } from '../src/accessories/CameraAccessoryManager.ts';
import { temporary } from './helpers.ts';

const masterKey = Buffer.from('E1F97A0D3E018BE0D64FA32C06DE4139', 'hex');
const masterSalt = Buffer.from('0EC675AD498AFEEBB6960B3AABE6', 'hex');

test('SRTP KDR=0 session key derivation matches RFC 3711 Appendix B.3', () => {
  const keys = deriveSrtpSessionKeys(masterKey, masterSalt);
  assert.equal(keys.encryptionKey.toString('hex').toUpperCase(), 'C61E7A93744F39EE10734AFE3FF7A087');
  assert.equal(keys.authenticationKey.toString('hex').toUpperCase(), 'CEBE321F6FF7716B6FD4AB49AF256A156D38BAA4');
  assert.equal(keys.sessionSalt.toString('hex').toUpperCase(), '30CBBC08863D8C85D49DB34A9AE1');
  assert.throws(() => deriveSrtpSessionKeys(Buffer.alloc(15), masterSalt), /16-byte master key/);
});

test('SRTP protects RTP payload, preserves header, appends tag and handles sequence rollover', () => {
  const context = new SrtpContext(masterKey, masterSalt);
  const makePacket = (sequence: number) => {
    const packet = Buffer.alloc(16); packet[0] = 0x80; packet[1] = 96;
    packet.writeUInt16BE(sequence, 2); packet.writeUInt32BE(9000 + sequence, 4);
    packet.writeUInt32BE(0x10203040, 8); packet.write('test', 12, 'ascii'); return packet;
  };
  const beforeWrap = context.protect(makePacket(0xffff));
  const afterWrap = context.protect(makePacket(0));
  const repeated = context.protect(makePacket(0));
  assert.equal(beforeWrap.length, 26); assert.equal(afterWrap.length, 26);
  assert.deepEqual(beforeWrap.subarray(0, 12), makePacket(0xffff).subarray(0, 12));
  assert.notDeepEqual(afterWrap.subarray(12, 16), makePacket(0).subarray(12, 16));
  assert.deepEqual(afterWrap, repeated);
  context.close();
  assert.throws(() => context.protect(Buffer.alloc(8)), /Invalid RTP/);
});

test('SRTP receiver authenticates and decrypts HomeKit microphone RTP while rejecting tampering', () => {
  const sender = new SrtpContext(masterKey, masterSalt);
  const receiver = new SrtpContext(masterKey, masterSalt);
  const clear = Buffer.alloc(16); clear[0] = 0x80; clear[1] = 111;
  clear.writeUInt16BE(23, 2); clear.writeUInt32BE(96_000, 4); clear.writeUInt32BE(0x10203040, 8); clear.write('opus', 12);
  const encrypted = sender.protect(clear);
  assert.deepEqual(receiver.unprotect(encrypted), clear);
  assert.throws(() => receiver.unprotect(encrypted), /replayed or stale/u);
  const tampered = Buffer.from(encrypted); tampered[12] = tampered[12]! ^ 0x01;
  assert.throws(() => receiver.unprotect(tampered), /SRTP authentication failed/u);
  sender.close(); receiver.close();
});

test('HomeKit manual setup codes use the expected 3-2-3 form and reject reserved values', () => {
  assert.match(formatHomeKitPin(20_817_463), /^\d{3}-\d{2}-\d{3}$/u);
  assert.throws(() => formatHomeKitPin(3145154), /not allowed/);
  assert.throws(() => formatHomeKitPin(-1), /eight decimal digits/);
});

test('branded HomeKit QR is a high-correction SVG with a yellow house and never prints the setup URI as text', async () => {
  const uri = 'X-HM://0123456789ABC';
  const dataUrl = await brandedHomeKitSetupQr(uri, '123-45-678', 'Lab Camera');
  assert.match(dataUrl, /^data:image\/svg\+xml;base64,/u);
  const svg = Buffer.from(dataUrl.split(',')[1]!, 'base64').toString('utf8');
  assert.match(svg, /viewBox="0 0 \d+ \d+"/u); assert.match(svg, /stroke="#F2B705"/u); assert.match(svg, /fill="#F2B705"/u);
  assert.match(svg, /123-45-678/u); assert.match(svg, /Lab Camera/u); assert.match(svg, /APPLE HOMEKIT HAP/u);
  assert.ok(!svg.includes(uri));
  await assert.rejects(brandedHomeKitSetupQr('rtsp://bad'), /invalid format/);
  await assert.rejects(brandedHomeKitSetupQr(uri, 'invalid', 'Lab Camera'), /PIN format/);
});

test('per-camera accessory config persists selected source and exactly five safe PTZ slots', async () => {
  const t = await temporary();
  try {
    const store = new AccessoryConfigStore(t.root);
    await store.update('camera-A', current => ({ ...current, exportEnabled: true, sourceId: 'high', ptzEnabled: true,
      presets: [{ name: 'Front', position: { pan: 0.2, tilt: -0.1, zoom: 0.4 }, savedAt: '2026-10-16T00:00:00.000Z', includeInPatrol: true }, null, null, null, null], defaultPreset: 0 }));
    const reloaded = await new AccessoryConfigStore(t.root).get('camera-A');
    assert.equal(reloaded.exportEnabled, true); assert.equal(reloaded.sourceId, 'high');
    assert.equal(reloaded.exportStoppedByUser, false);
    assert.equal(reloaded.presets.length, 5); assert.equal(reloaded.defaultPreset, 0);
    await assert.rejects(store.update('camera-B', current => ({ ...current,
      presets: [{ name: 'bad', position: { pan: 5, tilt: 0, zoom: 0 }, savedAt: '', includeInPatrol: true }, null, null, null, null] })));
  } finally { await t.close(); }
});

test('explicitly stopped accessories stay stopped across restarts while new camera profiles remain eligible', async () => {
  const t = await temporary();
  try {
    const store = new AccessoryConfigStore(t.root);
    await store.update('stopped-camera', current => ({ ...current, sourceId: 'source-1', exportStoppedByUser: true }));
    const reloaded = new AccessoryConfigStore(t.root);
    assert.equal((await reloaded.get('stopped-camera')).exportStoppedByUser, true);
    assert.equal((await reloaded.get('new-camera')).exportStoppedByUser, false);
  } finally { await t.close(); }
});

test('new cameras wait for a usable source before automatic profile provisioning', async () => {
  const t = await temporary();
  try {
    const config = await new AccessoryConfigStore(t.root).get('new-camera');
    assert.equal(config.exportEnabled, false);
    assert.equal(config.exportStoppedByUser, false);
    assert.equal(config.sourceId, undefined);
  } finally { await t.close(); }
});

test('legacy camera configs get one recording-audio initialization after HAP restore', async () => {
  const t = await temporary();
  try {
    const created = await new AccessoryConfigStore(t.root).get('new-camera');
    assert.equal(created.recordingAudioPolicyVersion, 0);
    const directory = join(t.root, 'accessories');
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'config.json'), JSON.stringify({ schemaVersion: 1, cameras: {
      'legacy-hevc': { exportEnabled: true, sourceId: 'source-hevc', videoMode: 'HKSV3_LOCAL_HEVC', ptzEnabled: false,
        patrolEnabled: false, patrolIntervalSeconds: 15, presets: [null, null, null, null, null],
        tracking: { person: false, animal: false, vehicle: false } },
      'old-default-marker': { exportEnabled: true, videoMode: 'HKSV3_LOCAL_HEVC', ptzEnabled: false,
        recordingAudioDefaultInitialized: true, patrolEnabled: false, patrolIntervalSeconds: 15, presets: [null, null, null, null, null],
        tracking: { person: false, animal: false, vehicle: false } },
    } }));
    const store = new AccessoryConfigStore(t.root);
    assert.equal((await store.get('legacy-hevc')).recordingAudioDefaultInitialized, false);
    assert.equal((await store.get('legacy-hevc')).recordingAudioPolicyVersion, 0);
    assert.equal((await store.get('old-default-marker')).recordingAudioPolicyVersion, 1);
    await store.update('legacy-hevc', current => ({ ...current, recordingAudioDefaultInitialized: true }));
    assert.equal((await new AccessoryConfigStore(t.root).get('legacy-hevc')).recordingAudioDefaultInitialized, true);
  } finally { await t.close(); }
});
