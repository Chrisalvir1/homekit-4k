import { measuredCalibration } from './camera-ui/ptzCalibration.ts';
import { calibration } from './hap/NativePtzService.ts';
import { importSavedVimtagAccount } from './vimtag/VimtagStorage.ts';
import { VimtagLights } from './vimtag/VimtagLights.ts';
import { BasePlugin } from '@camera.ui/sdk';
import type { CameraDevice, DeviceStorage, JsonSchema, LoggerService, PluginAPI, SensorLike } from '@camera.ui/sdk';
import { CameraUiAdapter } from './camera-ui/CameraUiAdapter.ts';
import { adminSchema } from './camera-ui/adminSchema.ts';
import { Diagnostics } from './diagnostics/Diagnostics.ts';
import { DiagnosticBundleExporter } from './diagnostics/DiagnosticBundleExporter.ts';
import { IdentityStore } from './identity/IdentityStore.ts';
import { FeatureFlagStore } from './config/FeatureFlagStore.ts';
import { VersionManager } from './version/VersionManager.ts';
import { buildInfo } from './generated/build-info.ts';
import { SessionManager } from './sessions/SessionManager.ts';
import { AdminController } from './admin/AdminController.ts';
import { InspectableHapAdapter } from './hap/HapAdapter.ts';
import { UnavailableRecordingAdapter } from './recording/RecordingAdapter.ts';
import { NativeVideoEngine } from './media/NativeVideoEngine.ts';
import { NativeAudioEngine } from './audio/NativeAudioEngine.ts';
import { CameraUiAudioAdapter } from './camera-ui/CameraUiAudioAdapter.ts';
import { CameraAccessoryManager } from './accessories/CameraAccessoryManager.ts';
import { MqttPtzBridge } from './mqtt/MqttPtzBridge.ts';
import { cameraSettingsSchema } from './camera-ui/cameraSettingsSchema.ts';
import { modeForCameraMedia } from './media/CameraMediaProfile.ts';
/** SDK entry/composition root for HomeKit camera export and runtime lifecycle. */
export default class HomeKit4K extends BasePlugin {
  readonly host: CameraUiAdapter;
  readonly diagnostics: Diagnostics;
  readonly identities: IdentityStore;
  readonly flags: FeatureFlagStore;
  readonly version = new VersionManager(buildInfo);
  readonly sessions = new SessionManager();
  readonly hap = new InspectableHapAdapter();
  readonly video: NativeVideoEngine;
  readonly audio: NativeAudioEngine;
  readonly recording = new UnavailableRecordingAdapter();
  readonly accessories: CameraAccessoryManager;
  readonly mqtt: MqttPtzBridge;
  readonly admin: AdminController;
  private unbind: () => void;
  private readonly ptzForms = new Map<string, () => Promise<void>>();
  private stopping?: Promise<void>;
  private starting?: Promise<void>;
  constructor(logger: LoggerService, api: PluginAPI, storage: DeviceStorage) {
    super(logger, api, storage);
    this.host = new CameraUiAdapter(api, logger);
    this.video = new NativeVideoEngine(this.host);
    this.diagnostics = new Diagnostics(record => this.host.writeLog(record), 500, api.storagePath);
    this.host.setObserver(record => this.diagnostics.limited.log(record));
    this.audio = new NativeAudioEngine(new CameraUiAudioAdapter((cameraId, sourceId) => this.host.sourceForAudioLab(cameraId, sourceId)),
      evidence => this.diagnostics.logger.log({ severity: evidence.result === 'FAIL' ? 'WARN' : 'INFO', component: 'audio',
        stage: 'audio-lab-attempt', sessionId: evidence.sessionId, cameraId: evidence.cameraId, sourceId: evidence.sourceId,
        message: `Synthetic audio capture ${evidence.result}`, details: evidence }));
    this.identities = new IdentityStore(api.storagePath);
    this.flags = new FeatureFlagStore(api.storagePath);
    this.accessories = new CameraAccessoryManager(this.host, this.hap, this.identities, this.video, this.diagnostics, api.storagePath, undefined,
      () => typeof storage.values.homeKitTalkbackRoutes === 'string' ? storage.values.homeKitTalkbackRoutes : undefined,
      new VimtagLights(() => {
        const { homeKitVimtagUsername: username, homeKitVimtagPassword: password } = storage.values;
        return typeof username === 'string' && username.trim() && typeof password === 'string' && password
          ? { username: username.trim(), password } : undefined;
      }, () => typeof storage.values.homeKitVimtagCameraMap === 'string' ? storage.values.homeKitVimtagCameraMap : undefined),
      this.flags);
    this.host.onSensorsChanged(() => {
      if (this.stopping) return;
      for (const refresh of this.ptzForms.values()) void refresh().catch(error => this.diagnostics.error(error));
      this.accessories.sensorsChanged().catch(error => this.diagnostics.error(error));
    });
    this.mqtt = new MqttPtzBridge(this.host, this.accessories, this.diagnostics, api.storagePath);
    this.admin = new AdminController(this.host, this.sessions, this.diagnostics, this.flags, this.version,
      new DiagnosticBundleExporter(api.storagePath), this.hap, this.video, undefined, this.audio, this.accessories, this.mqtt);
    this.unbind = this.host.lifecycle(() => this.start().catch(error => this.diagnostics.error(error)),
      () => this.stop().catch(error => this.diagnostics.error(error)));
  }
  override get storageSchema(): JsonSchema[] { return adminSchema(this.admin, this.diagnostics, this.storage); }
  async configureCameras(cameras: CameraDevice[]): Promise<void> {
    for (const camera of cameras) await this.onCameraAdded(camera);
  }
  async onCameraAdded(camera: CameraDevice): Promise<void> {
    if (this.stopping) return;
    this.host.attach(camera);
    // Camera.UI can deliver camera assignments before the lifecycle start event
    // finishes. Wait for stores and HAP initialization before reconciling or
    // provisioning an assigned camera, otherwise it can race startup and hit
    // the HAP runtime before it is ready.
    await this.start();
    if (this.stopping) return;
    const fields = (): JsonSchema[] => {
      const sensor = this.accessories.nativeProvider(camera.id);
      const common = { group: 'HOMEKIT 4K PTZ', description: 'Control físico mediante el proveedor seleccionado en Camera.UI.', store: false, hidden: !sensor };
      const hidden = !sensor?.capabilities.includes('absolutePosition');
      const ranges: JsonSchema[] = (['tilt','pan','zoom'] as const).map(axis => ({
        ...common, type: 'string', key: 'range' + axis, hidden: hidden || !sensor?.capabilities.includes(axis),
        title: { tilt: 'Inclinación vertical (°)', pan: 'Giro horizontal (°)', zoom: 'Zoom óptico (×)' }[axis],
        description: 'Extremos físicos medidos separados por coma. Deja vacío para omitir este eje.',
        onGet: async () => {
          const raw = (await this.accessories.config.get(camera.id)).nativeCalibration;
          const c = raw ? calibration(raw) : undefined;
          return c && c.sensorId === sensor?.id ? c[axis]?.join(', ') ?? '' : '';
        },
      }));
      return [
        { ...common, type: 'string', key: 'nativeStatus', title: 'Diagnóstico PTZ', readonly: true, hidden: false,
          onGet: () => this.accessories.nativeStatus(camera.id) },
        { ...common, type: 'boolean', key: 'nativeCommands', title: 'Habilitar comandos PTZ',
          onGet: async () => (await this.accessories.config.get(camera.id)).ptzEnabled,
          onSet: async value => this.accessories.setPtzEnabled(camera.id, value === true) },
        ...ranges,
        { ...common, type: 'boolean', key: 'nativeOptical', hidden: hidden || !sensor?.capabilities.includes('zoom'),
          title: 'Confirmo que el zoom es óptico', defaultValue: false },
        { ...common, type: 'boolean', key: 'nativeFeedback', hidden, defaultValue: false,
          title: 'Verifiqué la posición física y los avisos de movimiento y parada' },
        { ...common, ...{ hidden }, type: 'submit', key: 'nativeSave', title: 'Guardar calibración',
          description: 'Guardar desactiva el servicio hasta volver a habilitarlo.',
          onClick: async (v?: Record<string, unknown> & { config?: Record<string, unknown> }) => {
            if (!sensor || sensor !== this.accessories.nativeProvider(camera.id))
              return { toast: { type: 'warning', message: 'Proveedor cambiado. Abre de nuevo los ajustes.' } };
            try {
              await this.accessories.configureNative(camera.id, false, measuredCalibration(sensor, v?.config ?? v ?? {}));
              return { toast: { type: 'success', message: 'Calibración guardada. Activa PTZ experimental.' } };
            } catch {
              return { toast: { type: 'error', message: 'Revisa límites, confirmaciones y conexión.' } };
            }
          } },
        { ...common, type: 'boolean', key: 'nativePtz', hidden, title: 'Native Apple Home PTZ (Experimental)', defaultValue: false,
          description: 'Requiere PTZ habilitado y calibración absoluta. Interfaz de Casa sin verificar.',
          onGet: async () => (await this.accessories.config.get(camera.id)).nativePtz === true,
          onSet: async value => this.accessories.configureNative(camera.id, value === true) },
        { ...common, type: 'boolean', key: 'appleHomePtzSwitches', title: 'Controles PTZ en app Casa (Switches)', defaultValue: false,
          description: 'Expone botones reales de giro/inclinación y presets en Apple Home cuando PTZ está habilitado.',
          onGet: async () => (await this.accessories.config.get(camera.id)).appleHomePtzSwitches === true,
          onSet: async value => this.accessories.setAppleHomePtzSwitchesEnabled(camera.id, value === true) },
      ];
    };
    const cameraSettingsStorage: ReturnType<CameraDevice['createStorage']> | undefined = camera.createStorage(cameraSettingsSchema(camera, this.admin, async sourceId => {
      let source = (await this.video.inspectCamera(camera.id, { probeSourceId: sourceId, refresh: false })).find(item => item.sourceId === sourceId);
      const declaredSource = camera.sources.find(s => s._id === sourceId);
      let mode = modeForCameraMedia({ probedCodec: source?.codec?.value,
        declaredCodec: declaredSource?.videoCodec ?? (declaredSource as unknown as { codec?: string } | undefined)?.codec });
      if (!mode) {
        source = (await this.video.inspectCamera(camera.id, { probeSourceId: sourceId, refresh: true })).find(item => item.sourceId === sourceId);
        const refreshedDeclaration = camera.sources.find(s => s._id === sourceId);
        mode = modeForCameraMedia({ probedCodec: source?.codec?.value,
          declaredCodec: refreshedDeclaration?.videoCodec ?? (refreshedDeclaration as unknown as { codec?: string } | undefined)?.codec });
      }
      if (!mode) throw new Error('No se pudo confirmar H.264 o HEVC en la fuente seleccionada');
      await this.accessories.enable(camera.id, sourceId, mode);
    }, () => cameraSettingsStorage, fields()));
    this.ptzForms.set(camera.id, async () => {
      for (const field of fields()) await cameraSettingsStorage?.changeSchema(field.key!, field);
    });
    try { await this.identities.getOrCreate(camera.id); } catch (error) { this.diagnostics.error(error, { cameraId: camera.id, component: 'identity', stage: 'camera-create' }); }
    try { await this.accessories.cameraAvailable(camera.id); } catch (error) { this.diagnostics.error(error, { cameraId: camera.id, component: 'hap', stage: 'camera-available' }); }
    await this.accessories.provisionIfNeeded(camera.id);
    await this.mqtt.refresh();
  }
  async onCameraReleased(cameraId: string): Promise<void> {
    this.ptzForms.delete(cameraId);
    const results = await this.sessions.closeCamera(cameraId);
    for (const result of results) if (result.status === 'rejected') this.diagnostics.error(result.reason, { cameraId, component: 'session', stage: 'close-camera' });
    try { await this.accessories.cameraUnavailable(cameraId); } catch (error) { this.diagnostics.error(error, { cameraId, component: 'hap', stage: 'camera-unavailable' }); }
    this.host.release(cameraId);
    await this.mqtt.refresh();
    // Persisted identity intentionally retained across unassignment/reassignment.
  }
  async configureSensors(sensors: SensorLike[]): Promise<void> { for (const sensor of sensors) await this.onSensorAdded(sensor); }
  async onSensorAdded(sensor: SensorLike): Promise<void> {
    if (this.stopping) return;
    this.host.sensorAdded(sensor);
    try { await this.accessories.sensorsChanged(); } catch (error) { this.diagnostics.error(error); }
    await this.mqtt.refresh();
  }
  async onSensorReleased(id: string): Promise<void> {
    this.host.sensorReleased(id);
    try { await this.accessories.sensorsChanged(); } catch (error) { this.diagnostics.error(error); }
    await this.mqtt.refresh();
  }
  start(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.starting ??= (async () => {
      for (const initialize of [() => this.diagnostics.initializeModes(), () => this.identities.migrate(),
        () => this.flags.snapshot(), () => this.hap.initialize(this.api.storagePath)]) {
        try { await initialize(); } catch (error) { this.diagnostics.error(error); }
      }
      if (this.stopping) return;
      try {
        if (await importSavedVimtagAccount(this.api.storagePath, this.storage)) {
          this.diagnostics.logger.log({ severity: 'INFO', component: 'vimtag', stage: 'account-imported',
            message: 'Imported saved Vimtag account into HOMEKIT 4K' });
        }
      } catch {
        this.diagnostics.logger.log({ severity: 'WARN', component: 'vimtag', stage: 'account-import-unavailable',
          message: 'Could not import the saved local Vimtag account' });
      }
      if (this.stopping) return;
      try { await this.accessories.start(); } catch (error) { this.diagnostics.error(error); }
      try { await this.mqtt.start(); } catch (error) { this.diagnostics.error(error); }
      this.diagnostics.logger.log({ message: 'HOMEKIT 4K ready; camera accessories publish only after explicit Admin action',
        severity: 'INFO', component: 'core', stage: 'startup',
        details: { node: process.version, sdk: this.admin.runtime.sdkVersion, cameraUi: this.admin.runtime.cameraUiVersion,
          hapInspection: this.hap.state, hapVersion: this.hap.version, hapCryptoProvider: this.hap.cryptoProvider,
          nativeChaCha20Poly1305: this.admin.runtime.nativeChaCha20Poly1305,
          opensslVersion: this.admin.runtime.opensslVersion } });
    })();
    return this.starting;
  }
  stop(): Promise<void> {
    this.stopping ??= Promise.resolve().then(async () => {
      this.unbind();
      await this.starting?.catch(error => this.diagnostics.error(error));
      await this.mqtt.close().catch(error => this.diagnostics.error(error));
      await this.accessories.close().catch(error => this.diagnostics.error(error));
      const results = await this.sessions.closeAll();
      for (const result of results) if (result.status === 'rejected') this.diagnostics.error(result.reason);
      await Promise.allSettled([this.audio.close(), this.hap.close(), this.recording.close()]);
      this.host.clear();
      this.video.clear();
      this.diagnostics.logger.log({ severity: 'INFO', message: 'HOMEKIT 4K cleanup complete', component: 'core', stage: 'shutdown' });
      this.diagnostics.close();
    });
    return this.stopping;
  }
}
