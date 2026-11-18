import { request as httpRequest } from 'node:http';
import { defaultNooieRegistryPath, readNooieRegistry, type NooieCameraEntry } from './NooieSpeaker.ts';

export interface NooieCameraRuntimeStatus {
  ok: boolean;
  uuid?: string;
  nativeId?: string;
  name?: string;
  model?: string;
  hubConnected?: boolean;
  peerConnected?: boolean;
  streaming?: boolean;
  attrs?: Record<string, unknown>;
}

export interface NooieMqttTransport {
  isConnected(): boolean;
  publish(topic: string, payload: string, retain: boolean): Promise<void>;
  subscribe(topic: string): void;
}

const BRIDGE_AVAILABILITY_TOPIC = 'nooie_bridge/account/availability';
const POLL_INTERVAL_MS = 10_000;

const IR_OPTIONS: Record<number, string> = {
  0: 'Apagado',
  1: 'Encendido',
  2: 'Automático',
};

const IR_BY_LABEL: Record<string, number> = {
  Apagado: 0,
  Encendido: 1,
  Automático: 2,
};

const PTZ_BUTTONS: ReadonlyArray<{ slug: string; name: string; icon: string; direction: number; durationMs: number }> = [
  { slug: 'ptz_left', name: 'PTZ Izquierda', icon: 'mdi:arrow-left-bold', direction: 1, durationMs: 750 },
  { slug: 'ptz_right', name: 'PTZ Derecha', icon: 'mdi:arrow-right-bold', direction: 2, durationMs: 750 },
  { slug: 'ptz_up', name: 'PTZ Arriba', icon: 'mdi:arrow-up-bold', direction: 3, durationMs: 650 },
  { slug: 'ptz_down', name: 'PTZ Abajo', icon: 'mdi:arrow-down-bold', direction: 4, durationMs: 650 },
  { slug: 'ptz_stop', name: 'PTZ Detener', icon: 'mdi:stop-circle-outline', direction: 0, durationMs: 0 },
];

function safeUid(uuid: string): string | undefined {
  if (!/^[A-Za-z0-9_-]{1,100}$/u.test(uuid)) return undefined;
  return `nooie_${uuid.toLowerCase()}`;
}

function fetchControlJson(controlPort: number, path: string, method: 'GET' | 'POST' = 'GET', body?: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
  const payload = body ? Buffer.from(JSON.stringify(body), 'utf8') : undefined;
  return new Promise(resolve => {
    const req = httpRequest({
      hostname: '127.0.0.1',
      port: controlPort,
      path,
      method,
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) } : undefined,
    }, res => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => {
        try {
          if ((res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300) {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
            return;
          }
        } catch {
          // Ignore malformed JSON
        }
        resolve(undefined);
      });
    });
    req.on('error', () => resolve(undefined));
    req.setTimeout(4_000, () => { req.destroy(); resolve(undefined); });
    if (payload) req.write(payload);
    req.end();
  });
}

function supportsPtz(entry: NooieCameraEntry, attrs: Record<string, unknown>): boolean {
  const model = entry.model.trim().toUpperCase();
  return model === 'IPC100D' || 'MotionTrackSw' in attrs || 'FrequentLocation' in attrs;
}

export function isNooieCameraOnline(entry: NooieCameraEntry, status?: NooieCameraRuntimeStatus): boolean {
  if (!status?.ok || !status.hubConnected) return false;
  const attrs = status.attrs ?? {};
  if (attrs.OnlineStatus === 0) return false;
  if (status.streaming) return true;
  if (attrs.CameraOnOff === 0) return true;
  return Boolean(entry.online && status.peerConnected);
}

/**
 * Publishes Home Assistant MQTT Discovery and live state updates for Nooie cameras,
 * exporting ONLY attributes verified as supported by each camera's live status.
 */
export class NooieMqttExporter {
  private pollTimer?: ReturnType<typeof setInterval>;
  private readonly entriesByUid = new Map<string, NooieCameraEntry>();
  private readonly lastAttrsByUid = new Map<string, Record<string, unknown>>();
  private readonly discoveredKeys = new Set<string>();
  private syncing?: Promise<void>;
  private closed = false;

  constructor(
    private readonly registryPath = defaultNooieRegistryPath(),
    private readonly fetchStatus: (controlPort: number) => Promise<NooieCameraRuntimeStatus | undefined> = async port =>
      await fetchControlJson(port, '/status', 'GET') as NooieCameraRuntimeStatus | undefined,
    private readonly sendControl: (controlPort: number, path: string, body: Record<string, unknown>) => Promise<Record<string, unknown> | undefined> =
      (port, path, body) => fetchControlJson(port, path, 'POST', body),
    private readonly pollIntervalMs = POLL_INTERVAL_MS,
  ) {}

  start(transport: NooieMqttTransport, discoveryPrefix: string): void {
    this.stopTimer();
    this.closed = false;
    this.discoveredKeys.clear();
    transport.subscribe('nooie_bridge/+/+/set');
    void this.sync(transport, discoveryPrefix);
    this.pollTimer = setInterval(() => {
      if (!this.closed && transport.isConnected()) {
        void this.sync(transport, discoveryPrefix);
      }
    }, this.pollIntervalMs);
    this.pollTimer.unref?.();
  }

