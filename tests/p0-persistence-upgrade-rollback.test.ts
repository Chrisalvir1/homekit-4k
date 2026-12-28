import { NativePtzService, calibration, cameraControl } from '../src/hap/NativePtzService.ts';
import type { SensorLike } from '@camera.ui/sdk';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as hap from '@homebridge/hap-nodejs';
import { ControllerStorage } from '@homebridge/hap-nodejs/dist/lib/model/ControllerStorage.js';
import { IdentifierCache } from '@homebridge/hap-nodejs/dist/lib/model/IdentifierCache.js';

const {
  Accessory,
  AccessoryInfo,
  CameraController,
  Categories,
  Characteristic,
  HAPStorage,
  PermissionTypes,
  SecureVideoController,
  Service,
} = hap;

function makeDummyH264Controller() {
  return new CameraController({
    cameraStreamCount: 2,
    delegate: {
      handleSnapshotRequest: async () => Buffer.alloc(0),
      prepareStream: async () => { throw new Error('unused'); },
      handleStreamRequest: async () => undefined,
    },
    streamingOptions: {
      supportedCryptoSuites: [0],
      video: { codec: { profiles: [0], levels: [0] }, resolutions: [[1920, 1080, 30]] },
      audio: { codecs: [{ type: 'OPUS', samplerate: 24 }] },
    },
    sensors: { motion: true },
    recording: {
      options: {
        prebufferLength: 4000,
        mediaContainerConfiguration: { type: 0, fragmentLength: 4000 },
        video: { type: 0, parameters: { profiles: [1], levels: [0, 1, 2] }, resolutions: [[1920, 1080, 30]] },
        audio: { codecs: [{ type: 0, audioChannels: 1, samplerate: [5] }] },
      },
      delegate: {
        updateRecordingActive: () => undefined,
        updateRecordingConfiguration: () => undefined,
        async *handleRecordingStreamRequest() { /* unused */ },
        closeRecordingStream: () => undefined,
      },
    },
  });
}

function makeDummySecureVideoController(sensorUuid: string, withIngest: boolean) {
  return new SecureVideoController({
    sensor: { uuid: sensorUuid, width: 2560, height: 1440, type: 1, intent: 1 },
    video: {
      codec: 2,
      payloadType: 99,
      tiers: [{ identifier: 1, quality: 2, targetAverageBitrate: 2000, peakBitrate: 4000, width: 2560, height: 1440, frameRate: 20 }],
    },
    webrtc: {
      delegate: {
        handleSolicitOffer: async () => ({ sdpOffer: '' }),
        handleProvideAnswer: async () => undefined,
        handleReoffer: async () => ({ sdpAnswer: '' }),
        handleUpdateSession: async () => undefined,
        handleEndSession: async () => undefined,
      },
    },
    rtp: {
      delegate: {
        prepareStream: async () => ({
          videoPort: 0, audioPort: 0, videoSSRC: 1, audioSSRC: 2,
          video: { cryptoSuite: 0, masterKey: Buffer.alloc(16), masterSalt: Buffer.alloc(14) },
          audio: { cryptoSuite: 0, masterKey: Buffer.alloc(16), masterSalt: Buffer.alloc(14) },
        }),
        startStream: async () => undefined,
        stopStream: async () => undefined,
      },
    },
    recording: {
      options: {
        prebufferLength: 8000,
        mediaContainerConfiguration: { type: 0, fragmentLength: 4000 },
        video: { type: 0, parameters: { profiles: [1], levels: [0, 1, 2] }, resolutions: [[2560, 1440, 20]] },
        audio: { codecs: [{ type: 0, audioChannels: 1, samplerate: [5] }] },
      },
      delegate: {
        updateRecordingActive: () => undefined,
        updateRecordingConfiguration: () => undefined,
        async *handleRecordingStreamRequest() { /* unused */ },
        closeRecordingStream: () => undefined,
      },
    },
    ...(withIngest ? {
      ingest: {
        delegate: {
          async *streamClip() { /* unused */ },
        },
      },
    } : {}),
  } as unknown as ConstructorParameters<typeof SecureVideoController>[0]);
}

async function attachAndPersistIsolated(
  accessory: InstanceType<typeof Accessory>,
  username: string,
  pincode: string,
): Promise<Record<string, number>> {
  const info = AccessoryInfo.load(username) ?? AccessoryInfo.create(username);
  info.displayName = accessory.displayName;
  info.category = Categories.CAMERA;
  info.pincode = pincode;
  if (!Object.keys(info.pairedClients).length) {
    info.addPairedClient('00000000-0000-4000-8000-0000000000AA', Buffer.alloc(32, 9), PermissionTypes.ADMIN);
  }
  const cache = IdentifierCache.load(username) ?? new IdentifierCache(username);
  accessory._accessoryInfo = info;
  accessory._identifierCache = cache;
  accessory.controllerStorage.load(username);
  accessory._assignIDs(cache);
  const config = (accessory as unknown as { internalHAPRepresentation(contactGetHandlers?: boolean): Parameters<typeof info.checkForCurrentConfigurationNumberIncrement>[0] }).internalHAPRepresentation(false);
  info.checkForCurrentConfigurationNumberIncrement(config, true);
  await (info.save() as unknown as Promise<void> | undefined);
  await (cache.save() as unknown as Promise<void> | undefined);

  const iids: Record<string, number> = {};
  for (const s of accessory.services) {
    iids[`${s.UUID}:${s.subtype ?? ''}`] = s.iid!;
  }
  return iids;
}

