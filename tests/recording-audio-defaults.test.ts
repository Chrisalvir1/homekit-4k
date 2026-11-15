import assert from 'node:assert/strict';
import { test } from 'node:test';
import { H264_RECORDING_AUDIO_POLICY_VERSION, HEVC_RECORDING_AUDIO_POLICY_VERSION, RECORDING_AUDIO_POLICY_VERSION } from '../src/accessories/AccessoryConfigStore.ts';
import { initializeRecordingAudioDefault, shouldInitializeRecordingAudio } from '../src/accessories/RecordingAudioDefaults.ts';

test('new HEVC/HKSV3 accessory enables recording audio by default', () => {
  const characteristic = { value: 0, updateValue(value: number) { this.value = value; } };
  assert.equal(initializeRecordingAudioDefault('HKSV3_LOCAL_HEVC', true, characteristic), true);
  assert.equal(characteristic.value, 1);
});

test('new H.264/HKSV and HEVC/HKSV3 accessories enable recording audio once', () => {
  const characteristic = { value: 0, updates: 0, updateValue(value: number) { this.value = value; this.updates++; } };
  assert.equal(initializeRecordingAudioDefault('CLASSIC_H264', true, characteristic), true);
  assert.equal(characteristic.value, 1);
  characteristic.value = 1;
  assert.equal(initializeRecordingAudioDefault('HKSV3_LOCAL_HEVC', true, characteristic), false);
  assert.equal(characteristic.updates, 1);
  characteristic.value = 0;
  assert.equal(initializeRecordingAudioDefault('CLASSIC_H264', false, characteristic), false);
  assert.equal(characteristic.updates, 1);
});

test('versioned recording-audio defaults are independent between H.264 and HEVC', () => {
  assert.equal(shouldInitializeRecordingAudio('HKSV3_LOCAL_HEVC', 1, true, HEVC_RECORDING_AUDIO_POLICY_VERSION), true);
  assert.equal(shouldInitializeRecordingAudio('HKSV3_LOCAL_HEVC', HEVC_RECORDING_AUDIO_POLICY_VERSION, true,
    HEVC_RECORDING_AUDIO_POLICY_VERSION), false);
  assert.equal(shouldInitializeRecordingAudio('CLASSIC_H264', 0, true, RECORDING_AUDIO_POLICY_VERSION.CLASSIC_H264), true);
  assert.equal(shouldInitializeRecordingAudio('CLASSIC_H264', 1, true, H264_RECORDING_AUDIO_POLICY_VERSION), true);
  assert.equal(shouldInitializeRecordingAudio('CLASSIC_H264', RECORDING_AUDIO_POLICY_VERSION.CLASSIC_H264, true,
    RECORDING_AUDIO_POLICY_VERSION.CLASSIC_H264), false);
  assert.equal(shouldInitializeRecordingAudio('HKSV3_LOCAL_HEVC', 0, false, HEVC_RECORDING_AUDIO_POLICY_VERSION), false);
});
