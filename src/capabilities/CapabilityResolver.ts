import type { StreamCapabilities } from '../types/media.ts';
export type Support = 'SUPPORTED' | 'UNSUPPORTED' | 'UNKNOWN';
export interface CameraCapabilityModel {
  camera: Support; motion: Support; doorbell: Support; light: Support; brightness: Support;
  siren: Support; battery: Support; charging: Support; talkback: Support;
}
export interface DeclaredSensor { type: string; capabilities: readonly string[] }
export class CapabilityResolver {
  resolve(declared: readonly StreamCapabilities[]): StreamCapabilities[] {
    return declared.map(source => ({ ...source, provenance: 'HOST_DECLARATION' }));
  }
  camera(sensors: readonly DeclaredSensor[], sources: readonly StreamCapabilities[]): CameraCapabilityModel {
    const has = (type: string): Support => sensors.some(s => s.type === type) ? 'SUPPORTED' : 'UNKNOWN';
    const capability = (type: string, name: string): Support =>
      sensors.some(s => s.type === type && s.capabilities.includes(name)) ? 'SUPPORTED' : 'UNKNOWN';
    return { camera: 'SUPPORTED', motion: has('motion'), doorbell: has('doorbell'), light: has('light'),
      brightness: capability('light', 'brightness'), siren: has('siren'), battery: has('battery'),
      charging: capability('battery', 'charging'), talkback: sources.some(s => s.talkbackDeclared) ? 'SUPPORTED' : 'UNKNOWN' };
  }
}
