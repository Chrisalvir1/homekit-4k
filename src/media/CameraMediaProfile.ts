import type { HomeKitVideoMode } from '../accessories/AccessoryConfigStore.ts';

/**
 * Portable, versioned defaults. They describe how HomeKit 4K routes media after
 * Camera.UI has identified a source; they never rewrite Camera.UI, go2rtc, or a
 * camera URL. Per-camera choices remain in AccessoryConfigStore.
 */
export const CAMERA_MEDIA_PROFILE_VERSION = 1;

export interface CameraMediaFacts {
  probedCodec?: string;
  declaredCodec?: string;
}

export function modeForCameraMedia(facts: CameraMediaFacts): HomeKitVideoMode | undefined {
  const fromProbe = modeForCodec(facts.probedCodec);
  // A recognized runtime probe is authoritative. If the probe is absent or
  // reports an unknown label, accept a recognized Camera.UI source declaration.
  return fromProbe ?? modeForCodec(facts.declaredCodec);
}

function modeForCodec(value: string | undefined): HomeKitVideoMode | undefined {
  const codec = value?.trim().toUpperCase();
  if (codec === 'HEVC' || codec === 'H265' || codec === 'H.265') return 'HKSV3_LOCAL_HEVC';
  if (codec === 'H264' || codec === 'H.264' || codec === 'AVC') return 'CLASSIC_H264';
  return undefined;
}

export function mediaProfileDescription(mode: HomeKitVideoMode): string {
  return mode === 'HKSV3_LOCAL_HEVC'
    ? `HEVC/HKSV3 profile v${CAMERA_MEDIA_PROFILE_VERSION}: native HEVC video; negotiated live audio; AAC-LC HDS recording audio.`
    : `H.264/HKSV profile v${CAMERA_MEDIA_PROFILE_VERSION}: native H.264 video; negotiated live audio; AAC-LC HDS recording audio.`;
}