  stopTimer(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
  }

  async close(transport?: NooieMqttTransport): Promise<void> {
    this.closed = true;
    this.stopTimer();
    await this.syncing?.catch(() => undefined);
    if (transport?.isConnected()) {
      await transport.publish(BRIDGE_AVAILABILITY_TOPIC, 'offline', true).catch(() => undefined);
    }
  }

  async sync(transport: NooieMqttTransport, discoveryPrefix: string): Promise<void> {
    if (this.closed || !transport.isConnected()) return;
    if (this.syncing) return await this.syncing;
    const run = this.performSync(transport, discoveryPrefix).finally(() => {
      if (this.syncing === run) this.syncing = undefined;
    });
    this.syncing = run;
    await run;
  }

  async handleCommand(topic: string, payload: string, transport: NooieMqttTransport, discoveryPrefix: string): Promise<boolean> {
    const match = /^nooie_bridge\/(nooie_[a-z0-9_-]+)\/([a-z0-9_]+)\/set$/u.exec(topic);
    if (!match) return false;
    const [, uid, action] = match;
    if (!uid || !action) return false;
    const entry = this.entriesByUid.get(uid);
    if (!entry) return true;

    const ptzButton = PTZ_BUTTONS.find(btn => btn.slug === action);
    if (ptzButton) {
      if (payload === 'PRESS') {
        await this.sendControl(entry.controlPort, '/ptz', {
          direction: ptzButton.direction,
          durationMs: ptzButton.durationMs,
        });
      }
      return true;
    }

    const switchAttrMap: Record<string, { attr: string; invert?: boolean }> = {
      sleep: { attr: 'CameraOnOff', invert: true },
      led: { attr: 'LedOnOff' },
      motion_track: { attr: 'MotionTrackSw' },
      motion_detect: { attr: 'MotionDetectSW' },
      sound_detect: { attr: 'SoundDetectSW' },
      image_flip: { attr: 'ImageFlipSw' },
    };
    const mappedSwitch = switchAttrMap[action];
    if (mappedSwitch && (payload === 'ON' || payload === 'OFF')) {
      const turnOn = payload === 'ON';
      const numeric = mappedSwitch.invert ? (turnOn ? 0 : 1) : (turnOn ? 1 : 0);
      await this.sendControl(entry.controlPort, '/atr/set', { values: { [mappedSwitch.attr]: numeric } });
      await this.sync(transport, discoveryPrefix);
      return true;
    }

    if (action === 'ir_mode' && Object.hasOwn(IR_BY_LABEL, payload)) {
      await this.sendControl(entry.controlPort, '/atr/set', { values: { IrLedMode: IR_BY_LABEL[payload] } });
      await this.sync(transport, discoveryPrefix);
      return true;
    }

    return true;
  }

