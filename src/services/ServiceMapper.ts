export interface SensorCapability { id: string; type: string; cameraIds: readonly string[] }
export class ServiceMapper {
  /** Planning only: does not fabricate or publish HAP services. */
  plan(cameraId: string, sensors: readonly SensorCapability[]): SensorCapability[] {
    return sensors.filter(sensor => sensor.cameraIds.includes(cameraId)).map(sensor => ({ ...sensor }));
  }
}