function readPersistedInfo(dir: string, username: string): { configVersion: number; pairedClients: Record<string, string>; signPk: string } {
  const key = `AccessoryInfo.${username.replace(/:/g, '').toUpperCase()}.json`;
  return JSON.parse(readFileSync(join(dir, key), 'utf8')) as { configVersion: number; pairedClients: Record<string, string>; signPk: string };
}

test('P0 persistence audit: upgrade v0.8.1 -> v0.8.3-beta.1 -> rollback preserves identity, pairings, AID/IIDs, and H.264/HEVC storage offline', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hk4k-p0-audit-'));
  try {
    HAPStorage.setCustomStoragePath(dir);

    // beta.11 graph -> beta.12 opt-in -> restart -> disable/rollback.
    for (const hevc of [false, true]) {
      const username = hevc ? 'AA:BB:CC:DD:EE:91' : 'AA:BB:CC:DD:EE:92';
      const uuid = hap.uuid.generate(username);
      let baseline: unknown;
      let previous = 0;
      let ptzId: number | undefined;
      for (const phase of ['beta11', 'beta12', 'restart', 'disable', 'rollback']) {
        const accessory = new Accessory('Camera', uuid);
        accessory.configureController(hevc ? makeDummySecureVideoController(uuid, true) : makeDummyH264Controller());
        const active = phase === 'beta12' || phase === 'restart';
        if (active) {
          const observable = { subscribe: () => ({ dispose() {} }) };
          const sensor = { id: 'lab', connected: true, capabilities: ['absolutePosition','tilt'],
            onConnectedChanged: observable, onPropertyChanged: observable,
            getValue: (key: string) => key === 'moving' ? false : { pan: 0, tilt: 0, zoom: 0 } } as unknown as SensorLike;
          new NativePtzService(accessory, hap, sensor, calibration('{"feedback":true,"sensorId":"lab","tilt":[-40,40]}'),
            () => true, () => true, async () => {}, () => {});
        }
        await attachAndPersistIsolated(accessory, username, '111-22-333');
        const { pairedClients, signPk, configVersion } = readPersistedInfo(dir, username);
        const existing = { pairedClients, signPk, aid: accessory.aid,
          ids: accessory.services.filter(s => s.UUID !== cameraControl).map(s =>
            [s.UUID, s.subtype, s.iid, s.characteristics.map(ch => [ch.UUID, ch.iid])]) };
        baseline ??= existing;
        assert.deepEqual(existing, baseline);
        const service = accessory.services.find(s => s.UUID === cameraControl);
        assert.equal(Boolean(service), active);
        if (service) {
          ptzId ??= service.iid!;
          assert.equal(service.iid, ptzId);
          assert.equal(await service.getCharacteristic(Characteristic.CurrentVerticalTiltAngle).handleGetRequest(), 0);
        }
        if (previous) assert.equal(configVersion !== previous, phase === 'beta12' || phase === 'disable');
        previous = configVersion;
      }
    }

    // 1. Simulate existing v0.8.1 H.264 accessory persistence
    const h264User = 'AA:BB:CC:DD:EE:01';
    const h264Uuid = hap.uuid.generate('h264-cam-1');
    const h264V081 = new Accessory('H264 Cam', h264Uuid);
    h264V081.configureController(makeDummyH264Controller());
    const h264IidsBefore = await attachAndPersistIsolated(h264V081, h264User, '111-22-333');
    const h264InfoBefore = readPersistedInfo(dir, h264User);

    // 2. Simulate existing v0.8.1 HEVC accessory persistence (with legacy streamManagement0 + HKSV state)
    const hevcUser = 'DE:F1:9B:E3:11:E0';
    const hevcUuid = hap.uuid.generate('hevc-cam-jardin');
    const hevcV081 = new Accessory('JARDIN-VIMTAG', hevcUuid);
    const hevcCtrlV081 = makeDummySecureVideoController(hevcUuid, false);
    hevcV081.configureController(hevcCtrlV081);
    const hevcIidsBefore = await attachAndPersistIsolated(hevcV081, hevcUser, '444-55-666');
    hevcCtrlV081.recordingManagement!.recordingManagementService.setCharacteristic(Characteristic.Active, 1);
    await new Promise(resolve => setTimeout(resolve, 150));

    const hevcInfoBefore = readPersistedInfo(dir, hevcUser);

    // 3. Upgrade to v0.8.3-beta.1 (H.264 unchanged; HEVC enables CMAF ingest)
    const h264V083 = new Accessory('H264 Cam', h264Uuid);
    h264V083.configureController(makeDummyH264Controller());
    const h264IidsAfter = await attachAndPersistIsolated(h264V083, h264User, '111-22-333');
    assert.deepEqual(h264IidsAfter, h264IidsBefore, 'H.264 IIDs must be 100% identical after upgrade');
    assert.equal(readPersistedInfo(dir, h264User).configVersion, h264InfoBefore.configVersion, 'H.264 configVersion must not bump');

    const hevcV083 = new Accessory('JARDIN-VIMTAG', hevcUuid);
    const hevcCtrlV083 = makeDummySecureVideoController(hevcUuid, true);
    hevcV083.configureController(hevcCtrlV083);
    const hevcIidsAfter = await attachAndPersistIsolated(hevcV083, hevcUser, '444-55-666');

    const hevcInfoAfter = readPersistedInfo(dir, hevcUser);
    assert.equal(hevcInfoAfter.signPk, hevcInfoBefore.signPk, 'HEVC Ed25519 identity must be preserved');
    assert.deepEqual(hevcInfoAfter.pairedClients, hevcInfoBefore.pairedClients, 'HEVC paired clients must be preserved');
    assert.equal(hevcV083.aid, 1, 'Standalone accessory AID must remain 1');
    assert.equal(hevcCtrlV083.recordingActive, true, 'Persisted recordingActive must survive upgrade');

    // Surviving services must keep identical IIDs
    for (const [key, iid] of Object.entries(hevcIidsBefore)) {
      if (key.startsWith(`${Service.CameraRTPStreamManagement.UUID}:`)) continue; // streamManagement0 migrated away
      assert.equal(hevcIidsAfter[key], iid, `Surviving service ${key} must keep IID ${iid}`);
    }
    assert.equal(hevcIidsAfter[`${Service.CameraRTPStreamManagement.UUID}:0`], undefined, 'Legacy streamManagement0 removed under CMAF');
    assert.ok(hevcIidsAfter[`${Service.CameraBufferManagement.UUID}:`], 'CameraBufferManagement added with new IID');
    assert.ok(hevcIidsAfter[`${Service.CameraKeyManagement.UUID}:`], 'CameraKeyManagement added with new IID');
    assert.ok(hevcIidsAfter[`${Service.CameraClientCertificateManagement.UUID}:`], 'CameraClientCertificateManagement added with new IID');

    // Simulate CMAF provisioning + session counter saved on v0.8.3-beta.1
    hevcCtrlV083.deserialize({
      homeKitCameraActive: 1,
      operatingModeIndicator: 1,
      globalStreamingEnabled: true,
      webrtcStreamingEnabled: true,
      rtpStreamingEnabled: true,
      motionEnabled: true,
      motionZonesActive: 0,
      recordingManagement: {
        recordingActive: true,
        recordingAudioActive: true,
        homeKitCameraActive: true,
        periodicSnapshotsActive: true,
        eventSnapshotsActive: true,
        configurationHash: { algorithm: 'sha256', hash: '' },
      },
      keys: [{ keyNumber: '987654321', key: Buffer.alloc(32, 5).toString('base64') }],
      currentKeyNumber: '987654321',
      eventSequenceNumber: '42',
      cmafSessionNumber: '3',
    });
    hevcCtrlV083.recordingManagement!.recordingManagementService.setCharacteristic(Characteristic.RecordingAudioActive, false);
    await new Promise(resolve => setTimeout(resolve, 150));

    const csKey = ControllerStorage.persistKey(hevcUser);
    const savedV083 = JSON.parse(readFileSync(join(dir, csKey), 'utf8')) as {
      accessories: Record<string, Array<{ type: string; controllerData: { data: Record<string, unknown> } }>>;
    };
    const svData = savedV083.accessories[hevcUuid]!.find(e => e.type === 'secure-video')!.controllerData.data;
    assert.equal(svData.cmafSessionNumber, '3');
    assert.equal(svData.currentKeyNumber, '987654321');

    // 4. Rollback simulation: reload persisted storage into non-ingest (v0.8.1-style) controller
    const hevcRollback = new Accessory('JARDIN-VIMTAG', hevcUuid);
    const hevcCtrlRollback = makeDummySecureVideoController(hevcUuid, false);
    hevcRollback.configureController(hevcCtrlRollback);
    const hevcIidsRollback = await attachAndPersistIsolated(hevcRollback, hevcUser, '444-55-666');

    const hevcInfoRollback = readPersistedInfo(dir, hevcUser);
    assert.equal(hevcInfoRollback.signPk, hevcInfoBefore.signPk);
    assert.deepEqual(hevcInfoRollback.pairedClients, hevcInfoBefore.pairedClients);
    assert.equal(hevcCtrlRollback.recordingActive, true, 'recordingActive preserved on rollback');
    assert.ok(hevcIidsRollback[`${Service.CameraRTPStreamManagement.UUID}:0`], 'streamManagement0 restored cleanly on rollback');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
