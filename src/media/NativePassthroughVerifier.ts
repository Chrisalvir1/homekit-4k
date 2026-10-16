import { StreamProcessingMode } from '../types/media.ts';
import type { StreamEvidence, VideoEvidence } from '../types/media.ts';
export class NativePassthroughVerifier {
  verify(evidence: readonly (StreamEvidence | VideoEvidence)[] = [], expectedSessionId?: string) {
    const detailed = evidence.filter((item): item is VideoEvidence => 'kind' in item &&
      ['DECLARATION', 'PROBE', 'PROCESSING_TRACE', 'BITSTREAM_COMPARISON'].includes(item.kind));
    const sessions = new Set(detailed.map(item => item.sessionId));
    const sessionId = expectedSessionId ?? (sessions.size === 1 ? [...sessions][0] : undefined);
    const correlated = sessionId ? detailed.filter(item => item.sessionId === sessionId) : [];
    const trace = correlated.filter((item): item is Extract<VideoEvidence, { kind: 'PROCESSING_TRACE' }> => item.kind === 'PROCESSING_TRACE');
    const comparison = correlated.filter((item): item is Extract<VideoEvidence, { kind: 'BITSTREAM_COMPARISON' }> => item.kind === 'BITSTREAM_COMPARISON')
      .find(item => /^[a-f0-9]{64}$/i.test(item.inputAccessUnitDigest) &&
        item.inputAccessUnitDigest === item.outputAccessUnitDigest && Number.isSafeInteger(item.matchedAccessUnits) && item.matchedAccessUnits > 0);
    if (trace.some(item => item.operation === 'ENCODER')) return { mode: StreamProcessingMode.VIDEO_TRANSCODING,
      verified: false, reason: 'Host trace reports an encoder in the video path.' };
    if (comparison && trace.some(item => item.operation === 'REMUX' || item.operation === 'RTP_REPACKETIZATION' || item.operation === 'BITSTREAM_FILTER')) {
      return { mode: StreamProcessingMode.REMUX_REPACKETIZATION, verified: true,
        reason: 'Compressed access units match after normalization; host trace records repackaging.' };
    }
    if (comparison && trace.some(item => item.operation === 'PACKET_COPY')) return {
      mode: StreamProcessingMode.VERIFIED_PASSTHROUGH, verified: true,
      reason: 'Host trace confirms packet copy and normalized compressed access-unit digests match.',
    };
    return { mode: StreamProcessingMode.UNKNOWN_NOT_VERIFIED, verified: false,
      reason: 'Codec/resolution declarations or input probes do not prove output processing. Require correlated evidence for one session: a host trace and matching compressed access units.' };
  }
}
