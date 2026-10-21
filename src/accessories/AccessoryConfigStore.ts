import { join } from 'node:path';
import { AtomicJsonStore, record } from '../persistence/AtomicJsonStore.ts';

export interface StoredPtzPosition { pan: number; tilt: number; zoom: number }
export interface StoredPtzPreset { name: string; position: StoredPtzPosition; savedAt: string; includeInPatrol: boolean }
export type HomeKitVideoMode = 'CLASSIC_H264' | 'HKSV3_LOCAL_HEVC';
export interface CameraAccessoryConfig {
  exportEnabled: boolean;
  /** True after the one-time first-export default for HEVC/HKSV3 recording audio was applied. */
  recordingAudioDefaultInitialized: boolean;
  sourceId?: string;
  videoMode: HomeKitVideoMode;
  ptzEnabled: boolean;
  patrolEnabled: boolean;
  patrolIntervalSeconds: number;
  presets: Array<StoredPtzPreset | null>;
  defaultPreset?: number;
  tracking: { person: boolean; animal: boolean; vehicle: boolean };
}
interface State { schemaVersion: 1; cameras: Record<string, CameraAccessoryConfig> }

const initialCamera = (): CameraAccessoryConfig => ({ exportEnabled: false, recordingAudioDefaultInitialized: false,
  videoMode: 'CLASSIC_H264', ptzEnabled: false, patrolEnabled: false, patrolIntervalSeconds: 15,
  presets: [null, null, null, null, null],
  tracking: { person: false, animal: false, vehicle: false } });

function decode(value: unknown): State {
  if (!record(value) || value.schemaVersion !== 1 || !record(value.cameras)) throw new Error('Invalid accessory configuration schema');
  const cameras: State['cameras'] = Object.create(null) as State['cameras'];
  for (const [cameraId, raw] of Object.entries(value.cameras)) {
    if (!cameraId || !record(raw) || typeof raw.exportEnabled !== 'boolean' || typeof raw.ptzEnabled !== 'boolean' ||
      !Array.isArray(raw.presets) || raw.presets.length !== 5 || !record(raw.tracking) ||
      typeof raw.tracking.person !== 'boolean' || typeof raw.tracking.animal !== 'boolean' || typeof raw.tracking.vehicle !== 'boolean') {
      throw new Error('Invalid per-camera accessory configuration');
    }
    const presets = raw.presets.map(preset => {
      if (preset === null) return null;
      if (!record(preset) || typeof preset.name !== 'string' || !preset.name.trim() || typeof preset.savedAt !== 'string' ||
        !record(preset.position) || typeof preset.position.pan !== 'number' || typeof preset.position.tilt !== 'number' ||
        typeof preset.position.zoom !== 'number' || ![preset.position.pan, preset.position.tilt, preset.position.zoom].every(Number.isFinite)) {
        throw new Error('Invalid PTZ preset');
      }
      const pan = preset.position.pan; const tilt = preset.position.tilt; const zoom = preset.position.zoom;
      if (pan < -1 || pan > 1 || tilt < -1 || tilt > 1 || zoom < 0 || zoom > 1) throw new Error('PTZ position is outside normalized limits');
      return { name: preset.name.trim().slice(0, 48), savedAt: preset.savedAt,
        position: { pan, tilt, zoom }, includeInPatrol: typeof preset.includeInPatrol === 'boolean' ? preset.includeInPatrol : true } satisfies StoredPtzPreset;
    });
    const defaultPreset = raw.defaultPreset;
    if (defaultPreset !== undefined && (typeof defaultPreset !== 'number' || !Number.isInteger(defaultPreset) || defaultPreset < 0 ||
      defaultPreset >= 5 || presets[defaultPreset] === null)) {
      throw new Error('Invalid default PTZ preset');
    }
    if (!record(raw.tracking) || typeof raw.tracking.person !== 'boolean' || typeof raw.tracking.animal !== 'boolean' ||
      typeof raw.tracking.vehicle !== 'boolean') throw new Error('Invalid tracking flags');
    cameras[cameraId] = { exportEnabled: raw.exportEnabled,
      // Older saved camera configs predate the default. Initialize HEVC/HKSV3
      // once after HAP restore, then persist the marker so later user choices stick.
      recordingAudioDefaultInitialized: typeof raw.recordingAudioDefaultInitialized === 'boolean'
        ? raw.recordingAudioDefaultInitialized : false,
      videoMode: raw.videoMode === 'HKSV3_LOCAL_HEVC' ? 'HKSV3_LOCAL_HEVC' : 'CLASSIC_H264', ptzEnabled: raw.ptzEnabled,
      patrolEnabled: typeof raw.patrolEnabled === 'boolean' ? raw.patrolEnabled : false,
      ...(typeof raw.sourceId === 'string' && raw.sourceId ? { sourceId: raw.sourceId } : {}), presets,
      patrolIntervalSeconds: typeof raw.patrolIntervalSeconds === 'number' && Number.isInteger(raw.patrolIntervalSeconds) &&
        raw.patrolIntervalSeconds >= 5 && raw.patrolIntervalSeconds <= 300 ? raw.patrolIntervalSeconds : 15,
      ...(typeof defaultPreset === 'number' ? { defaultPreset } : {}),
      tracking: { person: raw.tracking.person, animal: raw.tracking.animal, vehicle: raw.tracking.vehicle } };
  }
  return { schemaVersion: 1, cameras };
}

export class AccessoryConfigStore {
  private readonly store: AtomicJsonStore<State>;
  constructor(root: string) {
    this.store = new AtomicJsonStore(join(root, 'accessories', 'config.json'), () => ({ schemaVersion: 1, cameras: {} }), decode);
  }
  async get(cameraId: string): Promise<CameraAccessoryConfig> {
    const value = (await this.store.read()).cameras[cameraId];
    return structuredClone(value ?? initialCamera());
  }
  async update(cameraId: string, change: (current: CameraAccessoryConfig) => CameraAccessoryConfig): Promise<CameraAccessoryConfig> {
    if (!cameraId.trim()) throw new Error('Camera ID required');
    const state = await this.store.update(current => {
      const previous = current.cameras[cameraId] ?? initialCamera();
      const updated = change(structuredClone(previous));
      return { schemaVersion: 1, cameras: { ...current.cameras, [cameraId]: updated } };
    });
    return structuredClone(state.cameras[cameraId]!);
  }
  async exportEnabled(): Promise<string[]> {
    const state = await this.store.read();
    return Object.entries(state.cameras).filter(([, config]) => config.exportEnabled).map(([cameraId]) => cameraId);
  }
}
