import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { connect, type IClientOptions, type MqttClient } from 'mqtt';
import type { SensorLike } from '@camera.ui/sdk';
import type { CameraAccessoryManager } from '../accessories/CameraAccessoryManager.ts';
import type { Diagnostics } from '../diagnostics/Diagnostics.ts';
import type { CameraUiAdapter } from '../camera-ui/CameraUiAdapter.ts';
import { mapCameraUiSensor, parseMqttEntityCommand, readMqttEntityState, type CameraUiMqttEntity } from './MqttEntityMapper.ts';
import { maxSpeakerMediaBytes } from '../vimtag/SpeakerAlertAudioStore.ts';
import { NooieMqttExporter, type NooieMqttTransport } from '../nooie/NooieMqttExporter.ts';
import { MqttSettingsStore, type MqttSettings } from './MqttSettingsStore.ts';

export interface MqttBridgeStatus {
  configured: boolean;
  connected: boolean;
  discoveryPrefix: string;
  baseTopic: string;
  entities: number;
  ptzSwitches: number;
  error?: string;
}

function topicId(raw: string): string {
  const readable = raw.toLowerCase().replace(/[^a-z0-9_-]+/gu, '_').replace(/^_+|_+$/gu, '').slice(0, 40) || 'entity';
  const suffix = createHash('sha256').update(raw).digest('hex').slice(0, 8);
  return `${readable}_${suffix}`;
}

function stableEntityId(entity: CameraUiMqttEntity): string {
  return createHash('sha256').update(entity.id).digest('hex').slice(0, 16);
}

function safeName(value: string): string { return value.replace(/[\u0000-\u001f\u007f]/gu, '').slice(0, 80) || 'Camera'; }

function entityDiscoveryKey(entity: CameraUiMqttEntity): string { return `entity--${entity.domain}--${stableEntityId(entity)}`; }

function patrolDiscoveryId(cameraId: string): string { return `ptz-patrol--${topicId(cameraId)}`; }

/** Exports Camera.UI sensor entities and one PTZ patrol switch per camera through an external MQTT broker. */
export class MqttPtzBridge {
  readonly settings: MqttSettingsStore;
  private client?: MqttClient;
  private connected = false;
  private lastError?: string;
  private activeSettings?: MqttSettings;
  private listener?: () => void;
  private speakerListener?: () => void;
  private vimtagLightListener?: () => void;
  private vimtagLightStateListener?: () => void;
  private vimtagPrivacyListener?: () => void;
  private vimtagPrivacyStateListener?: () => void;
  private vimtagSirenListener?: () => void;
  private vimtagSirenStateListener?: () => void;
  private speakerButtons = new Map<string, string>();
  private vimtagLights = new Map<string, { cameraId: string; enabled: boolean }>();
  private vimtagPrivacy = new Map<string, { cameraId: string; enabled: boolean }>();
  private vimtagSirens = new Map<string, { cameraId: string; enabled: boolean }>();
  private mediaPlayers = new Map<string, string>();
  private readonly mediaStates = new Map<string, 'buffering' | 'playing'>();
  private generation = 0;
  private ptzSwitches = 0;
  private discoveryReconciliation?: { client: MqttClient; promise: Promise<void> };
  private readonly sensorSubscriptions = new Map<string, { sensor: SensorLike; subscriptions: Array<{ dispose(): void }> }>();
  private currentEntities = new Map<string, CameraUiMqttEntity>();
  private readonly nooieExporter: NooieMqttExporter;

  constructor(private readonly host: CameraUiAdapter, private readonly accessories: CameraAccessoryManager,
    private readonly diagnostics: Diagnostics, storagePath: string, private readonly connectClient: typeof connect = connect,
    nooieExporter?: NooieMqttExporter) {
    this.settings = new MqttSettingsStore(storagePath);
    this.nooieExporter = nooieExporter ?? new NooieMqttExporter(
      connectClient === connect ? undefined : join(storagePath, 'nooie-cameras.json'),
    );
    this.speakerListener = accessories.onSpeakerAlertsChanged?.(() => {
      const pending = this.discoveryReconciliation?.promise ?? Promise.resolve();
      void pending.catch(() => undefined).then(() => this.refresh());
    });
    this.vimtagLightListener = accessories.onVimtagLightsChanged?.(() => {
      const pending = this.discoveryReconciliation?.promise ?? Promise.resolve();
      void pending.catch(() => undefined).then(() => this.refresh());
    });
    this.vimtagLightStateListener = accessories.onVimtagLightStateChanged?.((cameraId, enabled) => {
      void this.publishVimtagLightState(cameraId, enabled).catch(() => this.markFailure('MQTT Vimtag light state publish failed'));
    });
    this.vimtagPrivacyListener = accessories.onVimtagPrivacyChanged?.(() => {
      void this.refresh();
    });
    this.vimtagPrivacyStateListener = accessories.onVimtagPrivacyStateChanged?.((cameraId, enabled) => {
      void this.publishVimtagPrivacyState(cameraId, enabled).catch(() => this.markFailure('MQTT Vimtag privacy state publish failed'));
    });
    this.vimtagSirenListener = accessories.onVimtagSirenChanged?.(() => {
      void this.refresh();
    });
    this.vimtagSirenStateListener = accessories.onVimtagSirenStateChanged?.((cameraId, enabled) => {
      void this.publishVimtagSirenState(cameraId, enabled).catch(() => this.markFailure('MQTT Vimtag siren state publish failed'));
    });
    this.listener = accessories.onPtzPatrolStateChanged(cameraId => {
      void this.publishCameraState(cameraId).catch(() => this.markFailure('MQTT PTZ state publish failed'));
    });
  }

