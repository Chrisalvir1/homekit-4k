import type { HomeKitVideoMode } from './AccessoryConfigStore.ts';

interface WritableCharacteristic {
  value: unknown;
  updateValue(value: number): unknown;
}

/**
 * HAP-NodeJS initializes RecordingAudioActive to false for a new controller.
 * Apply the codec profile's audio-on default only after accessory.publish()
 * restores HAP state, then persist its policy version per camera.
 */
export function initializeRecordingAudioDefault(mode: HomeKitVideoMode, pending: boolean,
  characteristic: WritableCharacteristic | undefined): boolean {
  if ((mode !== 'CLASSIC_H264' && mode !== 'HKSV3_LOCAL_HEVC') || !pending || !characteristic ||
    characteristic.value === true || characteristic.value === 1) return false;
  characteristic.updateValue(1);
  return true;
}

export function shouldInitializeRecordingAudio(mode: HomeKitVideoMode, appliedPolicyVersion: number,
  characteristicAvailable: boolean, currentPolicyVersion: number): boolean {
  return (mode === 'CLASSIC_H264' || mode === 'HKSV3_LOCAL_HEVC') && characteristicAvailable && appliedPolicyVersion < currentPolicyVersion;
}

/** Backwards-compatible names retained for existing callers and migration tests. */
export const initializeHksv3RecordingAudioDefault = initializeRecordingAudioDefault;
export const shouldInitializeHksv3RecordingAudio = shouldInitializeRecordingAudio;
