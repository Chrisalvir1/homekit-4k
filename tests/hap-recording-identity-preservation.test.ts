import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import * as hap from '@homebridge/hap-nodejs';
import type { CameraDevice as SdkCameraDevice, CameraDeviceSource as SdkCameraDeviceSource, SensorLike as SdkSensorLike } from '@camera.ui/sdk';
import type { CameraRecordingDelegate as HapRecordingDelegate, MultiTierRTPStreamingDelegate as HapMultiTierDelegate, WebRTCStreamingDelegate as HapWebRtcDelegate } from '@homebridge/hap-nodejs';
import { CameraAccessoryManager } from '../src/accessories/CameraAccessoryManager.ts';
import {
  buildH264RecordingResolutions,
  buildHevcRecordingResolutions,
  makeCameraController,
  makeSecureVideoController,
} from '../src/accessories/HapCameraAccessory.ts';
import type { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
import { Diagnostics } from '../src/diagnostics/Diagnostics.ts';
import { InspectableHapAdapter } from '../src/hap/HapAdapter.ts';
import { IdentityStore } from '../src/identity/IdentityStore.ts';
import type { NativeVideoEngine } from '../src/media/NativeVideoEngine.ts';
import { temporary } from './helpers.ts';

class NoopObservable<T> {
  subscribe(_listener: (value: T) => void) { return { dispose() {} }; }
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function buildRecordingConfigBase64(): string {
  // Minimal valid SelectedCameraRecordingConfiguration TLV matching HAP-NodeJS RecordingManagement.
  const tlv = (tag: number, value: Buffer) => Buffer.concat([Buffer.from([tag, value.length]), value]);
  const u32 = (value: number) => { const b = Buffer.alloc(4); b.writeInt32LE(value); return b; };
  const u16 = (value: number) => { const b = Buffer.alloc(2); b.writeInt16LE(value); return b; };
  const u8 = (value: number) => Buffer.from([value]);
  const container = Buffer.concat([tlv(1, u8(0)), tlv(2, tlv(1, u32(4_000)))]);
  const rec = tlv(1, Buffer.concat([tlv(1, u32(8_000)), tlv(2, u32(1)), tlv(3, container)]));
  const videoParams = Buffer.concat([tlv(1, u8(1)), tlv(2, u8(2)), tlv(3, u32(2_000_000)), tlv(4, u32(4_000))]);
  const videoAttrs = Buffer.concat([tlv(1, u16(1920)), tlv(2, u16(1080)), tlv(3, u8(30))]);
  const video = tlv(2, Buffer.concat([tlv(1, u8(0)), tlv(2, videoParams), tlv(3, videoAttrs)]));
  const audioParams = Buffer.concat([tlv(1, u8(1)), tlv(2, u8(0)), tlv(3, u8(5)), tlv(4, u32(64_000))]);
  const audio = tlv(3, Buffer.concat([tlv(1, u8(0)), tlv(2, audioParams)]));
  return Buffer.concat([rec, video, audio]).toString('base64');
}

function h264RecordingDelegate(): HapRecordingDelegate {
  return {
    updateRecordingActive() {},
    updateRecordingConfiguration() {},
    async *handleRecordingStreamRequest() {},
    closeRecordingStream() {},
  };
}

function h264StreamingDelegate() {
  return {
    options: () => ({
      supportedCryptoSuites: [hap.SRTPCryptoSuites.AES_CM_128_HMAC_SHA1_80],
      video: { codec: { profiles: [0, 1, 2], levels: [0, 1, 2] }, resolutions: [[1280, 720, 30] as [number, number, number]] },
      audio: { twoWayAudio: false, codecs: [{ type: 'AAC-eld' as const, audioChannels: 1, bitrate: 0, samplerate: [16 as const, 24 as const] }], comfort_noise: false },
    }),
    handleSnapshotRequest: (_req: unknown, cb: (e?: Error, b?: Buffer) => void) => cb(undefined, Buffer.from([0xff, 0xd8, 0xff, 0xd9])),
    prepareStream: (_req: unknown, cb: (e?: Error) => void) => cb(new Error('unused')),
    handleStreamRequest() {},
  };
}

test('real HAP runtime keeps unique permanent IIDs and RecordingManagement state across H.264 and HEVC restarts', async () => {
  const t = await temporary();
  const hapStorageDir = join(t.root, 'hap');
  const adapter = new InspectableHapAdapter();
  const cleanups: Array<() => Promise<unknown>> = [];
  try {
    await adapter.initialize(t.root);
    const identities = new IdentityStore(t.root);

    const idH264 = await identities.getOrCreate('tapo-c402');
    const idHevc = await identities.getOrCreate('vimtag-jardin');
    assert.notEqual(idH264.accessoryId, idHevc.accessoryId);

    const toMac = (id: string) => {
      const raw = createHash('sha256').update(id).digest().subarray(0, 6);
      raw[0] = (raw[0]! & 0xfc) | 0x02;
      return [...raw].map(b => b.toString(16).padStart(2, '0')).join(':').toUpperCase();
    };
    const macH264 = toMac(idH264.accessoryId);
    const macHevc = toMac(idHevc.accessoryId);
    assert.notEqual(macH264, macHevc);

    const selectedConfig = buildRecordingConfigBase64();

    // 1) Initial H.264 accessory publication + pairing + HKSV configuration
    const accH264First = new hap.Accessory('Tapo C402 - HomeKit 4K', hap.uuid.generate(idH264.accessoryId));
    cleanups.push(() => accH264First.unpublish());
    accH264First.disableUnusedIDPurge();
    const ctrlH264First = makeCameraController(hap, h264StreamingDelegate(), true, h264RecordingDelegate(),
      buildH264RecordingResolutions(1280, 720));
    accH264First.configureController(ctrlH264First);
    const motionServiceFirst = new hap.Service.MotionSensor('Movimiento', 'hk4k-motion-sensor-1');
    accH264First.addService(motionServiceFirst);
    await accH264First.publish({ username: macH264, pincode: '123-45-678', category: 17, port: 0, bind: '127.0.0.1', advertiser: hap.MDNSAdvertiser.BONJOUR });

    // Simulate HomeKit pairing and Apple Home Hub enabling HKSV recording.
    const infoH264 = hap.AccessoryInfo.load(macH264)!;
    infoH264.addPairedClient('apple-home-hub-1', Buffer.alloc(32, 7), 1);
    infoH264.save();
    await ctrlH264First.recordingManagement!.recordingManagementService
      .getCharacteristic(hap.Characteristic.SelectedCameraRecordingConfiguration).handleSetRequest(selectedConfig);
    await ctrlH264First.recordingManagement!.recordingManagementService
      .getCharacteristic(hap.Characteristic.Active).handleSetRequest(1);
    accH264First.controllerStorage.save();
    await accH264First.unpublish();

    const cacheH264Before = readJson<{ cache: Record<string, number> }>(join(hapStorageDir, `IdentifierCache.${macH264.replace(/:/gu, '')}.json`));
    const infoH264Before = readJson<{ signPk: string; pairedClients: Record<string, string> }>(join(hapStorageDir, `AccessoryInfo.${macH264.replace(/:/gu, '')}.json`));

    // 2) Re-publish H.264 accessory WITHOUT the optional motion service (simulating delayed sensor startup)
    //    and verify ALL IdentifierCache IIDs (including the temporarily absent sensor) and HKSV state stay intact.
    const accH264Second = new hap.Accessory('Tapo C402 - HomeKit 4K', hap.uuid.generate(idH264.accessoryId));
    cleanups.push(() => accH264Second.unpublish());
    accH264Second.disableUnusedIDPurge();
    const ctrlH264Second = makeCameraController(hap, h264StreamingDelegate(), true, h264RecordingDelegate(),
      buildH264RecordingResolutions(1280, 720));
    accH264Second.configureController(ctrlH264Second);
    await accH264Second.publish({ username: macH264, pincode: '123-45-678', category: 17, port: 0, bind: '127.0.0.1', advertiser: hap.MDNSAdvertiser.BONJOUR });
    await accH264Second.unpublish();

    const cacheH264After = readJson<{ cache: Record<string, number> }>(join(hapStorageDir, `IdentifierCache.${macH264.replace(/:/gu, '')}.json`));
    const infoH264After = readJson<{ signPk: string; pairedClients: Record<string, string> }>(join(hapStorageDir, `AccessoryInfo.${macH264.replace(/:/gu, '')}.json`));

    assert.deepEqual(cacheH264After.cache, cacheH264Before.cache, 'every H.264 IID must remain permanent even when a service is temporarily missing');
    assert.equal(infoH264After.signPk, infoH264Before.signPk);
    assert.deepEqual(infoH264After.pairedClients, infoH264Before.pairedClients);
    const h264StateAfter = ctrlH264Second.recordingManagement!.serialize();
    assert.ok(h264StateAfter);
    assert.equal(h264StateAfter.recordingActive, true, 'H.264 HKSV recordingActive must restore across restart');
    assert.equal(h264StateAfter.selectedConfiguration, selectedConfig,
      'H.264 selectedConfiguration must restore intact across restart');

    // 3) Initial HEVC SecureVideoController publication + pairing + HKSV3 recording state
    const webRtc: HapWebRtcDelegate = {
      async handleSolicitOffer() { throw new Error('unused'); },
      async handleProvideAnswer() {}, async handleReoffer() { throw new Error('unused'); },
      async handleUpdateSession() {}, async handleEndSession() {},
    };
    const rtp: HapMultiTierDelegate = {
      async prepareStream() { throw new Error('unused'); },
      async startStream() {}, async stopStream() {},
    };
    const makeHevc = () => makeSecureVideoController(hap, {
      sensorUuid: idHevc.accessoryId, width: 2560, height: 1440, twoWayAudio: true,
      tiers: [{ identifier: 1, quality: 2, targetAverageBitrate: 2_800, peakBitrate: 3_000, width: 2560, height: 1440, frameRate: 20 }],
      webrtc: webRtc, rtp, recordingDelegate: h264RecordingDelegate(),
      recordingResolutions: buildHevcRecordingResolutions(2560, 1440),
      snapshot: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    });

    const accHevcFirst = new hap.Accessory('Vimtag Jardin - HomeKit 4K', hap.uuid.generate(idHevc.accessoryId));
    cleanups.push(() => accHevcFirst.unpublish());
    accHevcFirst.disableUnusedIDPurge();
    const ctrlHevcFirst = makeHevc();
    accHevcFirst.configureController(ctrlHevcFirst);
    await accHevcFirst.publish({ username: macHevc, pincode: '234-56-789', category: 17, port: 0, bind: '127.0.0.1', advertiser: hap.MDNSAdvertiser.BONJOUR });

    const infoHevc = hap.AccessoryInfo.load(macHevc)!;
    infoHevc.addPairedClient('apple-home-hub-1', Buffer.alloc(32, 8), 1);
    infoHevc.save();
    await ctrlHevcFirst.recordingManagement!.recordingManagementService
      .getCharacteristic(hap.Characteristic.SelectedCameraRecordingConfiguration).handleSetRequest(selectedConfig);
    await ctrlHevcFirst.recordingManagement!.recordingManagementService
      .getCharacteristic(hap.Characteristic.Active).handleSetRequest(1);
    accHevcFirst.controllerStorage.save();
    await accHevcFirst.unpublish();

    const cacheHevcBefore = readJson<{ cache: Record<string, number> }>(join(hapStorageDir, `IdentifierCache.${macHevc.replace(/:/gu, '')}.json`));

    const accHevcSecond = new hap.Accessory('Vimtag Jardin - HomeKit 4K', hap.uuid.generate(idHevc.accessoryId));
    cleanups.push(() => accHevcSecond.unpublish());
    accHevcSecond.disableUnusedIDPurge();
    const ctrlHevcSecond = makeHevc();
    accHevcSecond.configureController(ctrlHevcSecond);
    await accHevcSecond.publish({ username: macHevc, pincode: '234-56-789', category: 17, port: 0, bind: '127.0.0.1', advertiser: hap.MDNSAdvertiser.BONJOUR });
    await accHevcSecond.unpublish();

    const cacheHevcAfter = readJson<{ cache: Record<string, number> }>(join(hapStorageDir, `IdentifierCache.${macHevc.replace(/:/gu, '')}.json`));
    assert.deepEqual(cacheHevcAfter.cache, cacheHevcBefore.cache, 'every HEVC IID must remain permanent across restarts');
    const hevcStateAfter = ctrlHevcSecond.recordingManagement!.serialize();
    assert.ok(hevcStateAfter);
    assert.equal(hevcStateAfter.recordingActive, true, 'HEVC HKSV recordingActive must restore across restart');
    assert.equal(hevcStateAfter.selectedConfiguration, selectedConfig,
      'HEVC selectedConfiguration must restore intact across restart');

    // 4) Deleting and recreating a camera from scratch (new cameraId) produces a distinct accessoryId & MAC.
    const idRecreated = await identities.getOrCreate('tapo-c402-recreated');
    assert.notEqual(idRecreated.accessoryId, idH264.accessoryId);
    assert.notEqual(toMac(idRecreated.accessoryId), macH264);

    // 5) CameraAccessoryManager locks H.264 recordingResolution for paired camera across FPS jitter
    //    while preserving all IdentifierCache IIDs.
    const source = { _id: 'main', name: 'Main', videoCodec: 'H264',
      generateRTSPUrl: () => 'rtsp://127.0.0.1:18554/cam', createRtpSession: () => ({}) } as unknown as SdkCameraDeviceSource;
    const camera = { id: 'tapo-c402', name: 'Tapo C402', info: {}, sources: [source], streamSource: source,
      onPropertyChange: () => new NoopObservable(), onDetectionEvent: new NoopObservable() } as unknown as SdkCameraDevice;
    const host = { snapshot: () => [camera], cameraDevice: (id: string) => id === camera.id ? camera : undefined,
      cameraSource: () => source, sensorsForCamera: (): SdkSensorLike[] => [] } as unknown as CameraUiAdapter;
    let fps = 15;
    const video = { inspectCamera: async () => [{ sourceId: 'main', role: 'DEFAULT',
      codec: { value: 'H264', provenance: 'PROBED' }, width: { value: 1280, provenance: 'PROBED' },
      height: { value: 720, provenance: 'PROBED' }, fps: { value: fps, provenance: 'PROBED' },
      inspectedAt: new Date().toISOString(), probeStatus: 'AVAILABLE', warnings: [] }] } as unknown as NativeVideoEngine;
    const manager = new CameraAccessoryManager(host, adapter, identities, video, new Diagnostics(), t.root,
      async () => ({ binary: '/mock', opus: true, aacLc: true, aacEld: true }));
    cleanups.push(() => manager.close());
    await manager.enable('tapo-c402', 'main');
    assert.deepEqual((await manager.config.get('tapo-c402')).recordingResolution, [1280, 720, 15]);
    fps = 24;
    await manager.enable('tapo-c402', 'main');
    assert.deepEqual((await manager.config.get('tapo-c402')).recordingResolution, [1280, 720, 15],
      'paired H.264 camera must keep its locked recordingResolution even when probed FPS changes');
    const cacheAfterManager = readJson<{ cache: Record<string, number> }>(join(hapStorageDir, `IdentifierCache.${macH264.replace(/:/gu, '')}.json`));
    for (const [key, value] of Object.entries(cacheH264Before.cache)) {
      assert.equal(cacheAfterManager.cache[key], value, `IdentifierCache key ${key} must keep its original IID`);
    }
  } finally {
    await Promise.allSettled(cleanups.map(fn => fn()));
    await adapter.close();
    await t.close();
  }
});