  async start(): Promise<void> { this.syncSensorSubscriptions(); await this.configure(await this.settings.get(), false); }

  async refresh(): Promise<void> {
    this.syncSensorSubscriptions();
    if (!this.client || !this.connected) return;
    try { await this.reconcileDiscovery(await this.settings.get(), this.client); }
    catch { this.markFailure('MQTT Home Assistant discovery update failed'); }
  }

  async configure(input: Partial<MqttSettings>, persist = true): Promise<void> {
    const settings = persist ? await this.settings.update(input) : await this.settings.get();
    const generation = ++this.generation;
    await this.stopClient();
    this.lastError = undefined;
    if (!settings.host) return;
    const options: IClientOptions = { host: settings.host, port: settings.port, protocol: settings.tls ? 'mqtts' : 'mqtt',
      username: settings.username, password: settings.password, clean: true, protocolVersion: 5, connectTimeout: 5000,
      reconnectPeriod: 2000, clientId: `homekit4k-${randomUUID().slice(0, 12)}`, keepalive: 30,
      properties: { receiveMaximum: 8 }, will: { topic: `${settings.baseTopic}/status`, payload: 'offline', qos: 0, retain: true } };
    try {
      const client = this.connectClient(options);
      this.client = client;
      client.on('connect', () => {
        if (generation !== this.generation) return;
        this.connected = true;
        this.activeSettings = settings;
        this.lastError = undefined;
        void this.publish(client, `${settings.baseTopic}/status`, 'online', true)
          .catch(() => this.markFailure('MQTT availability update failed'));
        void this.reconcileDiscovery(settings, client).catch(() => this.markFailure('MQTT Home Assistant discovery update failed'));
        client.subscribe([`${settings.baseTopic}/media/+/play`, `${settings.baseTopic}/media/+/stop`], { qos: 0, rap: true }, error => {
          if (error) this.markFailure('MQTT media player subscription failed');
        });
        client.subscribe(`${settings.baseTopic}/entities/+/set`, { qos: 0, rap: true }, error => {
          if (error) this.markFailure('MQTT entity command subscription failed');
        });
        this.nooieExporter.start(this.nooieTransport(client), settings.discoveryPrefix);
      });
      client.on('reconnect', () => { if (generation === this.generation) this.connected = false; });
      client.on('close', () => { if (generation === this.generation) this.connected = false; });
      client.on('error', () => { if (generation === this.generation) this.markFailure('MQTT broker connection failed'); });
      client.on('message', (topic, payload, packet) => {
        if (generation !== this.generation || packet.retain) return;
        const command = topic.startsWith(`${settings.baseTopic}/media/`)
          ? this.onMediaCommand(client, settings.baseTopic, topic, payload)
          : topic.startsWith('nooie_bridge/')
            ? this.nooieExporter.handleCommand(topic, payload.toString('utf8'), this.nooieTransport(client), settings.discoveryPrefix).then(() => undefined)
            : this.onMessage(topic, payload.toString('utf8'), settings);
        void command.catch(() => this.markCommandFailure());
      });
    } catch {
      this.markFailure('MQTT broker connection failed');
    }
  }

  async snapshot(): Promise<MqttBridgeStatus> {
    const settings = await this.settings.publicView();
    this.ptzSwitches = 0;
    this.currentEntities = this.collectEntities();
    const exportedEntities = settings.speakerAlertsOnly
      ? [...this.currentEntities.values()].filter(entity => entity.domain === 'light' || entity.domain === 'siren').length
      : this.currentEntities.size;
    return { configured: Boolean(settings.host), connected: this.connected, discoveryPrefix: settings.discoveryPrefix,
      baseTopic: settings.baseTopic, entities: exportedEntities + this.vimtagLights.size + this.vimtagPrivacy.size + this.vimtagSirens.size + this.speakerButtons.size, ptzSwitches: this.ptzSwitches,
      ...(this.lastError ? { error: this.lastError } : {}) };
  }

