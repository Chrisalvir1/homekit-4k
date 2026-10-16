import type { AudioRoute, AudioTarget } from './AudioTypes.ts';
/** Explicit laboratory negotiation; never advertised as a HomeKit capability. */
export class AudioCapabilityResolver {
  laboratoryTarget(route: AudioRoute): AudioTarget | undefined {
    if (route === 'CLASSIC_CAMERA_AUDIO') return undefined; // Classic HAP requires its own actual selected configuration.
    if (route === 'HKSV_RECORDING_AUDIO') return { route, codec: 'AAC', profile: 'AAC_LC', sampleRate: 48000,
      channels: 1, bitrate: 32000, capabilitySource: 'EXPLICIT_SYNTHETIC_RECORDING_TARGET_NOT_HKSV_NEGOTIATION', laboratoryOnly: true };
    return { route, codec: 'OPUS', sampleRate: 48000, rtpClockRate: 48000, packetDurationMs: 20,
      channels: 1, bitrate: 24000, capabilitySource: 'RFC7587_SYNTHETIC_RTP_TARGET_NOT_HOMEKIT_NEGOTIATION', laboratoryOnly: true };
  }
  validate(target: AudioTarget): boolean {
    if (target.route === 'CLASSIC_CAMERA_AUDIO') return false;
    if (!target.capabilitySource.trim() || !Number.isSafeInteger(target.sampleRate) || target.sampleRate <= 0 ||
      ![1, 2].includes(target.channels) || !Number.isFinite(target.bitrate) || target.bitrate <= 0) return false;
    if (target.route === 'HKSV_RECORDING_AUDIO') return target.codec === 'AAC' && !!target.profile;
    if (target.codec === 'OPUS') return target.rtpClockRate === 48000 &&
      [2.5, 5, 10, 20, 40, 60].includes(target.packetDurationMs ?? 0) &&
      [8000, 12000, 16000, 24000, 48000].includes(target.sampleRate);
    return false;
  }
}
