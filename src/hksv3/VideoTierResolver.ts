import type { VideoSourceInspection, VideoSourceRole } from '../types/media.ts';

export type Hksv3SensorClass = '4K' | '2K' | '1080P';
export type Hksv3VideoTier = 'HIGH' | 'MEDIUM' | 'LOW';
export type Hksv3TierStatus = 'SUPPORTED' | 'UNSUPPORTED' | 'UNKNOWN';

export interface Hksv3TierRequirement {
  tier: Hksv3VideoTier;
  profiles: readonly { width: number; height: number; fps: number }[];
  targetAverageBitrateKbps: number;
  maxBitrateKbps: number;
}

export interface Hksv3TierResult {
  tier: Hksv3VideoTier;
  status: Hksv3TierStatus;
  sourceId?: string;
  candidateSourceId?: string;
  reason: string;
}

export interface Hksv3TierResolution {
  sensorClass: Hksv3SensorClass;
  status: Hksv3TierStatus;
  tiers: readonly Hksv3TierResult[];
  reason: string;
}

/** Evidence envelope from a bounded source-concurrency test; it is not populated from source listing alone. */
export interface Hksv3ConcurrencyEvidence {
  result: 'VERIFIED';
  runId: string;
  attemptId: string;
  observedAt: string;
  sourceIds: readonly string[];
}

const requirements: Record<Hksv3SensorClass, readonly Hksv3TierRequirement[]> = {
  '4K': [
    { tier: 'HIGH', profiles: [{ width: 3840, height: 2160, fps: 24 }, { width: 3840, height: 2160, fps: 30 }], targetAverageBitrateKbps: 4500, maxBitrateKbps: 5000 },
    { tier: 'MEDIUM', profiles: [{ width: 1920, height: 1080, fps: 30 }], targetAverageBitrateKbps: 1700, maxBitrateKbps: 1800 },
    { tier: 'LOW', profiles: [{ width: 640, height: 360, fps: 15 }, { width: 426, height: 240, fps: 30 }], targetAverageBitrateKbps: 180, maxBitrateKbps: 190 },
  ],
  '2K': [
    { tier: 'HIGH', profiles: [{ width: 2560, height: 1440, fps: 24 }, { width: 2560, height: 1440, fps: 30 }], targetAverageBitrateKbps: 2800, maxBitrateKbps: 3000 },
    { tier: 'MEDIUM', profiles: [{ width: 1920, height: 1080, fps: 30 }], targetAverageBitrateKbps: 1700, maxBitrateKbps: 1800 },
    { tier: 'LOW', profiles: [{ width: 640, height: 360, fps: 15 }, { width: 426, height: 240, fps: 30 }], targetAverageBitrateKbps: 180, maxBitrateKbps: 190 },
  ],
  '1080P': [
    { tier: 'HIGH', profiles: [{ width: 1920, height: 1080, fps: 30 }], targetAverageBitrateKbps: 1700, maxBitrateKbps: 1800 },
    { tier: 'MEDIUM', profiles: [{ width: 1280, height: 720, fps: 30 }], targetAverageBitrateKbps: 768, maxBitrateKbps: 800 },
    { tier: 'LOW', profiles: [{ width: 640, height: 360, fps: 15 }, { width: 426, height: 240, fps: 30 }], targetAverageBitrateKbps: 180, maxBitrateKbps: 190 },
  ],
};

const measured = (source: VideoSourceInspection, role: VideoSourceRole): boolean =>
  source.roles?.includes(role) === true || source.role === role;

function measuredValue<T>(value: { value: T; provenance: string } | undefined): T | undefined {
  return value && value.provenance !== 'DECLARED' ? value.value : undefined;
}

function closeToAny(value: number, allowed: readonly number[]): boolean {
  // Accept common fractional camera clocks (23.976/29.97) without treating 25 or 31 fps as 24/30.
  return allowed.some(target => Math.abs(value - target) <= 0.5);
}