  async close(): Promise<void> {
    this.listener?.(); this.listener = undefined; this.generation++;
    this.speakerListener?.(); this.speakerListener = undefined; this.speakerButtons.clear();
    this.vimtagLightListener?.(); this.vimtagLightListener = undefined;
    this.vimtagLightStateListener?.(); this.vimtagLightStateListener = undefined;
    this.vimtagLights.clear();
    this.vimtagPrivacyListener?.(); this.vimtagPrivacyListener = undefined;
    this.vimtagPrivacyStateListener?.(); this.vimtagPrivacyStateListener = undefined;
    this.vimtagPrivacy.clear();
    this.vimtagSirenListener?.(); this.vimtagSirenListener = undefined;
    this.vimtagSirenStateListener?.(); this.vimtagSirenStateListener = undefined;
    this.vimtagSirens.clear();
    for (const value of this.sensorSubscriptions.values()) for (const subscription of value.subscriptions) subscription.dispose();
    this.sensorSubscriptions.clear(); this.currentEntities.clear();
    const pendingDiscovery = this.discoveryReconciliation?.promise;
    await this.stopClient();
    // Prevent a background retained-discovery pass from writing settings after
    // the plugin has completed cleanup and its storage directory is removed.
    await pendingDiscovery?.catch(() => undefined);
  }

  async clearPasswordAndConfigure(input: Omit<Partial<MqttSettings>, 'password'>): Promise<void> {
    const settings = await this.settings.update(input, true);
    await this.configure(settings, false);
  }

  private collectEntities(): Map<string, CameraUiMqttEntity> {
    const entities = new Map<string, CameraUiMqttEntity>();
    for (const sensor of this.host.allSensors()) {
      for (const entity of mapCameraUiSensor(sensor)) entities.set(stableEntityId(entity), entity);
    }
    return entities;
  }

  private syncSensorSubscriptions(): void {
    const sensors = new Map(this.host.allSensors().map(sensor => [sensor.id, sensor]));
    for (const [id, current] of this.sensorSubscriptions) {
      if (sensors.get(id) === current.sensor) continue;
      for (const subscription of current.subscriptions) subscription.dispose();
      this.sensorSubscriptions.delete(id);
    }
    for (const [id, sensor] of sensors) {
      if (this.sensorSubscriptions.has(id)) continue;
      const subscriptions: Array<{ dispose(): void }> = [];
      subscriptions.push(sensor.onPropertyChanged.subscribe(change => {
        if (sensor.type === 'ptz' && change.property === 'presets') void this.refresh();
        const entities = [...this.currentEntities.values()].filter(entity => entity.sensor.id === id &&
          (!entity.property || entity.property === change.property || entity.properties.includes(change.property)));
        for (const entity of entities) void this.publishEntityState(entity).catch(() => this.markFailure('MQTT entity state publish failed'));
      }));
      subscriptions.push(sensor.onCapabilitiesChanged.subscribe(() => { void this.refresh(); }));
      subscriptions.push(sensor.onConnectedChanged.subscribe(() => { void this.refresh(); }));
      subscriptions.push(sensor.onAssignmentChanged.subscribe(() => { void this.refresh(); }));
      this.sensorSubscriptions.set(id, { sensor, subscriptions });
    }
    this.currentEntities = this.collectEntities();
  }

  private reconcileDiscovery(settings: MqttSettings, client: MqttClient): Promise<void> {
    // The connect callback and an Admin refresh can arrive together. Coalesce that
    // initial discovery pass so the broker sees one retained config per entity.
    if (this.discoveryReconciliation?.client === client) return this.discoveryReconciliation.promise;
    const promise = this.performDiscoveryReconciliation(settings, client).finally(() => {
      if (this.discoveryReconciliation?.promise === promise) this.discoveryReconciliation = undefined;
    });
    this.discoveryReconciliation = { client, promise };
    return promise;
  }

