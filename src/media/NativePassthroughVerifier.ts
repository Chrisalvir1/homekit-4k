import { StreamProcessingMode } from '../types/media.ts';
import type { StreamEvidence } from '../types/media.ts';
export class NativePassthroughVerifier {
  verify(_evidence: readonly StreamEvidence[] = []) {
    return { mode: StreamProcessingMode.UNKNOWN_NOT_VERIFIED,
      reason: 'No validated measurement backend exists in Phase 1.' };
  }
}
