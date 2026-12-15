import type { SensorLike } from '@camera.ui/sdk';
import { calibration } from '../hap/NativePtzService.ts';

export function measuredCalibration(sensor: SensorLike, form: Record<string, unknown>) {
  if (!sensor.connected || !sensor.capabilities.includes('absolutePosition') || form.nativeFeedback !== true)
    throw Error('Verifica la conexión y la posición física.');
  const data: Record<string, unknown> = { sensorId: sensor.id, feedback: true };
  for (const a of ['tilt','pan','zoom']) {
    const input = form['range' + a];
    if (!input || !sensor.capabilities.includes(a)) continue;
    if (typeof input !== 'string' || !/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/u.test(input.trim())) throw Error('Revisa los extremos');
    data[a] = input.split(',').map(Number);
    if (a === 'zoom') data.optical = form.nativeOptical === true;
  }
  return JSON.stringify(calibration(JSON.stringify(data)));
}
