import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { AtomicJsonStore, record } from '../persistence/AtomicJsonStore.ts';
export interface AccessoryIdentity { accessoryId: string; createdAt: string }
interface State { schemaVersion: 1; identities: Record<string, AccessoryIdentity> }
export function migrateIdentity(value: unknown): State {
  if (!record(value)) throw new Error('Invalid identity state');
  // Explicit v0 format, with unchanged UUIDs; unknown schemas fail closed.
  if (value.schemaVersion === 0 && record(value.cameras)) {
    const identities: State['identities'] = Object.create(null) as State['identities'];
    for (const [cameraId, id] of Object.entries(value.cameras)) {
      if (typeof id !== 'string') throw new Error('Invalid v0 identity');
      identities[cameraId] = { accessoryId: id, createdAt: 'unknown' };
    }
    return migrateIdentity({ schemaVersion: 1, identities });
  }
  if (value.schemaVersion !== 1 || !record(value.identities)) throw new Error('Unsupported identity schema');
  const identities: State['identities'] = Object.create(null) as State['identities'];
  for (const [key, entry] of Object.entries(value.identities)) {
    if (!key || !record(entry) || typeof entry.accessoryId !== 'string' || !entry.accessoryId ||
      typeof entry.createdAt !== 'string') throw new Error('Invalid identity');
    identities[key] = { accessoryId: entry.accessoryId, createdAt: entry.createdAt };
  }
  return { schemaVersion: 1, identities };
}
export class IdentityStore {
  private readonly state: AtomicJsonStore<State>;
  constructor(root: string) {
    this.state = new AtomicJsonStore(join(root, 'identity', 'identities.json'),
      () => ({ schemaVersion: 1, identities: {} }), migrateIdentity);
  }
  async getOrCreate(cameraId: string): Promise<AccessoryIdentity> {
    if (!cameraId) throw new Error('Camera ID required');
    const state = await this.state.update(state => {
      if (!Object.hasOwn(state.identities, cameraId)) {
        Object.defineProperty(state.identities, cameraId, { enumerable: true, configurable: true, writable: true,
          value: { accessoryId: randomUUID(), createdAt: new Date().toISOString() } });
      }
      return state;
    });
    return state.identities[cameraId]!;
  }
  async peek(cameraId: string): Promise<AccessoryIdentity | undefined> {
    if (!cameraId) return undefined;
    const state = await this.state.read();
    return Object.hasOwn(state.identities, cameraId) ? state.identities[cameraId] : undefined;
  }
  async migrate(): Promise<void> { await this.state.update(state => state); }
}