  private async performDiscoveryReconciliation(settings: MqttSettings, client: MqttClient): Promise<void> {
    this.syncSensorSubscriptions();
    const liveCameras: Awaited<ReturnType<CameraAccessoryManager['snapshot']>> = [];
    const entities = [...this.currentEntities.entries()].filter(([, entity]) => !settings.speakerAlertsOnly || entity.domain === 'light' || entity.domain === 'siren');
    const buttons = new Map((this.accessories.speakerAlertCameras?.() ?? []).map(cameraId =>
      [createHash('sha256').update(`vimtag-speaker-alert:${cameraId}`).digest('hex').slice(0, 16), cameraId]));
    const vimtagLights = new Map((this.accessories.vimtagLightCameras?.() ?? []).map(item =>
      [createHash('sha256').update(`vimtag-white-light:${item.cameraId}`).digest('hex').slice(0, 16), { ...item }]));
    const vimtagPrivacy = new Map((this.accessories.vimtagPrivacyCameras?.() ?? []).map(item =>
      [createHash('sha256').update(`vimtag-privacy:${item.cameraId}`).digest('hex').slice(0, 16), { ...item }]));
    const vimtagSirens = new Map((this.accessories.vimtagSirenCameras?.() ?? []).map(item =>
      [createHash('sha256').update(`vimtag-siren:${item.cameraId}`).digest('hex').slice(0, 16), { ...item }]));
    const previousSpeakerButtons = this.speakerButtons;
    this.speakerButtons = buttons;
    this.vimtagLights = vimtagLights;
    this.vimtagPrivacy = vimtagPrivacy;
    this.vimtagSirens = vimtagSirens;
    const currentIds = new Set([...liveCameras.map(item => patrolDiscoveryId(item.cameraId)),
      ...entities.map(([, entity]) => entityDiscoveryKey(entity)), ...[...buttons.keys()].map(id => `entity--button--${id}`),
      ...[...vimtagLights.keys()].map(id => `entity--light--${id}`),
      ...[...vimtagPrivacy.keys()].map(id => `entity--switch--${id}`),
      ...[...vimtagSirens.keys()].map(id => `entity--siren--${id}`)]);
    for (const previousId of settings.discoveryIds) {
      if (currentIds.has(previousId)) continue;
      if (previousId.startsWith('entity--')) {
        const [, domain, id] = previousId.split('--');
        if (domain && id) await this.publish(client, `${settings.discoveryPrefix}/${domain}/${id}/config`, '', true);
        const idPart = id ?? '';
        await this.publish(client, `${settings.baseTopic}/entities/${idPart}/state`, '', true);
        await this.publish(client, `${settings.baseTopic}/entities/${idPart}/availability`, '', true);
        await this.publish(client, `${settings.baseTopic}/entities/${idPart}/set`, '', true);
      } else if (previousId.startsWith('ptz-patrol--')) {
        const id = previousId.slice('ptz-patrol--'.length);
        await this.publish(client, `${settings.discoveryPrefix}/switch/${id}/patrol/config`, '', true);
        await this.publish(client, `${settings.baseTopic}/${id}/patrol/state`, '', true);
        await this.publish(client, `${settings.baseTopic}/${id}/patrol/set`, '', true);
      } else {
        // Remove the previous Camera.UI-native-preset switch and its retained state.
        await this.publish(client, `${settings.discoveryPrefix}/switch/${previousId}/ptz_enabled/config`, '', true);
        await this.publish(client, `${settings.baseTopic}/${previousId}/ptz_enabled/state`, '', true);
        await this.publish(client, `${settings.baseTopic}/${previousId}/ptz_enabled/set`, '', true);
      }
    }
    for (const camera of liveCameras) {
      if (!camera.ptz) continue;
      const id = topicId(camera.cameraId);
      const stateTopic = `${settings.baseTopic}/${id}/patrol/state`;
      const setTopic = `${settings.baseTopic}/${id}/patrol/set`;
      const discoveryTopic = `${settings.discoveryPrefix}/switch/${id}/patrol/config`;
      const payload = { name: `PTZ Patrol — ${safeName(camera.name)}`, unique_id: `homekit4k_${id}_patrol`,
        object_id: `homekit4k_${id}_patrol`, command_topic: setTopic, state_topic: stateTopic,
        availability_topic: `${settings.baseTopic}/status`, payload_on: 'ON', payload_off: 'OFF', state_on: 'ON', state_off: 'OFF',
        payload_available: 'online', payload_not_available: 'offline', retain: true,
        device: { identifiers: [`homekit4k_${id}`], name: safeName(camera.name), manufacturer: 'Chrisalvir', model: 'HomeKit 4K Camera' } };
      await this.publish(client, discoveryTopic, JSON.stringify(payload), true);
      await this.publish(client, stateTopic, camera.ptz!.patrolEnabled ? 'ON' : 'OFF', true);
    }
    for (const [stableId, entity] of entities) {
      const id = stableId;
      const stateTopic = `${settings.baseTopic}/entities/${id}/state`;
      const payload = this.discoveryPayload(settings, entity, id, stateTopic);
      await this.publish(client, `${settings.discoveryPrefix}/${entity.domain}/${id}/config`, JSON.stringify(payload), true);
      await this.publishEntityState(entity, settings, client);
    }
    for (const [id, cameraId] of buttons) {
      const camera = this.host.cameraDevice(cameraId);
      const payload = {
        name: 'Reproducir aviso de movimiento',
        unique_id: `homekit4k_${id}`,
        default_entity_id: `button.homekit4k_${topicId(cameraId).replace(/-/gu, '_')}_aviso_movimiento`,
        icon: 'mdi:bullhorn',
        command_topic: `${settings.baseTopic}/entities/${id}/set`,
        payload_press: 'PRESS',
        retain: false,
        availability_topic: `${settings.baseTopic}/status`,
        device: { identifiers: [`homekit4k_camera_${topicId(cameraId)}`],
          name: safeName(camera?.name ?? cameraId), manufacturer: 'Chrisalvir', model: 'Camera.UI camera entity' },
      };
      await this.publish(client, `${settings.discoveryPrefix}/button/${id}/config`, JSON.stringify(payload), true);
    }
    for (const [id, item] of vimtagLights) {
      const camera = this.host.cameraDevice(item.cameraId);
      const stateTopic = `${settings.baseTopic}/entities/${id}/state`;
      const commandTopic = `${settings.baseTopic}/entities/${id}/set`;
      const availabilityTopic = `${settings.baseTopic}/entities/${id}/availability`;
      const cameraLabel = safeName(camera?.name ?? item.cameraId);
      const payload = {
        name: safeName(`Luz blanca ${cameraLabel}`),
        unique_id: `homekit4k_${id}`,
        object_id: `homekit4k_${id}`,
        icon: 'mdi:flashlight',
        schema: 'json',
        command_topic: commandTopic,
        state_topic: stateTopic,
        availability_topic: availabilityTopic,
        payload_available: 'online',
        payload_not_available: 'offline',
        brightness: false,
        supported_color_modes: ['onoff'],
        device: { identifiers: [`homekit4k_camera_${topicId(item.cameraId)}`],
          name: safeName(camera?.name ?? item.cameraId), manufacturer: 'Chrisalvir', model: 'Camera.UI camera entity' },
      };
      await this.publish(client, `${settings.discoveryPrefix}/light/${id}/config`, JSON.stringify(payload), true);
      await this.publish(client, availabilityTopic, 'online', true);
      await this.publish(client, stateTopic, JSON.stringify({ state: item.enabled ? 'ON' : 'OFF' }), true);
    }
    for (const [id, item] of vimtagPrivacy) {
      const camera = this.host.cameraDevice(item.cameraId);
      const stateTopic = `${settings.baseTopic}/entities/${id}/state`;
      const commandTopic = `${settings.baseTopic}/entities/${id}/set`;
      const availabilityTopic = `${settings.baseTopic}/entities/${id}/availability`;
      const cameraLabel = safeName(camera?.name ?? item.cameraId);
      const payload = {
        name: safeName(`Modo privacidad ${cameraLabel}`),
        unique_id: `homekit4k_${id}`,
        object_id: `homekit4k_${id}`,
        icon: 'mdi:eye-off',
        command_topic: commandTopic,
        state_topic: stateTopic,
        availability_topic: availabilityTopic,
        payload_available: 'online',
        payload_not_available: 'offline',
        payload_on: 'ON',
        payload_off: 'OFF',
        state_on: 'ON',
        state_off: 'OFF',
        device: { identifiers: [`homekit4k_camera_${topicId(item.cameraId)}`],
          name: safeName(camera?.name ?? item.cameraId), manufacturer: 'Chrisalvir', model: 'Camera.UI camera entity' },
      };
      await this.publish(client, `${settings.discoveryPrefix}/switch/${id}/config`, JSON.stringify(payload), true);
      await this.publish(client, availabilityTopic, 'online', true);
      await this.publish(client, stateTopic, item.enabled ? 'ON' : 'OFF', true);
    }
    for (const [id, item] of vimtagSirens) {
      const camera = this.host.cameraDevice(item.cameraId);
      const stateTopic = `${settings.baseTopic}/entities/${id}/state`;
      const commandTopic = `${settings.baseTopic}/entities/${id}/set`;
      const availabilityTopic = `${settings.baseTopic}/entities/${id}/availability`;
      const cameraLabel = safeName(camera?.name ?? item.cameraId);
      const payload = {
        name: safeName(`Sirena ${cameraLabel}`),
        unique_id: `homekit4k_${id}`,
        object_id: `homekit4k_${id}`,
        icon: 'mdi:alarm-light',
        command_topic: commandTopic,
        state_topic: stateTopic,
        availability_topic: availabilityTopic,
        payload_available: 'online',
        payload_not_available: 'offline',
        payload_on: 'ON',
        payload_off: 'OFF',
        state_on: 'ON',
        state_off: 'OFF',
        support_duration: false,
        support_volume_set: false,
        device: { identifiers: [`homekit4k_camera_${topicId(item.cameraId)}`],
          name: safeName(camera?.name ?? item.cameraId), manufacturer: 'Chrisalvir', model: 'Camera.UI camera entity' },
      };
      await this.publish(client, `${settings.discoveryPrefix}/siren/${id}/config`, JSON.stringify(payload), true);
      await this.publish(client, availabilityTopic, 'online', true);
      await this.publish(client, stateTopic, item.enabled ? 'ON' : 'OFF', true);
    }
    if (this.accessories.speakerMediaCameras) {
      this.mediaPlayers = new Map(this.accessories.speakerMediaCameras().map(cameraId =>
        [createHash('sha256').update(`speaker-media:${cameraId}`).digest('hex').slice(0, 16), cameraId]));
      const players = [...this.mediaPlayers].map(([id, cameraId]) => ({
        id, name: safeName(this.host.cameraDevice(cameraId)?.name ?? cameraId),
      }));
      await this.publish(client, `${settings.baseTopic}/media/players`, JSON.stringify({ version: 1, players }), true);
      for (const id of this.mediaPlayers.keys()) {
        await this.publish(client, `${settings.baseTopic}/media/${id}/state`, this.mediaStates.get(id) ?? 'idle', true);
      }
    }
    if (!settings.speakerAlertsOnly) {
      await this.nooieExporter.sync(this.nooieTransport(client), settings.discoveryPrefix);
    }
    await this.settings.update({ discoveryIds: [...currentIds] });
    this.ptzSwitches = liveCameras.length;
    if (buttons.size !== previousSpeakerButtons.size || [...buttons.keys()].some(id => !previousSpeakerButtons.has(id))) {
      this.diagnostics.logger.log({ severity: 'INFO', component: 'mqtt', stage: 'speaker-alert-discovery',
        message: 'Published Vimtag speaker alert MQTT discovery', details: { buttons: buttons.size } });
    }
  }

