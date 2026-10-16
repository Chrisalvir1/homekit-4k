/** Core port only. No HAP library, services or pairing are loaded in Phase 1. */
export interface HapAdapter {
  readonly available: boolean;
  readonly capabilities: readonly string[];
  close(): Promise<void>;
}
export class UnavailableHapAdapter implements HapAdapter {
  readonly available = false;
  readonly capabilities: readonly string[] = [];
  async close(): Promise<void> {}
}
/** Import inspection only. Does not construct accessories, storage, servers or advertisers. */
export class InspectableHapAdapter implements HapAdapter {
  readonly available = false;
  capabilities: readonly string[] = [];
  initialized = false;
  state: 'NOT_INITIALIZED' | 'IMPORTING' | 'LOADED' | 'FAILED' | 'CLOSED' = 'NOT_INITIALIZED';
  private pending?: Promise<void>;
  private closed = false;
  initialize(): Promise<void> {
    if (this.closed) return Promise.reject(new Error('HAP inspector is closed'));
    this.pending ??= this.load();
    return this.pending;
  }
  private async load(): Promise<void> {
    this.state = 'IMPORTING';
    try {
      const hap = await import('@homebridge/hap-nodejs');
      if (this.closed) return;
      this.capabilities = ['Accessory', 'Service', 'Characteristic', 'CameraController']
        .filter(name => typeof (hap as unknown as Record<string, unknown>)[name] === 'function');
      this.initialized = true;
      this.state = 'LOADED';
    } catch (cause) {
      this.state = 'FAILED';
      throw new HomeKit4KError('HAP import unavailable in this runtime', {
        code: 'HAP_IMPORT_FAILED', component: 'hap', stage: 'import', cause });
    }
  }
  async close(): Promise<void> {
    this.closed = true; await this.pending?.catch(() => undefined);
    this.capabilities = []; this.initialized = false; this.state = 'CLOSED';
  }
}
import { HomeKit4KError } from '../errors/errors.ts';
