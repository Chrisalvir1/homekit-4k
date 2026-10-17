import { sensorMeta } from '@camera.ui/sdk';
import type { SensorLike, SensorMeta, SensorPropertySpec } from '@camera.ui/sdk';

export type HomeAssistantMqttDomain = 'binary_sensor' | 'sensor' | 'light' | 'siren' | 'switch';

export interface CameraUiMqttEntity {
  readonly id: string;
  readonly domain: HomeAssistantMqttDomain;
  readonly sensor: SensorLike;
  readonly property?: string;
  readonly properties: readonly string[];
  readonly name: string;
  readonly unit?: string;
  readonly deviceClass?: string;
  readonly icon?: string;
  readonly diagnostic?: boolean;
  readonly stateClass?: 'measurement';
  readonly writable: boolean;
}

function supportsProperty(sensor: SensorLike, meta: SensorMeta, property: string): boolean {
  const capability = meta.propertyCapabilities?.[property];
  return !capability || sensor.hasCapability(capability);
}

function propertyName(sensor: SensorLike, property: string, count: number): string {
  if (count === 1) return sensor.displayName || sensor.name;
  const suffix = property.replace(/([a-z])([A-Z])/gu, '$1 $2');
  return `${sensor.displayName || sensor.name} ${suffix[0]?.toUpperCase() ?? ''}${suffix.slice(1)}`;
}

function genericPropertyDomain(spec: SensorPropertySpec): HomeAssistantMqttDomain | undefined {
  if (spec.type === 'boolean') return 'binary_sensor';
  if (spec.type === 'number' || spec.type === 'enum' || (spec.type === 'string' && spec.values)) return 'sensor';
  return undefined;
}

/** Maps SDK-declared sensor properties only. Raw detections and object payloads are never exported. */
export function mapCameraUiSensor(sensor: SensorLike): CameraUiMqttEntity[] {
  if (sensor.type === 'ptz') return [];
  const meta = sensorMeta(sensor.type);
  if (!meta) return [];
  const semantics = meta.semantics;

  if (sensor.type === 'light' || sensor.type === 'siren' || sensor.type === 'switch') {
    const properties = Object.entries(meta.properties)
      .filter(([property, spec]) => !spec.internal && supportsProperty(sensor, meta, property))
      .map(([property]) => property);
    return [{ id: sensor.id, domain: sensor.type, sensor, properties, name: sensor.displayName || sensor.name, writable: true }];
  }

  const supported = Object.entries(meta.properties).filter(([property, spec]) =>
    !spec.internal && spec.type !== 'object' && supportsProperty(sensor, meta, property) && genericPropertyDomain(spec));
  return supported.map(([property, spec]) => {
    const domain = genericPropertyDomain(spec)!;
    const stateProperty = semantics?.stateProperty === property;
    return { id: `${sensor.id}:${property}`, domain, sensor, property, properties: [property],
      name: propertyName(sensor, property, supported.length),
      ...(stateProperty && semantics?.unit ? { unit: semantics.unit } : spec.unit ? { unit: spec.unit } : {}),
      ...(domain === 'binary_sensor' && stateProperty && semantics?.deviceClass ? { deviceClass: semantics.deviceClass } : {}),
      ...(stateProperty && semantics?.icon ? { icon: semantics.icon } : {}),
      ...(stateProperty && semantics?.diagnostic ? { diagnostic: true } : {}),
      ...(domain === 'sensor' && spec.type === 'number' ? { stateClass: 'measurement' as const } : {}),
      writable: false };
  });
}

export function readMqttEntityState(entity: CameraUiMqttEntity): string | undefined {
  const { sensor, domain } = entity;
  if (domain === 'light') {
    const on = sensor.getValue('on');
    if (typeof on !== 'boolean') return undefined;
    const state: { state: 'ON' | 'OFF'; brightness?: number } = { state: on ? 'ON' : 'OFF' };
    const brightness = sensor.getValue('brightness');
    if (sensor.hasCapability('brightness') && typeof brightness === 'number' && Number.isFinite(brightness)) {
      state.brightness = Math.round(Math.min(100, Math.max(0, brightness)) * 255 / 100);
    }
    return JSON.stringify(state);
  }
  if (domain === 'siren') {
    const active = sensor.getValue('active');
    if (typeof active !== 'boolean') return undefined;
    const state: { state: 'ON' | 'OFF'; volume_level?: number } = { state: active ? 'ON' : 'OFF' };
    const volume = sensor.getValue('volume');
    if (sensor.hasCapability('volume') && typeof volume === 'number' && Number.isFinite(volume)) {
      state.volume_level = Math.min(100, Math.max(0, volume)) / 100;
    }
    return JSON.stringify(state);
  }
  if (domain === 'switch') {
    const on = sensor.getValue('on');
    return typeof on === 'boolean' ? (on ? 'ON' : 'OFF') : undefined;
  }

  const property = entity.property;
  if (!property) return undefined;
  const value = sensor.getValue(property);
  if (typeof value === 'boolean') return value ? 'ON' : 'OFF';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && /^[A-Za-z0-9 _.-]{1,64}$/u.test(value)) return value;
  return undefined;
}

export function parseMqttEntityCommand(entity: CameraUiMqttEntity, payload: string): Array<{ property: string; value: boolean | number }> {
  if (!entity.writable) return [];
  let decoded: unknown;
  if (entity.domain === 'light' || entity.domain === 'siren') {
    try { decoded = JSON.parse(payload) as unknown; } catch { return []; }
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return [];
    const command = decoded as Record<string, unknown>;
    const result: Array<{ property: string; value: boolean | number }> = [];
    if (typeof command.state === 'string' && ['ON', 'OFF'].includes(command.state)) {
      result.push({ property: entity.domain === 'light' ? 'on' : 'active', value: command.state === 'ON' });
    }
    if (entity.domain === 'light' && entity.properties.includes('brightness') && typeof command.brightness === 'number' && Number.isFinite(command.brightness)) {
      result.push({ property: 'brightness', value: Math.round(Math.min(255, Math.max(0, command.brightness)) * 100 / 255) });
    }
    if (entity.domain === 'siren' && entity.properties.includes('volume') && typeof command.volume_level === 'number' && Number.isFinite(command.volume_level)) {
      result.push({ property: 'volume', value: Math.round(Math.min(1, Math.max(0, command.volume_level)) * 100) });
    }
    return result;
  }
  if (entity.domain === 'switch') {
    if (payload === 'ON') return [{ property: 'on', value: true }];
    if (payload === 'OFF') return [{ property: 'on', value: false }];
  }
  return [];
}