  private discoveryPayload(settings: MqttSettings, entity: CameraUiMqttEntity, id: string, stateTopic: string): Record<string, unknown> {
    const commandTopic = `${settings.baseTopic}/entities/${id}/set`;
    const availabilityTopic = `${settings.baseTopic}/entities/${id}/availability`;
    const cameraId = entity.sensor.assignedCameraIds[0];
    const camera = cameraId ? this.host.cameraDevice(cameraId) : undefined;
    const deviceId = cameraId ? `homekit4k_camera_${topicId(cameraId)}` : `homekit4k_sensor_${topicId(entity.sensor.id)}`;
    const device = { identifiers: [deviceId], name: safeName(camera?.name ?? entity.sensor.displayName ?? entity.sensor.name),
      manufacturer: 'Chrisalvir', model: camera ? 'Camera.UI camera entity' : 'Camera.UI sensor entity' };
    const common: Record<string, unknown> = { name: safeName(entity.name), unique_id: `homekit4k_${id}`,
      object_id: `homekit4k_${id}`, state_topic: stateTopic, availability_topic: availabilityTopic,
      payload_available: 'online', payload_not_available: 'offline', device };
    if (entity.icon) common.icon = entity.icon;
    if (entity.diagnostic) common.entity_category = 'diagnostic';
    if (entity.domain === 'light') return { ...common, schema: 'json', command_topic: commandTopic,
      brightness: entity.properties.includes('brightness'), supported_color_modes: [entity.properties.includes('brightness') ? 'brightness' : 'onoff'] };
    if (entity.domain === 'siren') return { ...common, command_topic: commandTopic, state_topic: stateTopic,
      state_on: 'ON', state_off: 'OFF', payload_on: 'ON', payload_off: 'OFF', support_duration: false,
      support_volume_set: entity.properties.includes('volume') };
    if (entity.domain === 'switch') return { ...common, command_topic: commandTopic, payload_on: 'ON', payload_off: 'OFF' };
    if (entity.domain === 'binary_sensor') return { ...common, payload_on: 'ON', payload_off: 'OFF',
      ...(entity.deviceClass ? { device_class: entity.deviceClass } : {}) };
    return { ...common, ...(entity.unit ? { unit_of_measurement: entity.unit } : {}),
      ...(entity.deviceClass ? { device_class: entity.deviceClass } : {}),
      ...(entity.stateClass ? { state_class: entity.stateClass } : {}) };
  }

