import { join } from 'node:path';
import { AtomicJsonStore, record } from '../persistence/AtomicJsonStore.ts';

export interface MqttSettings {
  host: string;
  port: number;
  tls: boolean;
  username?: string;
  password?: string;
  baseTopic: string;
  discoveryPrefix: string;
  discoveryIds: string[];
  speakerAlertsOnly?: boolean;
}

const initial = (): MqttSettings => ({ host: '', port: 1883, tls: false, baseTopic: 'homekit4k', discoveryPrefix: 'homeassistant', discoveryIds: [] });

function topicPrefix(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  const result = value.trim().replace(/^\/+|\/+$/gu, '');
  if (!result || result.length > 160 || !/^[A-Za-z0-9_/-]+$/u.test(result) || result.includes('//')) {
    throw new Error('MQTT topic prefix contains unsupported characters');
  }
  return result;
}

function decode(value: unknown): MqttSettings {
  if (!record(value)) throw new Error('Invalid MQTT settings');
  const host = typeof value.host === 'string' ? value.host.trim() : '';
  const port = value.port;
  if (host.length > 253 || /[\s/@?#]/u.test(host) || (host && host.startsWith('['))) throw new Error('MQTT host must be a hostname or IP address without a URL scheme');
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('MQTT port must be between 1 and 65535');
  if (typeof value.tls !== 'boolean') throw new Error('MQTT TLS selection must be boolean');
  if (value.discoveryIds !== undefined && (!Array.isArray(value.discoveryIds) ||
    !value.discoveryIds.every(id => typeof id === 'string' && /^[a-z0-9_-]{1,64}$/u.test(id)))) {
    throw new Error('Invalid persisted Home Assistant discovery identifiers');
  }
  const discoveryIds = Array.isArray(value.discoveryIds) ? [...new Set(value.discoveryIds)] : [];
  const username = typeof value.username === 'string' && value.username ? value.username : undefined;
  const password = typeof value.password === 'string' && value.password ? value.password : undefined;
  if ((username && username.length > 256) || (password && password.length > 1024)) throw new Error('MQTT credential is too long');
  return { host, port, tls: value.tls, ...(username ? { username } : {}), ...(password ? { password } : {}),
    ...(typeof value.speakerAlertsOnly === 'boolean' ? { speakerAlertsOnly: value.speakerAlertsOnly } : {}),
    baseTopic: topicPrefix(value.baseTopic, 'homekit4k'), discoveryPrefix: topicPrefix(value.discoveryPrefix, 'homeassistant'), discoveryIds };
}

/** The MQTT password is stored separately from admin settings with the AtomicJsonStore owner-only 0600 file mode. */
export class MqttSettingsStore {
  private readonly store: AtomicJsonStore<MqttSettings>;
  constructor(storagePath: string) {
    this.store = new AtomicJsonStore(join(storagePath, 'mqtt', 'settings.json'), initial, decode);
  }
  async get(): Promise<MqttSettings> { return this.store.read(); }
  async update(value: Partial<MqttSettings>, clearPassword = false): Promise<MqttSettings> {
    const current = await this.store.read();
    const merged: Record<string, unknown> = { ...current, ...value };
    if (clearPassword) delete merged.password;
    else if ((value.password === undefined || value.password === '') && current.password) merged.password = current.password;
    return this.store.update(() => decode(merged));
  }
  async publicView(): Promise<Omit<MqttSettings, 'password' | 'discoveryIds'>> {
    const { password: _password, discoveryIds: _discoveryIds, ...safe } = await this.get();
    return safe;
  }
}
