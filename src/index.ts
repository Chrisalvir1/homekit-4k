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
import { LocalRegistryServer } from './version/LocalRegistryServer.ts';
import { ensureCameraUiConfiguration } from './camera-ui/CameraAutoConfig.ts';
/** SDK entry/composition root. Video-only media capture is available only through an explicit Admin diagnostic action. */
export default class HomeKit4K extends BasePlugin {
  readonly host: CameraUiAdapter;
  readonly diagnostics: Diagnostics;
  readonly identities: IdentityStore;
  readonly flags: FeatureFlagStore;
  readonly version = new VersionManager(buildInfo);
  readonly registryServer = new LocalRegistryServer();
  readonly sessions = new SessionManager();
  readonly hap = new InspectableHapAdapter();
  readonly video: NativeVideoEngine;
  readonly audio: NativeAudioEngine;
  readonly recording = new UnavailableRecordingAdapter();
  readonly accessories: CameraAccessoryManager;
  readonly mqtt: MqttPtzBridge;
  readonly admin: AdminController;
  private unbind: () => void;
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
    this.accessories = new CameraAccessoryManager(this.host, this.hap, this.identities, this.video, this.diagnostics, api.storagePath);
    this.host.onSensorsChanged(() => {
      if (this.stopping) return;
      this.accessories.sensorsChanged().catch(error => this.diagnostics.error(error));
    });
    this.mqtt = new MqttPtzBridge(this.host, this.accessories, this.diagnostics, api.storagePath);
    this.admin = new AdminController(this.host, this.sessions, this.diagnostics, this.flags, this.version,
      new DiagnosticBundleExporter(api.storagePath), this.hap, this.video, undefined, this.audio, this.accessories, this.mqtt);
    this.unbind = this.host.lifecycle(() => this.start().catch(error => this.diagnostics.error(error)),
      () => this.stop().catch(error => this.diagnostics.error(error)));
  }
  override get storageSchema(): JsonSchema[] { return adminSchema(this.admin, this.diagnostics, this.flags, this.storage); }
  async configureCameras(cameras: CameraDevice[]): Promise<void> {
    void ensureCameraUiConfiguration(this.api.storagePath).catch(() => undefined);
    for (const camera of cameras) await this.onCameraAdded(camera);
  }
  async onCameraAdded(camera: CameraDevice): Promise<void> {
    if (this.stopping) return;
    this.host.attach(camera);
    void ensureCameraUiConfiguration(this.api.storagePath, camera.name).catch(() => undefined);
    // Camera.UI can deliver camera assignments before the lifecycle start event
    // finishes. Wait for stores and HAP initialization before reconciling an
    // explicitly exported accessory, otherwise an assigned camera can race
    // startup and hit the HAP runtime before it is ready.
    await this.start();
    if (this.stopping) return;
    camera.createStorage(cameraSettingsSchema(camera, this.admin, async sourceId => {
      let source = (await this.video.inspectCamera(camera.id, { probeSourceId: sourceId, refresh: false })).find(item => item.sourceId === sourceId);
      let codec = source?.codec?.value;
      if (!codec || codec === 'UNKNOWN') {
        const declared = (camera.sources.find(s => s._id === sourceId) as unknown as { codec?: string })?.codec?.toUpperCase();
        const isVimtag = Boolean((camera as any).info?.model?.toLowerCase().includes('vimtag') || (camera as any).info?.manufacturer?.toLowerCase().includes('vimtag') || (camera as any).pluginInfo?.name?.includes('vimtag') || camera.name?.toLowerCase().includes('vimtag'));
        if (declared === 'HEVC' || declared === 'H265' || isVimtag) codec = 'HEVC';
        else if (declared === 'H264' || declared === 'AVC' || camera.name === 'Tapo') codec = 'H264';
        else {
          source = (await this.video.inspectCamera(camera.id, { probeSourceId: sourceId, refresh: true })).find(item => item.sourceId === sourceId);
          codec = source?.codec?.value;
        }
      }
      if (codec !== 'H264' && codec !== 'HEVC') throw new Error('No se pudo confirmar H.264 o HEVC en la fuente seleccionada');
      await this.accessories.enable(camera.id, sourceId, codec === 'HEVC' ? 'HKSV3_LOCAL_HEVC' : 'CLASSIC_H264');
    }));
    try { await this.identities.getOrCreate(camera.id); } catch (error) { this.diagnostics.error(error); }
    try { await this.accessories.cameraAvailable(camera.id); } catch (error) { this.diagnostics.error(error); }
    await this.mqtt.refresh();
  }
  async onCameraReleased(cameraId: string): Promise<void> {
    const results = await this.sessions.closeCamera(cameraId);
    for (const result of results) if (result.status === 'rejected') this.diagnostics.error(result.reason);
    try { await this.accessories.cameraUnavailable(cameraId); } catch (error) { this.diagnostics.error(error); }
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
      try { await this.registryServer.start(); } catch (error) { this.diagnostics.error(error); }
      try { await this.accessories.start(); } catch (error) { this.diagnostics.error(error); }
      try { await this.mqtt.start(); } catch (error) { this.diagnostics.error(error); }
      this.diagnostics.logger.log({ message: 'HOMEKIT 4K ready; camera accessories publish only after explicit Admin action',
        severity: 'INFO', component: 'core', stage: 'startup',
        details: { node: process.version, sdk: this.admin.runtime.sdkVersion, cameraUi: this.admin.runtime.cameraUiVersion,
          hapInspection: this.hap.state, hapVersion: this.hap.version, hapCryptoProvider: this.hap.cryptoProvider,
          nativeChaCha20Poly1305: this.admin.runtime.nativeChaCha20Poly1305,
          opensslVersion: this.admin.runtime.opensslVersion } });
      setTimeout(() => {
        if (this.stopping) return;
        this.version.checkForGitHubUpdate()
          .then(update => {
            if (update.updateAvailable) {
              this.diagnostics.logger.log({
                message: `Nueva actualización disponible en GitHub: ${update.latestTag} (actual: v${update.currentVersion}). Puede actualizar desde Ajustes > Plugins > HOMEKIT 4K > ACTUALIZACIONES DE GITHUB.`,
                severity: 'INFO',
                component: 'version',
                stage: 'update-check',
                details: update,
              });
            }
          })
          .catch(err => {
            this.diagnostics.logger.log({
              message: `Error al comprobar actualizaciones en GitHub: ${err instanceof Error ? err.message : String(err)}`,
              severity: 'WARN',
              component: 'version',
              stage: 'update-check',
            });
          });
      }, 10_000);
    })();
    return this.starting;
  }
  stop(): Promise<void> {
    this.stopping ??= Promise.resolve().then(async () => {
      this.unbind();
      await this.starting?.catch(error => this.diagnostics.error(error));
      await this.mqtt.close().catch(error => this.diagnostics.error(error));
      await this.registryServer.close().catch(error => this.diagnostics.error(error));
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
