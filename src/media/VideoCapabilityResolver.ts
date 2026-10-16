import type { VideoRouteCapabilities, VideoSourceInspection } from '../types/media.ts';
export type VideoCompatibility = 'SUPPORTED' | 'UNSUPPORTED' | 'UNKNOWN';
export class VideoCapabilityResolver {
  resolve(source: VideoSourceInspection, target?: VideoRouteCapabilities): VideoCompatibility {
    if (!target || !target.implementationReady || !target.supportedCodecs) return 'UNKNOWN';
    const codec = source.codec?.value;
    if (!codec || codec === 'UNKNOWN') return 'UNKNOWN';
    return target.supportedCodecs.includes(codec) ? 'SUPPORTED' : 'UNSUPPORTED';
  }
}
