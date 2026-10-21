import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initializeHksv3RecordingAudioDefault } from '../src/accessories/RecordingAudioDefaults.ts';

test('new HEVC/HKSV3 accessory enables recording audio by default', () => {
  const characteristic = { value: 0, updateValue(value: number) { this.value = value; } };
  assert.equal(initializeHksv3RecordingAudioDefault('HKSV3_LOCAL_HEVC', true, characteristic), true);
  assert.equal(characteristic.value, 1);
});

test('recording-audio default does not alter H.264 or an already-enabled value', () => {
  const characteristic = { value: 0, updates: 0, updateValue(value: number) { this.value = value; this.updates++; } };
  assert.equal(initializeHksv3RecordingAudioDefault('CLASSIC_H264', true, characteristic), false);
  assert.equal(characteristic.value, 0);
  characteristic.value = 1;
  assert.equal(initializeHksv3RecordingAudioDefault('HKSV3_LOCAL_HEVC', true, characteristic), false);
  assert.equal(characteristic.updates, 0);
  characteristic.value = 0;
  assert.equal(initializeHksv3RecordingAudioDefault('HKSV3_LOCAL_HEVC', false, characteristic), false);
  assert.equal(characteristic.updates, 0);
});
