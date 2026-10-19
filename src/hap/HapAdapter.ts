/** Loads the bundled HAP runtime and applies the plugin's private persistent-storage directory. */
import { mkdir, chmod } from 'node:fs/promises';
import { join } from 'node:path';
export type HapRuntimeModule = typeof import('@homebridge/hap-nodejs');
export interface HapAdapter {
  readonly available: boolean;
  readonly cryptoProvider: 'NATIVE' | 'PORTABLE' | 'UNAVAILABLE';
  readonly version?: string;
  readonly capabilities: readonly string[];
  close(): Promise<void>;
}
export class UnavailableHapAdapter implements HapAdapter {
  readonly available = false;
  readonly cryptoProvider = 'UNAVAILABLE' as const;
  readonly capabilities: readonly string[] = [];
  async close(): Promise<void> {}
}
/** Imports HAP and inspects its crypto provider; accessories remain opt-in through Admin. */
export class InspectableHapAdapter implements HapAdapter {
  cryptoProvider: 'NATIVE' | 'PORTABLE' | 'UNAVAILABLE' = 'UNAVAILABLE';
  version?: string;
  get available(): boolean { return this.initialized && this.state === 'LOADED' && this.cryptoProvider !== 'UNAVAILABLE'; }
  capabilities: readonly string[] = [];
  initialized = false;
  state: 'NOT_INITIALIZED' | 'IMPORTING' | 'LOADED' | 'FAILED' | 'CLOSED' = 'NOT_INITIALIZED';
  module?: HapRuntimeModule;
  private pending?: Promise<void>;
  private closed = false;
  initialize(storagePath?: string): Promise<void> {
    if (this.closed) return Promise.reject(new Error('HAP inspector is closed'));
    this.pending ??= this.load(storagePath);
    return this.pending;
  }
  private async load(storagePath?: string): Promise<void> {
    this.state = 'IMPORTING';
    try {
      const hap = await import('@homebridge/hap-nodejs');
      if (this.closed) return;
      if (storagePath) {
        const persistPath = join(storagePath, 'hap');
        await mkdir(persistPath, { recursive: true, mode: 0o700 });
        await chmod(persistPath, 0o700);
        hap.HAPStorage.setCustomStoragePath(persistPath);
      }
      const hapCrypto = await import('@homebridge/hap-nodejs/dist/lib/util/hapCrypto.js');
      this.cryptoProvider = hapCrypto.getCryptoProviderName();
      this.version = hap.HAPLibraryVersion();
      if (this.cryptoProvider === 'UNAVAILABLE') {
        throw new HomeKit4KError('HAP has no permitted ChaCha20-Poly1305 provider', {
          code: 'HAP_CRYPTO_UNAVAILABLE', component: 'hap', stage: 'crypto-provider' });
      }
      this.capabilities = ['Accessory', 'Service', 'Characteristic', 'CameraController', 'SecureVideoController']
        .filter(name => typeof (hap as unknown as Record<string, unknown>)[name] === 'function');
      this.module = hap;
      this.initialized = true;
      this.state = 'LOADED';
    } catch (cause) {
      this.state = 'FAILED';
      if (cause instanceof HomeKit4KError) throw cause;
      throw new HomeKit4KError('HAP import unavailable in this runtime', {
        code: 'HAP_IMPORT_FAILED', component: 'hap', stage: 'import', cause });
    }
  }
  async close(): Promise<void> {
    this.closed = true; await this.pending?.catch(() => undefined);
    this.capabilities = []; this.initialized = false; this.cryptoProvider = 'UNAVAILABLE'; this.version = undefined; this.module = undefined; this.state = 'CLOSED';
  }
}
import { HomeKit4KError } from '../errors/errors.ts';
