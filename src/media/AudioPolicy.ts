import { StreamProcessingMode } from '../types/media.ts';
import type { MediaDecision, StreamCapabilities } from '../types/media.ts';
import { AudioCapabilityResolver } from '../audio/AudioCapabilityResolver.ts';
import { audioTranscodePlan } from '../audio/AudioTranscodePlan.ts';
import type { AudioSourceInspection, AudioTarget, LiveAudioPlan, RecordingAudioPlan } from '../audio/AudioTypes.ts';
export class AudioPolicy {
  live(input: AudioSourceInspection, target: AudioTarget): LiveAudioPlan {
    const plan = audioTranscodePlan(input, target);
    const allowed = new AudioCapabilityResolver().validate(target) && target.route !== 'HKSV_RECORDING_AUDIO' && plan.plannedProcessing !== 'UNKNOWN';
    return { ...plan, kind: 'LIVE', allowed, reason: allowed ? 'Explicit audio-only laboratory plan; video policy unchanged.' : 'Unknown input or route negotiation; audio is not started.' };
  }
  recording(input: AudioSourceInspection, target: AudioTarget): RecordingAudioPlan {
    const plan = audioTranscodePlan(input, target);
    const allowed = new AudioCapabilityResolver().validate(target) && target.route === 'HKSV_RECORDING_AUDIO' && plan.plannedProcessing !== 'UNKNOWN';
    return { ...plan, kind: 'RECORDING', allowed, reason: allowed ? 'Opus-only HKSV3 recording audio plan; transmission/recording negotiation is not yet verified.' : 'Unknown input or recording target; audio is not started.' };
  }
  decide(_source: StreamCapabilities, _targetCodec?: string): MediaDecision {
    return { allowed: false, processing: StreamProcessingMode.UNKNOWN_NOT_VERIFIED,
      requiresConsent: false, reason: 'Phase 1: audio execution unavailable; video policy is independent.' };
  }
}
