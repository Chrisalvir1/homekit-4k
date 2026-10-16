import { API_EVENT } from '@camera.ui/sdk';
import type { CameraDevice, PluginAPI, LoggerService, SensorLike } from '@camera.ui/sdk';
import type { LogRecord } from '../types/diagnostics.ts';
import type { StreamCapabilities } from '../types/media.ts';
export interface CameraView {
  id: string; name: string; connected: boolean; sources: StreamCapabilities[];
  homekitState: 'NOT_PUBLISHED'; services: { id: string; type: string }[];
}
export class CameraUiAdapter {
  // Ephemeral host references, never a second persisted camera catalog.
  private readonly assigned = new Map<string, CameraDevice>();
  private readonly sensors = new Map<string, SensorLike>();
  constructor(private readonly api: PluginAPI, private readonly logger: LoggerService) {}
  attach(camera: CameraDevice): void { this.assigned.set(camera.id, camera); }
  release(cameraId: string): void { this.assigned.delete(cameraId); }
  sensorAdded(sensor: SensorLike): void { this.sensors.set(sensor.id, sensor); }
  sensorReleased(id: string): void { this.sensors.delete(id); }
  snapshot(): CameraView[] {
    return [...this.assigned.values()].map(camera => ({ id: camera.id, name: camera.name, connected: camera.connected,
      homekitState: 'NOT_PUBLISHED', sources: camera.sources.map(source => ({
        sourceId: source._id, videoCodec: source.videoCodec, audioCodecs: source.audioCodecs ? [...source.audioCodecs] : undefined,
        provenance: 'HOST_DECLARATION',
      })), services: [...this.sensors.values()].filter(s => s.assignedCameraIds.includes(camera.id))
        .map(s => ({ id: s.id, type: s.type })) }));
  }
  lifecycle(start: () => void, stop: () => void): () => void {
    this.api.on(API_EVENT.FINISH_LAUNCHING, start);
    this.api.on(API_EVENT.SHUTDOWN, stop);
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
      ttlMs: 10 * 60_000, cleanup: 'on-download' });
    return result.url;
  }
  clear(): void { this.assigned.clear(); this.sensors.clear(); }
}
