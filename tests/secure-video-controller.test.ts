import assert from 'node:assert/strict';
import test from 'node:test';
import * as hap from '@homebridge/hap-nodejs';
import type { CameraRecordingDelegate, MultiTierRTPStreamingDelegate, WebRTCStreamingDelegate } from '@homebridge/hap-nodejs';
import { ed25519Sign, ed25519Verify } from '@homebridge/hap-nodejs/dist/lib/util/hapCrypto.js';
import { makeSecureVideoController } from '../src/accessories/HapCameraAccessory.ts';

for (const pilot of [false, true]) test(`real HAP registers Secure Video streaming and scoped CMAF services (pilot=${pilot})`, async () => {
  const writes: Array<{ stage: string; details: Record<string, string | number | boolean> }> = [];
  const webRtc: WebRTCStreamingDelegate = {
    async handleSolicitOffer() { throw new Error('not invoked by this construction test'); },
    async handleProvideAnswer() {}, async handleReoffer() { throw new Error('not invoked'); },
    async handleUpdateSession() {}, async handleEndSession() {},
  };
  const rtp: MultiTierRTPStreamingDelegate = {
    async prepareStream() { throw new Error('not invoked by this construction test'); },
    async startStream() {}, async stopStream() {},
  };
  const controller = makeSecureVideoController(hap, {
    sensorUuid: hap.uuid.generate('homekit4k-test-sensor'), width: 2560, height: 1440,
    twoWayAudio: true,
    tiers: [{ identifier: 1, quality: 2, targetAverageBitrate: 2_800, peakBitrate: 3_000,
      width: 2560, height: 1440, frameRate: 30 }],
    ...(pilot ? { ingest: { delegate: { async *streamClip() {} },
      diagnostic: (stage: string, details: Record<string, string | number | boolean>) => writes.push({ stage, details }) } } : {}),
    webrtc: webRtc, rtp, recordingDelegate: {
      updateRecordingActive() {}, updateRecordingConfiguration() {},
      async *handleRecordingStreamRequest() {},
      closeRecordingStream() {},
    } as CameraRecordingDelegate,
    recordingResolutions: [[1920, 1080, 30]], snapshot: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
  });
  const accessory = new hap.Accessory('HomeKit 4K controller wiring test', hap.uuid.generate('homekit4k-test-accessory'));
  accessory.configureController(controller);

  const context = (accessory as unknown as { controllers: Record<string, { controller: unknown }> }).controllers['secure-video'];
  assert.ok(context);
  assert.equal(context.controller, controller);
  const options = (controller as unknown as { options: { video: { codec: number }; audio: { twoWayAudio?: boolean }; webrtc: { delegate: unknown; maxSessions: number };
    rtp: { delegate: unknown }; ingest?: unknown } }).options;
  assert.equal(options.video.codec, 2, 'H.265/HEVC is registered in the real HAP controller');
  assert.equal(options.audio.twoWayAudio, true, 'the HAP controller offers talkback when source capability is confirmed');
  assert.ok((controller as unknown as { speakerService?: unknown }).speakerService, 'HAP exposes its Speaker service for HomeKit talkback');
  assert.equal(options.webrtc.delegate, webRtc, 'HAP WebRTC signaling resolves to HapWebRtcDelegate');
  assert.equal(options.rtp.delegate, rtp, 'HAP multi-tier RTP resolves to the SRTP media delegate');
  assert.equal(Boolean(options.ingest), pilot);
  for (const service of [hap.Service.CameraBufferManagement, hap.Service.CameraClientCertificateManagement, hap.Service.CameraKeyManagement]) {
    assert.equal(Boolean(accessory.getService(service)), pilot);
  }
  if (pilot) {
    const connection = {} as hap.HAPConnection;
    await controller.recordingManagementService!.getCharacteristic(hap.Characteristic.Active).handleSetRequest(1, connection);
    const key = accessory.getService(hap.Service.CameraKeyManagement)!.getCharacteristic(hap.Characteristic.CameraKey);
    await assert.rejects(key.handleSetRequest('AQEA', connection));
    assert.deepEqual(writes.map(({ stage, details }) => [stage, details.outcome]), [
      ['RecordingActive', 'received'], ['RecordingActive', 'accepted'], ['key-provision', 'received'], ['key-provision', 'rejected'],
    ]);
    assert.ok(writes.at(-1)!.details.status);
  }
  assert.ok(accessory.getService(hap.Service.CameraOperatingMode));
  assert.ok(accessory.getService(hap.Service.DataStreamTransportManagement));
  const webrtc = (controller as unknown as { webrtcStreamManagementService: InstanceType<typeof hap.Service.CameraWebRTCStreamManagement> })
    .webrtcStreamManagementService;
  const statusActive = webrtc.getCharacteristic(hap.Characteristic.StatusActive);
  assert.equal(statusActive.value, true, 'Apple Home must see the required WebRTC Status Active characteristic enabled');
  webrtc.getCharacteristic(hap.Characteristic.StreamingEnabled).updateValue(false);
  assert.equal(statusActive.value, false, 'WebRTC Status Active follows the WebRTC Streaming Enabled switch');
  webrtc.getCharacteristic(hap.Characteristic.StreamingEnabled).updateValue(true);
  assert.equal(statusActive.value, true, 'WebRTC Status Active re-enables when streaming is enabled');
  assert.equal(options.webrtc.maxSessions, 6, 'the advertised delegate capacity meets Apple’s six-session minimum');
  const indicator = (controller as unknown as { globalOperatingModeService: InstanceType<typeof hap.Service.CameraGlobalOperatingMode> })
    .globalOperatingModeService.getCharacteristic(hap.Characteristic.CameraOperatingModeIndicator);
  indicator.updateValue(hap.Characteristic.CameraOperatingModeIndicator.DISABLE);
  const saved = controller.serialize();
  assert.equal(saved?.operatingModeIndicator, hap.Characteristic.CameraOperatingModeIndicator.DISABLE,
    'HAP controller state must serialize the user-selected indicator setting');
  controller.deserialize(saved!);
  assert.equal(Boolean(indicator.value), false,
    'HAP controller restores the selected indicator state as disabled');

  const information = accessory.getService(hap.Service.AccessoryInformation)!;
  const hapNodeVersion = hap.HAPLibraryVersion().match(/^\d+\.\d+\.\d+/u)?.[0] ?? hap.HAPLibraryVersion();
  const firmwareRevision = `0.6.31 HAP Node ${hapNodeVersion}`;
  information.setCharacteristic(hap.Characteristic.FirmwareRevision, firmwareRevision);
  assert.equal(information.getCharacteristic(hap.Characteristic.FirmwareRevision).value, firmwareRevision,
    'real HAP accepts the clean plugin/HAP Node firmware revision exposed to Apple Home');

  accessory.removeController(controller);
});


test('HAP 2.3.0 native Ed25519 accepts the 64-byte TweetNaCl key layout persisted by 2.2.3', () => {
  // RFC 8032 test vector 1. HAP 2.2.3/tweetnacl persisted secret keys as
  // 32-byte seed + 32-byte public key; 2.3.0 must continue accepting it.
  const seed = Buffer.from('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'hex');
  const publicKey = Buffer.from('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a', 'hex');
  const legacySecretKey = Buffer.concat([seed, publicKey]);
  const expectedSignature = Buffer.from(
    'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155' +
    '5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    'hex',
  );

  const signature = ed25519Sign(Buffer.alloc(0), legacySecretKey);
  assert.deepEqual(signature, expectedSignature,
    'native HAP 2.3.0 signing must preserve the exact Ed25519 result for a legacy TweetNaCl secret key');
  assert.equal(ed25519Verify(Buffer.alloc(0), signature, publicKey), true,
    'native HAP 2.3.0 verification must accept the legacy paired public-key format');
});
