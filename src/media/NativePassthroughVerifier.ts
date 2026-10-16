import { StreamProcessingMode } from '../types/media.ts';
import type { StreamEvidence, VideoEvidence } from '../types/media.ts';
export class NativePassthroughVerifier {
  verify(evidence: readonly (StreamEvidence | VideoEvidence)[] = [], expectedSessionId?: string) {
    const detailed = evidence.filter((item): item is VideoEvidence => 'kind' in item &&
      ['DECLARATION', 'PROBE', 'PROCESSING_TRACE', 'BITSTREAM_COMPARISON', 'SOURCE_OUTPUT_COMPARISON'].includes(item.kind));
    const sessions = new Set(detailed.map(item => item.sessionId));
    const sessionId = expectedSessionId ?? (sessions.size === 1 ? [...sessions][0] : undefined);
    const correlated = sessionId ? detailed.filter(item => item.sessionId === sessionId) : [];
    const trace = correlated.filter((item): item is Extract<VideoEvidence, { kind: 'PROCESSING_TRACE' }> => item.kind === 'PROCESSING_TRACE');
    const sourceOutputEvidence = correlated.filter((item): item is Extract<VideoEvidence, { kind: 'SOURCE_OUTPUT_COMPARISON' }> => item.kind === 'SOURCE_OUTPUT_COMPARISON');
    const sourceOutput = sourceOutputEvidence.find(item => item.status === 'VERIFIED' && item.fixtureId.length > 0 &&
        /^[a-f0-9]{64}$/iu.test(item.sourceSequenceDigest) && /^[a-f0-9]{64}$/iu.test(item.outputSequenceDigest) &&
        Number.isSafeInteger(item.sourceAuCount) && item.sourceAuCount >= 30 &&
        Number.isSafeInteger(item.outputAuCount) && item.outputAuCount >= 30 &&
        Number.isSafeInteger(item.mismatchCount) && item.mismatchCount === 0 &&
        Number.isSafeInteger(item.matchedAuCount) && item.matchedAuCount >= 30 &&
        Number.isSafeInteger(item.consecutiveMatchCount) && item.consecutiveMatchCount >= 30 &&
        Number.isSafeInteger(item.matchDurationMs) && item.matchDurationMs >= 1000 &&
        Number.isSafeInteger(item.distinctMatchedAuCount) && item.distinctMatchedAuCount >= 2 &&
        item.hasAlignedKeyframe === true &&
        item.incompleteAuCount === 0 && item.lostPacketCount === 0 && item.matchRatio > 0 && item.matchRatio <= 1);
    const comparison = correlated.filter((item): item is Extract<VideoEvidence, { kind: 'BITSTREAM_COMPARISON' }> => item.kind === 'BITSTREAM_COMPARISON')
      .find(item => /^[a-f0-9]{64}$/i.test(item.inputAccessUnitDigest) &&
        item.inputAccessUnitDigest === item.outputAccessUnitDigest && Number.isSafeInteger(item.matchedAccessUnits) && item.matchedAccessUnits > 0);
    if (trace.some(item => item.operation === 'ENCODER')) return { mode: StreamProcessingMode.VIDEO_TRANSCODING,
      verified: false, reason: 'Host trace reports an encoder in the video path.' };
    if (sourceOutput) {
      if (trace.some(item => item.operation === 'PACKET_COPY')) return {
        mode: StreamProcessingMode.VERIFIED_PASSTHROUGH, verified: true,
        reason: 'The session has a packet-copy trace and at least 30 consecutive normalized AUs match its selected source fixture.',
      };
      return { mode: StreamProcessingMode.REMUX_REPACKETIZATION, verified: true,
        reason: 'At least 30 consecutive normalized source/output AUs, including a keyframe, match for one correlated session. The compressed video content was preserved; internal processing trace is not exposed.' };
    }
    const latestSourceOutput = sourceOutputEvidence.at(-1);
    if (latestSourceOutput) return { mode: StreamProcessingMode.UNKNOWN_NOT_VERIFIED, verified: false,
      reason: latestSourceOutput.reason };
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