  private async publishEntityState(entity: CameraUiMqttEntity, settings?: MqttSettings, client?: MqttClient): Promise<void> {
    const target = client ?? this.client;
    if (!target || !this.connected) return;
    const active = settings ?? await this.settings.get();
    if (active.speakerAlertsOnly && entity.domain !== 'light' && entity.domain !== 'siren') return;
    const id = stableEntityId(entity);
    await this.publish(target, `${active.baseTopic}/entities/${id}/availability`, entity.sensor.connected ? 'online' : 'offline', true);
    const state = readMqttEntityState(entity);
    if (state !== undefined) await this.publish(target, `${active.baseTopic}/entities/${id}/state`, state, true);
  }

  private async onMediaCommand(client: MqttClient, base: string, topic: string, payload: Buffer): Promise<void> {
    const [id, action, extra] = topic.slice(`${base}/media/`.length).split('/');
    if (!id || extra !== undefined) return;
    const cameraId = this.mediaPlayers.get(id);
    if (!cameraId) return;
    if (action === 'stop') {
      await this.accessories.stopSpeakerMedia(cameraId);
      return;
    }
    if (action !== 'play' || !payload.length || payload.length > maxSpeakerMediaBytes || this.mediaStates.has(id)) return;

    const stateTopic = `${base}/media/${id}/state`;
    this.mediaStates.set(id, 'buffering');
    try {
      void this.publish(client, stateTopic, 'buffering', true).catch(() => this.markCommandFailure());
      const played = await this.accessories.playSpeakerMedia(cameraId, payload, () => {
        this.mediaStates.set(id, 'playing');
        void this.publish(client, stateTopic, 'playing', true).catch(() => this.markCommandFailure());
      });
      if (played) this.diagnostics.logger.log({ severity: 'INFO', component: 'mqtt', stage: 'speaker-media-sent',
        cameraId, message: 'Finished sending Home Assistant audio to the camera speaker' });
    } finally {
      this.mediaStates.delete(id);
      if (this.client?.connected && this.activeSettings?.baseTopic === base) {
        await this.publish(this.client, stateTopic, 'idle', true);
      }
    }
  }

