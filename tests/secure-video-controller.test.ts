import assert from 'node:assert/strict';
import test from 'node:test';
import * as hap from '@homebridge/hap-nodejs';
import type { CameraRecordingDelegate, MultiTierRTPStreamingDelegate, WebRTCStreamingDelegate } from '@homebridge/hap-nodejs';
import { makeSecureVideoController } from '../src/accessories/HapCameraAccessory.ts';

test('real HAP accessory registers SecureVideoController with the WebRTC and RTP delegates connected', async () => {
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
    tiers: [{ identifier: 1, quality: 2, targetAverageBitrate: 2_800, peakBitrate: 3_000,
      width: 2560, height: 1440, frameRate: 30 }],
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
  const options = (controller as unknown as { options: { video: { codec: number }; webrtc: { delegate: unknown; maxSessions: number };
    rtp: { delegate: unknown }; ingest?: unknown } }).options;
  assert.equal(options.video.codec, 2, 'H.265/HEVC is registered in the real HAP controller');
  assert.equal(options.webrtc.delegate, webRtc, 'HAP WebRTC signaling resolves to HapWebRtcDelegate');
  assert.equal(options.rtp.delegate, rtp, 'HAP multi-tier RTP resolves to the SRTP media delegate');
  assert.equal(options.ingest, undefined, 'unverified CMAF direct upload stays unadvertised; recording uses HDS');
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
  accessory.removeController(controller);
});
