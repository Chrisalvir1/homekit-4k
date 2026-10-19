import { StreamProcessingMode } from '../types/media.ts';
import type { MediaDecision, StreamCapabilities, VideoDecision, VideoEvidence, VideoRequirement, VideoSourceInspection } from '../types/media.ts';
import { VideoCapabilityResolver } from './VideoCapabilityResolver.ts';
export class VideoPolicy {
  constructor(private readonly capabilities = new VideoCapabilityResolver()) {}
  decide(_source: StreamCapabilities, _targetCodec?: string): MediaDecision {
    return { allowed: false, processing: StreamProcessingMode.UNKNOWN_NOT_VERIFIED,
      requiresConsent: false, reason: 'Video execution is not enabled; no implicit transcoding.' };
  }
  decidePlan(input: VideoSourceInspection | null, requirement: VideoRequirement, alternatives: string[] = []): VideoDecision {
    const generatedAt = new Date().toISOString();
    const evidence: VideoEvidence[] = input?.codec ? [input.codec.provenance === 'DECLARED'
      ? { sessionId: 'plan-only', observedAt: input.codec.observedAt ?? input.inspectedAt, kind: 'DECLARATION', detail: `Declared codec: ${input.codec.value}` }
      : { sessionId: 'plan-only', observedAt: input.codec.observedAt ?? input.inspectedAt, kind: 'PROBE', codec: input.codec.value }] : [];
    const base = { cameraId: requirement.cameraId, sourceId: input?.sourceId, requestedRole: requirement.requestedRole,
      requestedRoute: requirement.requestedRoute, selectedRole: input?.role, evidence, input, generatedAt,
      recommendedAlternatives: alternatives };
    if (!input) return { ...base, processing: StreamProcessingMode.UNKNOWN_NOT_VERIFIED, allowed: false,
      requiresConsent: false, reasonCode: 'NO_SOURCE', reason: 'No available source; no stream is opened.' };
    if (!requirement.routeCapabilities?.implementationReady) return { ...base,
      processing: StreamProcessingMode.UNKNOWN_NOT_VERIFIED, allowed: false, requiresConsent: false,
      reasonCode: 'ROUTE_NOT_READY', reason: `${requirement.requestedRoute} is not implemented for live video in this phase.` };
    const compatibility = this.capabilities.resolve(input, requirement.routeCapabilities);
    if (compatibility === 'UNKNOWN') return { ...base, processing: StreamProcessingMode.UNKNOWN_NOT_VERIFIED,
      allowed: false, requiresConsent: false, reasonCode: 'CODEC_UNKNOWN',
      reason: 'Codec or target route capability is unknown; no stream is opened.' };
    if (compatibility === 'UNSUPPORTED') return { ...base,
      // Video transcoding is outside the product policy. Do not present it as
      // a selectable plan or ask for consent to enable it. The classifier can
      // still report VIDEO_TRANSCODING when runtime evidence proves it occurred.
      processing: StreamProcessingMode.UNKNOWN_NOT_VERIFIED, allowed: false, requiresConsent: false,
      reasonCode: 'WHY_INCOMPATIBLE', reason: 'WHY_INCOMPATIBLE: route does not accept the source codec; video is rejected because only audio may be transcoded.' };
    return { ...base, processing: StreamProcessingMode.UNKNOWN_NOT_VERIFIED, allowed: false,
      requiresConsent: false, reasonCode: 'EVIDENCE_INSUFFICIENT',
      reason: 'Codec compatibility is declared, but no output bitstream evidence or live route exists; passthrough remains unverified.' };
  }
}
