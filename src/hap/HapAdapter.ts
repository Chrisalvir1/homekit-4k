/** Core port only. No HAP library, services or pairing are loaded in Phase 1. */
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
/** Imports HAP and inspects its selected crypto provider. Does not construct accessories or servers. */
export class InspectableHapAdapter implements HapAdapter {
  cryptoProvider: 'NATIVE' | 'PORTABLE' | 'UNAVAILABLE' = 'UNAVAILABLE';
  version?: string;
  get available(): boolean { return this.initialized && this.state === 'LOADED' && this.cryptoProvider !== 'UNAVAILABLE'; }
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
      const hapCrypto = await import('@homebridge/hap-nodejs/dist/lib/util/hapCrypto.js');
      this.cryptoProvider = hapCrypto.getCryptoProviderName();
      this.version = hap.HAPLibraryVersion();
      if (this.cryptoProvider === 'UNAVAILABLE') {
        throw new HomeKit4KError('HAP has no permitted ChaCha20-Poly1305 provider', {
          code: 'HAP_CRYPTO_UNAVAILABLE', component: 'hap', stage: 'crypto-provider' });
      }
      this.capabilities = ['Accessory', 'Service', 'Characteristic', 'CameraController']
        .filter(name => typeof (hap as unknown as Record<string, unknown>)[name] === 'function');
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
    this.capabilities = []; this.initialized = false; this.cryptoProvider = 'UNAVAILABLE'; this.version = undefined; this.state = 'CLOSED';
  }
}
import { HomeKit4KError } from '../errors/errors.ts';