  private async onMessage(topic: string, payload: string, settings: MqttSettings): Promise<void> {
    const prefix = `${settings.baseTopic}/`;
    if (!topic.startsWith(prefix)) return;
    const entityCommandPrefix = `${settings.baseTopic}/entities/`;
    if (!topic.startsWith(entityCommandPrefix) || !topic.endsWith('/set')) return;
    const id = topic.slice(entityCommandPrefix.length, -'/set'.length);
    if (!/^[a-f0-9]{16}$/u.test(id)) return;
    const cameraId = this.speakerButtons.get(id);
    if (cameraId) {
      if (payload === 'PRESS') await this.accessories.playSpeakerAlert(cameraId);
      return;
    }
    const vimtagLight = this.vimtagLights.get(id);
    if (vimtagLight) {
      let decoded: unknown;
      try { decoded = JSON.parse(payload) as unknown; } catch { return; }
      if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return;
      const state = (decoded as Record<string, unknown>).state;
      if (typeof state !== 'string' || !['ON', 'OFF'].includes(state)) return;
      const enabled = state === 'ON';
      await this.accessories.setVimtagLight?.(vimtagLight.cameraId, enabled);
      vimtagLight.enabled = enabled;
      await this.publishVimtagLightState(vimtagLight.cameraId, enabled, settings);
      return;
    }
    const vimtagPrivacy = this.vimtagPrivacy.get(id);
    if (vimtagPrivacy) {
      if (payload !== 'ON' && payload !== 'OFF') return;
      const enabled = payload === 'ON';
      await this.accessories.setVimtagPrivacy?.(vimtagPrivacy.cameraId, enabled);
      vimtagPrivacy.enabled = enabled;
      await this.publishVimtagPrivacyState(vimtagPrivacy.cameraId, enabled, settings);
      return;
    }
    const vimtagSiren = this.vimtagSirens.get(id);
    if (vimtagSiren) {
      let desired: boolean | undefined;
      if (payload === 'ON') desired = true;
      else if (payload === 'OFF') desired = false;
      else {
        try {
          const decoded = JSON.parse(payload) as Record<string, unknown>;
          if (decoded?.state === 'ON') desired = true;
          else if (decoded?.state === 'OFF') desired = false;
        } catch { /* ignore invalid json */ }
      }
      if (desired === undefined) return;
      await this.accessories.setVimtagSiren?.(vimtagSiren.cameraId, desired);
      return;
    }
    const entity = this.currentEntities.get(id);
    if (!entity || !entity.sensor.connected) return;
    if (settings.speakerAlertsOnly && entity.domain !== 'light' && entity.domain !== 'siren') return;
    for (const command of parseMqttEntityCommand(entity, payload)) {
      await entity.sensor.updateValue(command.property, command.value);
    }
    await this.publishEntityState(entity, settings);
  }

