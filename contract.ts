import { PluginRole, SensorType } from '@camera.ui/sdk';
import type { PluginContract } from '@camera.ui/sdk';
export const contract: PluginContract = {
  name: 'HOMEKIT 4K', role: PluginRole.Hub, provides: [],
  consumes: [SensorType.Motion, SensorType.Doorbell, SensorType.Battery, SensorType.Light, SensorType.Siren, SensorType.PTZ],
  interfaces: [],
};
export default contract;
