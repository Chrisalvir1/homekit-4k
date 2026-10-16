import { StreamProcessingMode } from '../types/media.ts';
import type { MediaDecision, StreamCapabilities } from '../types/media.ts';
export class VideoPolicy {
  decide(_source: StreamCapabilities, _targetCodec?: string): MediaDecision {
    return { allowed: false, processing: StreamProcessingMode.UNKNOWN_NOT_VERIFIED,
      requiresConsent: false, reason: 'Phase 1: video execution unavailable; no implicit transcoding.' };
  }
}