  private async publishVimtagPrivacyState(cameraId: string, enabled: boolean, settings?: MqttSettings): Promise<void> {
    const client = this.client;
    if (!client || !this.connected) return;
    const active = settings ?? await this.settings.get();
    for (const [id, item] of this.vimtagPrivacy) {
      if (item.cameraId !== cameraId) continue;
      item.enabled = enabled;
      await this.publish(client, `${active.baseTopic}/entities/${id}/state`, enabled ? 'ON' : 'OFF', true);
    }
  }

  private async publishVimtagSirenState(cameraId: string, enabled: boolean, settings?: MqttSettings): Promise<void> {
    const client = this.client;
    if (!client || !this.connected) return;
    const active = settings ?? await this.settings.get();
    for (const [id, item] of this.vimtagSirens) {
      if (item.cameraId !== cameraId) continue;
      item.enabled = enabled;
      await this.publish(client, `${active.baseTopic}/entities/${id}/state`, enabled ? 'ON' : 'OFF', true);
    }
  }

  private async publishVimtagLightState(cameraId: string, enabled: boolean, settings?: MqttSettings): Promise<void> {
    const client = this.client;
    if (!client || !this.connected) return;
    const active = settings ?? await this.settings.get();
    for (const [id, item] of this.vimtagLights) {
      if (item.cameraId !== cameraId) continue;
      item.enabled = enabled;
      await this.publish(client, `${active.baseTopic}/entities/${id}/availability`, 'online', true);
      await this.publish(client, `${active.baseTopic}/entities/${id}/state`, JSON.stringify({ state: enabled ? 'ON' : 'OFF' }), true);
    }
  }

  private async publishCameraState(cameraId: string): Promise<void> {
    const client = this.client;
    if (!client || !this.connected) return;
    const settings = await this.settings.get();
    if (settings.speakerAlertsOnly) return;
    const camera = (await this.accessories.snapshot()).find(item => item.cameraId === cameraId);
    if (!camera?.ptz) return;
    const id = topicId(cameraId);
    await this.publish(client, `${settings.baseTopic}/${id}/patrol/state`, camera.ptz.patrolEnabled ? 'ON' : 'OFF', true);
  }

  private async publish(client: MqttClient, topic: string, payload: string, retain: boolean): Promise<void> {
    await new Promise<void>((resolve, reject) => client.publish(topic, payload, { qos: 0, retain }, error => error ? reject(error) : resolve()));
  }

  private nooieTransport(client: MqttClient): NooieMqttTransport {
    return {
      isConnected: () => this.client === client && this.connected,
      publish: (topic, payload, retain) => this.publish(client, topic, payload, retain),
      subscribe: topic => {
        client.subscribe(topic, { qos: 0, rap: true }, error => {
          if (error) this.markFailure('MQTT Nooie command subscription failed');
        });
      },
    };
  }

  private async stopClient(): Promise<void> {
    this.nooieExporter.stopTimer();
    const client = this.client;
    this.client = undefined; this.connected = false; this.ptzSwitches = 0;
    if (!client) return;
    const settings = this.activeSettings;
    if (settings && client.connected) {
      await this.publish(client, `${settings.baseTopic}/status`, 'offline', true).catch(() => undefined);
      await this.publish(client, 'nooie_bridge/account/availability', 'offline', true).catch(() => undefined);
    }
    await new Promise<void>(resolve => client.end(true, () => resolve()));
    this.activeSettings = undefined;
  }

  private markFailure(message: string): void {
    this.connected = false; this.lastError = message;
    this.diagnostics.logger.log({ severity: 'WARN', component: 'mqtt', stage: 'bridge', message,
      errorCode: 'MQTT_BRIDGE_FAILURE' });
  }

  private markCommandFailure(): void {
    this.diagnostics.logger.log({ severity: 'WARN', component: 'mqtt', stage: 'command',
      message: 'MQTT entity command was rejected or failed', errorCode: 'MQTT_COMMAND_FAILED' });
  }
}