function match(source: VideoSourceInspection, requirement: Hksv3TierRequirement): 'MATCH' | 'MISMATCH' | 'UNKNOWN' {
  if (source.probeStatus !== 'AVAILABLE') return 'UNKNOWN';
  const codec = measuredValue(source.codec);
  const width = measuredValue(source.width);
  const height = measuredValue(source.height);
  const fps = measuredValue(source.fps);
  if (codec === undefined || width === undefined || height === undefined || fps === undefined) return 'UNKNOWN';
  if (codec !== 'HEVC') return 'MISMATCH';
  return requirement.profiles.some(profile => profile.width === width && profile.height === height && closeToAny(fps, [profile.fps]))
    ? 'MATCH' : 'MISMATCH';
}

/**
 * Evaluates only Apple video-tier inputs. SUPPORTED requires HEVC metadata from a probe/measurement
 * and explicit evidence that the selected source participates in a concurrent-tier test. A list of
 * sources or a declared role alone never proves that the accessory can deliver tiers concurrently.
 * This does not establish bitrate compliance, packetization, SRTP, HAP negotiation, or playback.
 */
export class Hksv3VideoTierResolver {
  resolve(input: {
    sensorClass: Hksv3SensorClass;
    sources: readonly VideoSourceInspection[];
    concurrencyEvidence?: Hksv3ConcurrencyEvidence;
  }): Hksv3TierResolution {
    const evidence = input.concurrencyEvidence;
    const evidenceValid = evidence?.result === 'VERIFIED' && !!evidence.runId.trim() && !!evidence.attemptId.trim()
      && Number.isFinite(Date.parse(evidence.observedAt)) && new Set(evidence.sourceIds).size >= 3
      && evidence.sourceIds.every(sourceId => !!sourceId.trim());
    const concurrent = new Set(evidenceValid ? evidence.sourceIds : []);
    const assignedSourceIds = new Set<string>();
    const tiers = requirements[input.sensorClass].map(requirement => {
      const candidates = input.sources.filter(source => measured(source, requirement.tier) && match(source, requirement) === 'MATCH');
      const concurrentCandidates = candidates.filter(source => concurrent.has(source.sourceId));
      const candidate = concurrentCandidates.find(source => !assignedSourceIds.has(source.sourceId));
      if (candidate) {
        assignedSourceIds.add(candidate.sourceId);
        return { tier: requirement.tier, status: 'SUPPORTED' as const, sourceId: candidate.sourceId,
          candidateSourceId: candidate.sourceId,
          reason: 'HEVC codec, resolution and frame rate were measured, and this source is included in a verified, correlated concurrent-tier test.' };
      }
      if (candidates.length) return { tier: requirement.tier, status: 'UNKNOWN' as const, candidateSourceId: candidates[0]!.sourceId,
        reason: concurrentCandidates.length
          ? 'Concurrent evidence reuses a source ID already assigned to another tier; distinct source identities are required.'
          : 'A matching measured HEVC source exists, but concurrent delivery has not been verified.' };
      const relevant = input.sources.filter(source => measured(source, requirement.tier));
      const unknown = relevant.some(source => match(source, requirement) === 'UNKNOWN');
      return { tier: requirement.tier, status: unknown || relevant.length === 0 ? 'UNKNOWN' as const : 'UNSUPPORTED' as const,
        reason: unknown || relevant.length === 0
          ? 'There is not enough measured source evidence to determine this tier.'
          : 'No source with this role matches the required measured HEVC resolution and frame rate.' };
    });
    const status: Hksv3TierStatus = tiers.every(tier => tier.status === 'SUPPORTED') ? 'SUPPORTED'
      : tiers.some(tier => tier.status === 'UNSUPPORTED') ? 'UNSUPPORTED' : 'UNKNOWN';
    return { sensorClass: input.sensorClass, status, tiers,
      reason: status === 'SUPPORTED'
        ? 'All three measured HEVC tiers have explicit concurrent-delivery evidence; full HKSV3 conformance is not implied.'
        : 'The required three-tier HEVC input set is incomplete or has not been verified concurrently.' };
  }
}

export function hksv3TierRequirements(sensorClass: Hksv3SensorClass): readonly Hksv3TierRequirement[] {
  return requirements[sensorClass];
}
