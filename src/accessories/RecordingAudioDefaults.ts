import type { HomeKitVideoMode } from './AccessoryConfigStore.ts';

interface WritableCharacteristic {
  value: unknown;
  updateValue(value: number): unknown;
}

/**
 * HAP-NodeJS initializes RecordingAudioActive to false for every new controller.
 * HomeKit 4K applies this one-time default after accessory.publish() restores
 * HAP state, then persists an initialization marker in the per-camera config.
 */
export function initializeHksv3RecordingAudioDefault(mode: HomeKitVideoMode, pending: boolean,
  characteristic: WritableCharacteristic | undefined): boolean {
  if (mode !== 'HKSV3_LOCAL_HEVC' || !pending || !characteristic || characteristic.value === true || characteristic.value === 1) return false;
  characteristic.updateValue(1);
  return true;
}
