import { join } from 'node:path';
import { AtomicJsonStore, record } from '../persistence/AtomicJsonStore.ts';
export const featureFlags = ['audio.opusExperimental', 'audio.classicTimestampFix', 'video.multiTierExperimental',
  'video.hevcExperimental', 'recording.cmafExperimental', 'recording.cmafUnencrypted'] as const;
export type FeatureFlag = typeof featureFlags[number];
interface State { schemaVersion: 1; global: Partial<Record<FeatureFlag, boolean>>;
  cameras: Record<string, Partial<Record<FeatureFlag, boolean>>> }
function decode(value: unknown): State {
  if (!record(value) || value.schemaVersion !== 1 || !record(value.global) || !record(value.cameras)) throw new Error('Invalid flags');
  for (const scope of [value.global, ...Object.values(value.cameras)]) {
    if (!record(scope) || Object.entries(scope).some(([k, v]) => !featureFlags.includes(k as FeatureFlag) || typeof v !== 'boolean')) throw new Error('Invalid flag value');
  }
  return value as unknown as State;
}
export class FeatureFlagStore {
  private readonly state: AtomicJsonStore<State>;
  constructor(root: string) {
    this.state = new AtomicJsonStore(join(root, 'config', 'features.json'),
      () => ({ schemaVersion: 1, global: {}, cameras: {} }), decode);
  }
  async enabled(flag: FeatureFlag, cameraId?: string): Promise<boolean> {
    this.validate(flag);
    const state = await this.state.read();
    const local = cameraId && Object.hasOwn(state.cameras, cameraId) ? state.cameras[cameraId] : undefined;
    return local?.[flag] ?? state.global[flag] ?? false;
  }
  async set(flag: FeatureFlag, enabled: boolean, cameraId?: string): Promise<void> {
    this.validate(flag);
    if (typeof enabled !== 'boolean' || cameraId === '') throw new Error('Invalid flag scope/value');
    await this.state.update(state => {
      if (cameraId) {
        const local = Object.hasOwn(state.cameras, cameraId) ? state.cameras[cameraId]! : {};
        Object.defineProperty(state.cameras, cameraId, { value: { ...local, [flag]: enabled },
          writable: true, configurable: true, enumerable: true });
      } else state.global[flag] = enabled;
      return state;
    });
  }
  async snapshot(): Promise<State> { return this.state.read(); }
  private validate(flag: FeatureFlag): void { if (!featureFlags.includes(flag)) throw new Error('Unknown feature flag'); }
}
