import type { VideoRouteCapabilities, VideoSourceInspection, VideoSourceRole } from '../types/media.ts';
import { VideoCapabilityResolver } from './VideoCapabilityResolver.ts';
export interface SourceSelection {
  requestedRole: VideoSourceRole;
  selected: VideoSourceInspection | null;
  reason: string;
  alternatives: string[];
}
const preference: Record<VideoSourceRole, readonly VideoSourceRole[]> = {
  DEFAULT: ['DEFAULT', 'HIGH', 'MEDIUM', 'LOW'],
  HIGH: ['HIGH', 'DEFAULT', 'MEDIUM', 'LOW'],
  MEDIUM: ['MEDIUM', 'HIGH', 'DEFAULT', 'LOW'],
  LOW: ['LOW', 'MEDIUM', 'DEFAULT', 'HIGH'],
};
export class SourceSelector {
  constructor(private readonly capabilities = new VideoCapabilityResolver()) {}
  select(sources: readonly VideoSourceInspection[], requestedRole: VideoSourceRole,
    route?: VideoRouteCapabilities): SourceSelection {
    const priority = (source: VideoSourceInspection) => Math.min(...(source.roles ?? [source.role])
      .map(role => preference[requestedRole].indexOf(role)).filter(index => index >= 0), Number.MAX_SAFE_INTEGER);
    const supportsRole = (source: VideoSourceInspection, role: VideoSourceRole) => source.role === role || source.roles?.includes(role) === true;
    const ordered = [...sources].sort((a, b) => priority(a) - priority(b));
    const compatible = route ? ordered.find(source => this.capabilities.resolve(source, route) === 'SUPPORTED') : undefined;
    const selected = compatible ?? ordered.find(source => supportsRole(source, requestedRole)) ?? ordered[0] ?? null;
    if (!selected) return { requestedRole, selected: null, reason: 'No source is assigned to the camera.', alternatives: [] };
    const alternatives = ordered.filter(source => source.sourceId !== selected.sourceId).map(source => `${source.role}:${source.sourceId}`);
    if (!supportsRole(selected, requestedRole) && compatible) {
      return { requestedRole, selected, reason: `Selected ${selected.role} because its codec is declared compatible with ${route!.route}; fallback is explicit.`, alternatives };
    }
    if (!supportsRole(selected, requestedRole)) {
      return { requestedRole, selected, reason: `Requested ${requestedRole} is unavailable; selected ${selected.role} as an explicit fallback.`, alternatives };
    }
    return { requestedRole, selected, reason: 'Selected the requested source role; route and processing still require separate verification.', alternatives };
  }
}
