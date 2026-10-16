import { API_EVENT } from '@camera.ui/sdk';
import type { CameraDevice, PluginAPI, LoggerService, SensorLike, Disposable } from '@camera.ui/sdk';
import type { LogInput, LogRecord } from '../types/diagnostics.ts';
import type { StreamCapabilities } from '../types/media.ts';
import { CapabilityResolver } from '../capabilities/CapabilityResolver.ts';
import type { CameraCapabilityModel } from '../capabilities/CapabilityResolver.ts';
import { ServiceMapper } from '../services/ServiceMapper.ts';
export interface CameraView {
  id: string; name: string; connected: boolean; manufacturer?: string; model?: string;
  sources: StreamCapabilities[]; capabilities: CameraCapabilityModel;
  neutralServices: Record<keyof CameraCapabilityModel, boolean | null>;
  homekitState: 'NOT_PUBLISHED'; services: { id: string; type: string; connected: boolean;
    capabilities: string[]; values: Record<string, unknown>; sourcePluginId?: string }[];
}
const observableProperties = new Set(['detected', 'motion', 'pressed', 'on', 'brightness', 'level', 'charging', 'low', 'active']);
/** SDK boundary. Host references remain live; no URLs, probes or second camera catalog. */
export class CameraUiAdapter {
  private readonly assigned = new Map<string, CameraDevice>();
  private readonly sensors = new Map<string, SensorLike>();
  private readonly cameraSubscriptions = new Map<string, Disposable[]>();
  private readonly sensorSubscriptions = new Map<string, Disposable[]>();
  private emit: (event: LogInput) => void = () => undefined;
  private readonly resolver = new CapabilityResolver();
  private readonly mapper = new ServiceMapper();
  constructor(private readonly api: PluginAPI, private readonly logger: LoggerService) {}
  setObserver(observer: (event: LogInput) => void): void { this.emit = observer; }
  private change(stage: string, cameraId?: string, details?: unknown): void {
    this.emit({ severity: 'INFO', message: `Host ${stage}`, component: 'camera-ui', stage, cameraId, details });
  }
  private dispose(map: Map<string, Disposable[]>, id: string): void {
    const subscriptions = map.get(id) ?? []; map.delete(id);
    for (const sub of subscriptions) {
      try { sub.dispose(); } catch (error) {
        this.emit({ severity: 'ERROR', message: 'Host subscription cleanup failed', component: 'camera-ui',
          stage: 'cleanup', errorCode: 'SUBSCRIPTION_CLEANUP_FAILED', details: error });
      }
    }
  }
  attach(camera: CameraDevice): void {
    if (this.assigned.get(camera.id) === camera) return;
    this.release(camera.id);
    this.assigned.set(camera.id, camera);
    const subscriptions: Disposable[] = []; this.cameraSubscriptions.set(camera.id, subscriptions);
    try {
      if (camera.onConnected) subscriptions.push(camera.onConnected.subscribe(connected => this.change('connection', camera.id, { connected })));
      if (camera.onPropertyChange) subscriptions.push(camera.onPropertyChange(['name', 'sources', 'info', 'disabled'])
        .subscribe(change => this.change(`property.${change.property}`, camera.id, { property: change.property })));
      // Detection payloads may contain images/objects. Record only the event kind, never raw payloads.
      if (camera.onDetectionEvent) subscriptions.push(camera.onDetectionEvent.subscribe(event =>
        this.change(`detection.${event.type}`, camera.id, { type: event.type, origin: 'unknown' })));
      this.change('camera-added', camera.id);
    } catch (error) {
      this.dispose(this.cameraSubscriptions, camera.id);
      this.emit({ severity: 'ERROR', message: 'Camera observation failed', component: 'camera-ui', stage: 'attach', cameraId: camera.id, details: error });
    }
  }
  release(cameraId: string): void {
    this.dispose(this.cameraSubscriptions, cameraId);
    if (this.assigned.delete(cameraId)) this.change('camera-released', cameraId);
  }
  sensorAdded(sensor: SensorLike): void {
    if (this.sensors.get(sensor.id) === sensor) return;
    this.sensorReleased(sensor.id); this.sensors.set(sensor.id, sensor);
    const subscriptions: Disposable[] = []; this.sensorSubscriptions.set(sensor.id, subscriptions);
    const changed = (stage: string, details?: unknown) => this.emit({ severity: 'INFO', component: 'camera-ui', stage,
      sensorId: sensor.id, message: `Host ${stage}`, cameraId: sensor.assignedCameraIds.length === 1 ? sensor.assignedCameraIds[0] : undefined,
      details: { type: sensor.type, cameraIds: [...sensor.assignedCameraIds], sourcePluginId: sensor.pluginId,
        ...typeof details === 'object' && details !== null ? details : {} } });
    try {
      if (sensor.onPropertyChanged) subscriptions.push(sensor.onPropertyChanged.subscribe(event => {
        if (observableProperties.has(event.property)) changed(`sensor-value.${event.property}`, { property: event.property,
          value: typeof event.value === 'boolean' || typeof event.value === 'number' ? event.value : undefined,
          observedAt: event.timestamp });
      }));
      if (sensor.onCapabilitiesChanged) subscriptions.push(sensor.onCapabilitiesChanged.subscribe(() => changed('sensor-capabilities')));
      if (sensor.onConnectedChanged) subscriptions.push(sensor.onConnectedChanged.subscribe(connected => changed('sensor-connection', { connected })));
      if (sensor.onAssignmentChanged) subscriptions.push(sensor.onAssignmentChanged.subscribe(() => changed('sensor-assignment')));
      changed('sensor-added');
    } catch (error) {
      this.dispose(this.sensorSubscriptions, sensor.id);
      this.emit({ severity: 'ERROR', message: 'Sensor observation failed', component: 'camera-ui', stage: 'attach', details: error });
    }
  }
  sensorReleased(id: string): void { this.dispose(this.sensorSubscriptions, id); this.sensors.delete(id); }
  snapshot(): CameraView[] {
    return [...this.assigned.values()].flatMap(camera => {
      try {
        const roles = [['DEFAULT', camera.streamSource], ['HIGH', camera.highResolutionSource],
          ['MEDIUM', camera.midResolutionSource], ['LOW', camera.lowResolutionSource]] as const;
        const sources = this.resolver.resolve(camera.sources.map(source => ({ sourceId: source._id,
          roles: roles.filter(([, selected]) => selected?._id === source._id).map(([role]) => role),
          videoCodec: source.videoCodec, audioCodecs: source.audioCodecs ? [...source.audioCodecs] : undefined,
          talkbackDeclared: source.backchannelAudioCodec ? !source.backchannelDisabled : undefined,
          provenance: 'HOST_DECLARATION' })));
        const services = [...this.sensors.values()].filter(s => s.assignedCameraIds.includes(camera.id)).map(s => ({
          id: s.id, type: s.type, connected: s.connected, capabilities: [...(s.capabilities ?? [])], sourcePluginId: s.pluginId,
          values: Object.fromEntries(Object.entries(s.getValues?.() ?? {}).filter(([key, value]) =>
            observableProperties.has(key) && (typeof value === 'number' || typeof value === 'boolean'))),
        }));
        const capabilities = this.resolver.camera(services, sources);
        return [{ id: camera.id, name: camera.name, connected: camera.connected,
          manufacturer: camera.info?.manufacturer, model: camera.info?.model, homekitState: 'NOT_PUBLISHED' as const,
          sources, services, capabilities, neutralServices: this.mapper.neutral(capabilities) }];
      } catch (error) {
        this.emit({ severity: 'ERROR', message: 'Camera metadata unavailable', component: 'camera-ui', stage: 'snapshot',
          cameraId: camera.id, details: error }); return [];
      }
    });
  }
  lifecycle(start: () => void | Promise<void>, stop: () => void | Promise<void>): () => void {
    this.api.on(API_EVENT.FINISH_LAUNCHING, start); this.api.on(API_EVENT.SHUTDOWN, stop);
    return () => { this.api.off(API_EVENT.FINISH_LAUNCHING, start); this.api.off(API_EVENT.SHUTDOWN, stop); };
  }
  writeLog(record: LogRecord): void {
    const text = JSON.stringify(record);
    if (record.severity === 'ERROR') this.logger.error(text);
    else if (record.severity === 'WARN') this.logger.warn(text);
    else if (record.severity === 'TRACE') this.logger.trace(text);
    else if (record.severity === 'DEBUG') this.logger.debug(text);
    else this.logger.log(text);
  }
  async download(filePath: string, filename: string): Promise<string> {
    const result = await this.api.downloadManager.createDownload({ filePath, filename, mimeType: 'application/zip',
      ttlMs: 10 * 60_000, cleanup: 'on-download' }); return result.url;
  }
  clear(): void {
    for (const id of this.cameraSubscriptions.keys()) this.dispose(this.cameraSubscriptions, id);
    for (const id of this.sensorSubscriptions.keys()) this.dispose(this.sensorSubscriptions, id);
    this.assigned.clear(); this.sensors.clear();
  }
}