  private async performSync(transport: NooieMqttTransport, discoveryPrefix: string): Promise<void> {
    const entries = await readNooieRegistry(this.registryPath);
    if (!entries.length || !transport.isConnected()) return;

    await transport.publish(BRIDGE_AVAILABILITY_TOPIC, 'online', true);

    for (const entry of entries) {
      if (this.closed || !transport.isConnected()) return;
      const uid = safeUid(entry.uuid);
      if (!uid) continue;
      this.entriesByUid.set(uid, entry);

      const status = await this.fetchStatus(entry.controlPort);
      if (status?.attrs && Object.keys(status.attrs).length > 0) {
        this.lastAttrsByUid.set(uid, status.attrs);
      }
      const attrs = status?.attrs && Object.keys(status.attrs).length > 0
        ? status.attrs
        : (this.lastAttrsByUid.get(uid) ?? {});

      const device: Record<string, unknown> = {
        identifiers: [uid],
        name: entry.name || entry.model || 'Nooie',
        manufacturer: 'Nooie',
        model: entry.model || 'Nooie',
        ...(entry.version ? { sw_version: entry.version } : {}),
      };

      // 1. Conexión binary_sensor (always published for every account camera)
      const onlineTopic = `nooie_bridge/${uid}/online`;
      await this.ensureDiscovery(transport, `${discoveryPrefix}/binary_sensor/${uid}_online/config`, {
        unique_id: `${uid}_online`,
        name: 'Conexión',
        device_class: 'connectivity',
        entity_category: 'diagnostic',
        state_topic: onlineTopic,
        payload_on: 'ON',
        payload_off: 'OFF',
        availability_topic: BRIDGE_AVAILABILITY_TOPIC,
        device,
      });
      const online = isNooieCameraOnline(entry, status);
      await transport.publish(onlineTopic, online ? 'ON' : 'OFF', true);

      const entityAvailabilityTopic = onlineTopic;
      const entityAvailabilityFields = {
        availability: [
          { topic: BRIDGE_AVAILABILITY_TOPIC, payload_available: 'online', payload_not_available: 'offline' },
          { topic: entityAvailabilityTopic, payload_available: 'ON', payload_not_available: 'OFF' },
        ],
        availability_mode: 'all',
      };

      // 2. RSSI Wi-Fi signal sensor
      const rssiVal = typeof attrs.RSSI === 'number' ? attrs.RSSI : entry.wifiLevel;
      if (typeof rssiVal === 'number') {
        const stateTopic = `nooie_bridge/${uid}/rssi/state`;
        await this.ensureDiscovery(transport, `${discoveryPrefix}/sensor/${uid}_rssi/config`, {
          unique_id: `${uid}_rssi`,
          name: 'Señal Wi-Fi',
          device_class: 'signal_strength',
          state_class: 'measurement',
          unit_of_measurement: 'dBm',
          entity_category: 'diagnostic',
          state_topic: stateTopic,
          ...entityAvailabilityFields,
          device,
        });
        await transport.publish(stateTopic, String(rssiVal), true);
      }

      // 3. Verified switch attributes (only when present in camera's real attribute map)
      const verifiedSwitches: Array<{ slug: string; attr: string; name: string; icon: string; invert?: boolean; category?: string }> = [
        { slug: 'sleep', attr: 'CameraOnOff', name: 'Modo reposo', icon: 'mdi:sleep', invert: true },
        { slug: 'led', attr: 'LedOnOff', name: 'LED de estado', icon: 'mdi:led-on', category: 'config' },
        { slug: 'motion_track', attr: 'MotionTrackSw', name: 'Seguimiento de movimiento', icon: 'mdi:radar', category: 'config' },
        { slug: 'motion_detect', attr: 'MotionDetectSW', name: 'Detección de movimiento', icon: 'mdi:motion-sensor', category: 'config' },
        { slug: 'sound_detect', attr: 'SoundDetectSW', name: 'Detección de sonido', icon: 'mdi:microphone-message', category: 'config' },
        { slug: 'image_flip', attr: 'ImageFlipSw', name: 'Voltear imagen', icon: 'mdi:flip-vertical', category: 'config' },
      ];

      for (const sw of verifiedSwitches) {
        if (!(sw.attr in attrs)) continue;
        const raw = Number(attrs[sw.attr]);
        if (!Number.isFinite(raw)) continue;
        const isOn = sw.invert ? raw === 0 : raw === 1;
        const stateTopic = `nooie_bridge/${uid}/${sw.slug}/state`;
        const commandTopic = `nooie_bridge/${uid}/${sw.slug}/set`;
        await this.ensureDiscovery(transport, `${discoveryPrefix}/switch/${uid}_${sw.slug}/config`, {
          unique_id: `${uid}_${sw.slug}`,
          name: sw.name,
          icon: sw.icon,
          ...(sw.category ? { entity_category: sw.category } : {}),
          state_topic: stateTopic,
          command_topic: commandTopic,
          payload_on: 'ON',
          payload_off: 'OFF',
          state_on: 'ON',
          state_off: 'OFF',
          ...entityAvailabilityFields,
          device,
        });
        await transport.publish(stateTopic, isOn ? 'ON' : 'OFF', true);
      }

      // 4. Night vision IR mode select
      if ('IrLedMode' in attrs) {
        const modeNum = Number(attrs.IrLedMode);
        const label = IR_OPTIONS[modeNum];
        if (label) {
          const stateTopic = `nooie_bridge/${uid}/ir_mode/state`;
          const commandTopic = `nooie_bridge/${uid}/ir_mode/set`;
          await this.ensureDiscovery(transport, `${discoveryPrefix}/select/${uid}_ir_mode/config`, {
            unique_id: `${uid}_ir_mode`,
            name: 'Visión nocturna IR',
            icon: 'mdi:weather-night',
            entity_category: 'config',
            options: Object.values(IR_OPTIONS),
            state_topic: stateTopic,
            command_topic: commandTopic,
            ...entityAvailabilityFields,
            device,
          });
          await transport.publish(stateTopic, label, true);
        }
      }

      // 5. Verified PTZ movement buttons (only on PTZ-capable models such as IPC100D)
      if (Object.keys(attrs).length > 0 && supportsPtz(entry, attrs)) {
        for (const btn of PTZ_BUTTONS) {
          await this.ensureDiscovery(transport, `${discoveryPrefix}/button/${uid}_${btn.slug}/config`, {
            unique_id: `${uid}_${btn.slug}`,
            name: btn.name,
            icon: btn.icon,
            command_topic: `nooie_bridge/${uid}/${btn.slug}/set`,
            payload_press: 'PRESS',
            retain: false,
            ...entityAvailabilityFields,
            device,
          });
        }
      }
    }
  }

  private async ensureDiscovery(transport: NooieMqttTransport, configTopic: string, payload: Record<string, unknown>): Promise<void> {
    const serialized = JSON.stringify(payload);
    const cacheKey = `${configTopic}=${serialized}`;
    if (this.discoveredKeys.has(cacheKey)) return;
    await transport.publish(configTopic, serialized, true);
    this.discoveredKeys.add(cacheKey);
  }
}
