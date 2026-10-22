import test from 'node:test';
import assert from 'node:assert/strict';
import * as hap from '@homebridge/hap-nodejs';
import { IdentifierCache } from '@homebridge/hap-nodejs/dist/lib/model/IdentifierCache.js';
import { decode } from '@homebridge/hap-nodejs/dist/lib/util/tlv.js';
import { makeCameraController } from '../src/accessories/HapCameraAccessory.ts';
import { applyH264AudioServiceIdentity } from '../src/h264/LiveAudioPolicy.ts';

test('AAC-ELD migration changes only live IIDs, advertises AAC-ELD on the wire, and stays stable on reload', () => {
  const cache = new IdentifierCache('AA:BB:CC:DD:EE:FE');
  const create = (codec: 'OPUS' | 'AAC_ELD', migrate: boolean) => {
    const accessory = new hap.Accessory('H264 audio migration test', hap.uuid.generate('h264-audio-migration-test'));
    const delegate: hap.CameraStreamingDelegate & { options(): hap.CameraStreamingOptions } = {
      handleSnapshotRequest() {}, prepareStream() {}, handleStreamRequest() {},
      options: () => ({ supportedCryptoSuites: [0],
        video: { codec: { profiles: [0], levels: [0, 1, 2] }, resolutions: [[1920, 1080, 30]] },
        audio: { codecs: [{ type: codec === 'OPUS' ? 'OPUS' : 'AAC-eld', samplerate: [24], audioChannels: 1, bitrate: 0 }] } }),
    };
    const controller = makeCameraController(hap, delegate, true, {
      updateRecordingActive() {}, updateRecordingConfiguration() {},
      async *handleRecordingStreamRequest() {}, closeRecordingStream() {},
    });
    accessory.configureController(controller);
    if (migrate) applyH264AudioServiceIdentity(controller, codec);
    accessory._assignIDs(cache); // Unpublished test accessory: no network or persistent storage.
    const audio = controller.streamManagements[0]!.service.getCharacteristic(hap.Characteristic.SupportedAudioStreamConfiguration);
    const offer = decode(Buffer.from(audio.value as string, 'base64'));
    const wireCodec = decode(offer[1]!)[1]![0];
    const result = {
      uuid: accessory.UUID,
      live: controller.streamManagements.map(item => item.service.iid),
      audioIid: audio.iid,
      recording: accessory.getService(hap.Service.CameraRecordingManagement)!.iid,
      motion: controller.motionService!.iid,
      wireCodec,
    };
    accessory.removeController(controller);
    return result;
  };
  const before = create('AAC_ELD', false);
  const after = create('AAC_ELD', true);
  const reload = create('AAC_ELD', true);
  assert.notDeepEqual(after.live, before.live, 'new service identities force HomeKit to reload cached capabilities');
  assert.notEqual(after.audioIid, before.audioIid);
  assert.equal(after.wireCodec, 2, 'the wire offer must be AAC-ELD, not merely a policy label');
  assert.equal(after.uuid, before.uuid, 'accessory and pairing identity are retained');
  assert.equal(after.recording, before.recording, 'HKSV service identity is retained');
  assert.equal(after.motion, before.motion, 'motion service identity is retained');
  assert.deepEqual(reload, after, 'later reloads must not keep rotating service IDs');
  const ringBefore = create('OPUS', false);
  const ringAfter = create('OPUS', true);
  assert.deepEqual(ringAfter, ringBefore, 'Ring keeps the exact existing service identities and Opus offer');
  assert.equal(ringAfter.wireCodec, 3);
});
