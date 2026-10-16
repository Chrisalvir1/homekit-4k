export interface SensorCapability { id: string; type: string; cameraIds: readonly string[] }
export class ServiceMapper {
  neutral(capabilities: CameraCapabilityModel): Record<keyof CameraCapabilityModel, boolean | null> {
    return Object.fromEntries(Object.entries(capabilities).map(([key, value]) =>
      [key, value === 'UNKNOWN' ? null : value === 'SUPPORTED'])) as Record<keyof CameraCapabilityModel, boolean | null>;
  }
  /** Planning only: does not fabricate or publish HAP services. */
  plan(cameraId: string, sensors: readonly SensorCapability[]): SensorCapability[] {
    return sensors.filter(sensor => sensor.cameraIds.includes(cameraId)).map(sensor => ({ ...sensor }));
  }
}
import type { CameraCapabilityModel } from '../capabilities/CapabilityResolver.ts';
