import { createHash } from 'node:crypto';
import type { ElementaryVideoCodec } from './AccessUnitDigest.ts';

export const MIN_VERIFIED_CONSECUTIVE_AUS = 30;
export interface AccessUnitMatchInput {
  fixtureId: string;
  sessionId: string;
  codec: ElementaryVideoCodec;
  sourceDigests: readonly string[];
  outputDigests: readonly string[];
  sourceKeyframeIndices: readonly number[];
  outputKeyframeIndices: readonly number[];
  fps: number;
  incompleteAuCount: number;
  lostPacketCount: number;
}
export interface AccessUnitMatchResult {
  fixtureId: string; sessionId: string; codec: ElementaryVideoCodec; status: 'VERIFIED' | 'OBSERVED' | 'MISMATCHED' | 'NOT_AVAILABLE';
  sourceAuCount: number; outputAuCount: number; matchedAuCount: number; mismatchedAuCount: number; unmatchedAuCount: number;
  incompleteAuCount: number; lostPacketCount: number; matchRatio: number; consecutiveMatchCount: number;
  matchDurationMs: number; distinctMatchedAuCount: number; hasAlignedKeyframe: boolean;
  firstMatchedSourceIndex?: number; firstMatchedOutputIndex?: number;
  sourceSequenceDigest: string; outputSequenceDigest: string; reason: string;
}

const sequenceDigest = (digests: readonly string[]): string => createHash('sha256').update(digests.join('')).digest('hex');
const validDigests = (items: readonly string[]): boolean => items.length > 0 && items.every(item => /^[a-f0-9]{64}$/iu.test(item));

/** Longest contiguous ordered hash match; one repeated AU cannot establish identity. */
export class AccessUnitMatcher {
  constructor(private readonly minimumConsecutive = MIN_VERIFIED_CONSECUTIVE_AUS) {
    if (!Number.isSafeInteger(minimumConsecutive) || minimumConsecutive < 2 || minimumConsecutive > 4096) throw new RangeError('Invalid minimum AU match window');
  }
  compare(input: AccessUnitMatchInput): AccessUnitMatchResult {
    const source = input.sourceDigests.slice(0, 4096); const output = input.outputDigests.slice(0, 4096);
    if (!input.fixtureId.trim() || !input.sessionId.trim() || !validDigests(source) || !validDigests(output) ||
      !Number.isFinite(input.fps) || input.fps <= 0 || !Number.isSafeInteger(input.incompleteAuCount) || input.incompleteAuCount < 0 ||
      !Number.isSafeInteger(input.lostPacketCount) || input.lostPacketCount < 0) {
      return { fixtureId: input.fixtureId, sessionId: input.sessionId, codec: input.codec, status: 'NOT_AVAILABLE',
        sourceAuCount: source.length, outputAuCount: output.length, matchedAuCount: 0, mismatchedAuCount: output.length, unmatchedAuCount: output.length,
        incompleteAuCount: Math.max(0, input.incompleteAuCount || 0), lostPacketCount: Math.max(0, input.lostPacketCount || 0),
        matchRatio: 0, consecutiveMatchCount: 0, matchDurationMs: 0, distinctMatchedAuCount: 0, hasAlignedKeyframe: false,
        sourceSequenceDigest: sequenceDigest(source), outputSequenceDigest: sequenceDigest(output), reason: 'Invalid or unavailable bitstream evidence.' };
    }
    let previous = new Uint16Array(output.length + 1); let row = new Uint16Array(output.length + 1);
    let longest = 0; let sourceStart = -1; let outputStart = -1;
    for (let i = 0; i < source.length; i++) {
      row.fill(0);
      for (let j = 0; j < output.length; j++) {
        if (source[i] === output[j]) {
          const length = previous[j]! + 1; row[j + 1] = length;
          if (length > longest) { longest = length; sourceStart = i - length + 1; outputStart = j - length + 1; }
        }
      }
      const swap = previous; previous = row; row = swap;
    }
    const matched = longest ? source.slice(sourceStart, sourceStart + longest) : [];
    const distinctMatchedAuCount = new Set(matched).size;
    // A fixture may enter the loop at a non-zero offset, so output units outside
    // the longest window are unaligned, not automatically mismatched. Count an
    // AU as mismatched only when its normalized VCL digest does not occur in the
    // source fixture at all.
    const sourceDigestSet = new Set(source);
    const mismatchedAuCount = output.reduce((count, digest) => count + Number(!sourceDigestSet.has(digest)), 0);
    const unmatchedAuCount = Math.max(0, output.length - longest);
    // A run of N video frames spans N frame durations; use the source rate as the bounded duration estimate.
    const matchDurationMs = longest ? Math.round(longest * 1000 / input.fps) : 0;
    const hasAlignedKeyframe = sourceStart >= 0 && input.sourceKeyframeIndices.some(index => {
      const relative = index - sourceStart;
      return relative >= 0 && relative < longest && input.outputKeyframeIndices.includes(outputStart + relative);
    });
    const enough = longest >= this.minimumConsecutive && matchDurationMs >= 1000 && distinctMatchedAuCount >= 2 && mismatchedAuCount === 0 &&
      input.incompleteAuCount === 0 && input.lostPacketCount === 0 && hasAlignedKeyframe;
    const reason = enough
      ? 'At least 30 consecutive normalized AUs match the selected local fixture, including an aligned keyframe; every output AU digest occurs in the fixture and no RTP loss or incomplete AU was observed.'
      : mismatchedAuCount > 0 ? 'Output contains VCL AU digests that do not occur in the selected fixture; packaging-only classification is not supported.'
      : !hasAlignedKeyframe ? 'No aligned keyframe was found in the matching window.'
        : input.lostPacketCount || input.incompleteAuCount ? 'RTP loss or incomplete AUs prevent positive bitstream identity.'
          : 'The contiguous matching window does not meet the AU, duration, and distinct-content thresholds.';
    const status = enough ? 'VERIFIED' : longest ? 'OBSERVED' : mismatchedAuCount ? 'MISMATCHED' : 'NOT_AVAILABLE';
    return { fixtureId: input.fixtureId, sessionId: input.sessionId, codec: input.codec,
      status, sourceAuCount: source.length,
      outputAuCount: output.length, matchedAuCount: longest, mismatchedAuCount, unmatchedAuCount,
      incompleteAuCount: input.incompleteAuCount, lostPacketCount: input.lostPacketCount,
      matchRatio: Number((longest / Math.max(source.length, output.length, 1)).toFixed(6)), consecutiveMatchCount: longest,
      matchDurationMs, distinctMatchedAuCount, firstMatchedSourceIndex: sourceStart >= 0 ? sourceStart : undefined,
      hasAlignedKeyframe, firstMatchedOutputIndex: outputStart >= 0 ? outputStart : undefined,
      sourceSequenceDigest: sequenceDigest(source), outputSequenceDigest: sequenceDigest(output), reason };
  }
}
