import type { StreamCapabilities } from '../types/media.ts';
export class CapabilityResolver {
  resolve(declared: readonly StreamCapabilities[]): StreamCapabilities[] {
    return declared.map(source => ({ ...source, provenance: 'HOST_DECLARATION' }));
  }
}
