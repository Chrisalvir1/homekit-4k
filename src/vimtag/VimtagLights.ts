import type { CameraDevice } from '@camera.ui/sdk';
import { VimtagMipcClient, type VimtagDevice } from './VimtagClient.ts';

export function isVimtag(camera: CameraDevice): boolean {
  return /\bvimtag\b/i.test(`${camera.info?.manufacturer ?? ''} ${camera.name}`);
}

export const BUILTIN_VIMTAG_ID_MAP: Readonly<Record<string, string>> = {
  '25237d2a-48ae-4f77-9cb9-c26608d58128': '1jfiegbshjmna', // VIMTAG GYM
  'c47abc56-42a1-47d5-9c99-fafa2bba5193': '1jfiegbsdipka', // JARDIN-VIMTAG
  'af880e8a-1ef3-4545-a0c8-9877d8bca4f3': '1jfiegbsbxrtq', // SALA-VIMTAG
  'ffd37848-ae95-403b-87f5-3fff4afe8334': '1jfiegbsdipjq', // VIMTAG COCHERA
  'c0abed4c-0a46-4331-b480-32aa614973f8': '1jfiegbsbxruq', // VIMTAG OFICINA
  '5715a9d4-fc49-4417-b477-c3159472ca29': '1jfiegbshjk3a', // VIMTAG RECAMARA
};

export function vimtagAlias(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/\bvimtag\b/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function matchVimtagCamera(camera: CameraDevice, devices: ReadonlyArray<Pick<VimtagDevice, 'id' | 'name'>>,
  override?: string, allowAlias = false): { id: string; match: 'override' | 'serial' | 'alias' } | undefined {
  const explicitAlias = /^alias:(.+)$/i.exec(override?.trim() ?? '')?.[1];
  if (explicitAlias) {
    const alias = vimtagAlias(explicitAlias);
    const names = alias ? devices.filter(device => vimtagAlias(device.name) === alias) : [];
    return names.length === 1 ? { id: names[0]!.id, match: 'override' } : undefined;
  }
  const normalizeSerial = (value: string) => value.trim().replace(/^vimtag:/i, '').toLowerCase();
  const ids = (override ? [override] : [camera.nativeId, camera.info?.serialNumber])
    .flatMap(value => value?.trim() ? [normalizeSerial(value)] : []);
  const exact = devices.filter(device => ids.includes(normalizeSerial(device.id)));
  if (exact.length === 1) return { id: exact[0]!.id, match: override ? 'override' : 'serial' };
  if (override || exact.length || !allowAlias || !isVimtag(camera)) return undefined;
  const alias = vimtagAlias(camera.name);
  if (!alias) return undefined;
  const names = devices.filter(device => vimtagAlias(device.name) === alias);
  return names.length === 1 ? { id: names[0]!.id, match: 'alias' } : undefined;
}

export interface VimtagCameraFeatures {
  enabled?: boolean;
  privacyEnabled?: boolean;
  sirenSupported?: boolean;
  speakerConfigured?: boolean;
  match: 'override' | 'serial' | 'alias';
  requestTalkUrl?: () => Promise<{ protocol: string; endpoint: string; publisherUrl: string }>;
  read?: () => Promise<boolean>;
  write?: (value: boolean) => Promise<void>;
  readPrivacy?: () => Promise<boolean>;
  writePrivacy?: (value: boolean) => Promise<void>;
  writeSiren?: (value: boolean) => Promise<void>;
}

export class VimtagLights {
  private account?: { username: string; password: string;
    pending: Promise<{ client: VimtagMipcClient; devices: VimtagDevice[] }> };

  constructor(private readonly credentials: () => { username: string; password: string } | undefined,
    private readonly cameraMap?: () => string | undefined) {}

  private cameraOverride(cameraId: string): string | undefined {
    const config = this.cameraMap?.()?.trim();
    if (!config) return undefined;
    const map: unknown = JSON.parse(config);
    if (!map || typeof map !== 'object' || Array.isArray(map) || !Object.hasOwn(map, cameraId)) return undefined;
    const serial = (map as Record<string, unknown>)[cameraId];
    return typeof serial === 'string' && serial.trim() ? serial : undefined;
  }

  private async clientFor(camera: CameraDevice, allowAlias: boolean) {
    const override = this.cameraOverride(camera.id) ?? BUILTIN_VIMTAG_ID_MAP[camera.id];
    const credentials = this.credentials();
    if (!credentials || !(override || camera.nativeId || camera.info?.serialNumber || allowAlias)) return undefined;
    if (this.account?.username !== credentials.username || this.account.password !== credentials.password) {
      const client = new VimtagMipcClient(credentials.username, credentials.password);
      const pending = client.loginAndList().then(devices => ({
        client, devices,
      }));
      this.account = { ...credentials, pending };
      void pending.catch(() => { if (this.account?.pending === pending) this.account = undefined; });
    }
    const account = this.account;
    const { client, devices } = await account.pending;
    const linked = matchVimtagCamera(camera, devices, override, allowAlias);
    if (!linked) return undefined;
    return { client, ...linked, invalidate: () => {
      if (this.account === account) this.account = undefined;
    } };
  }

  async forCamera(camera: CameraDevice, allowAlias = true): Promise<VimtagCameraFeatures | undefined> {
    if (/\bring\b/i.test(`${camera.info?.manufacturer ?? ''} ${camera.name}`)) return undefined;
    const active = await this.clientFor(camera, allowAlias);
    if (!active) {
      if (isVimtag(camera) || this.cameraOverride(camera.id)) throw new Error('Vimtag account or matching camera serial unavailable');
      return undefined;
    }
    const { client, id, match } = active;
    const [enabled, privacyEnabled, sirenSupported, speakerConfigured] = await Promise.all([
      client.getWhiteLight(id),
      client.getSleepMode(id).catch(() => undefined),
      client.isSirenSupported(id).catch(() => false),
      client.hasSpeakerConfiguration(id).catch(() => undefined),
    ]);
    const withSession = async <T>(run: (active: VimtagMipcClient, serial: string) => Promise<T>) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const active = await this.clientFor(camera, allowAlias);
        if (!active || active.id !== id) throw new Error('Vimtag camera mapping changed; restart the plugin');
        try {
          return await run(active.client, active.id);
        } catch (error) {
          active.invalidate();
          if (attempt === 1) throw error;
        }
      }
      throw new Error('Vimtag session retry exhausted');
    };
    const requestTalkUrl = speakerConfigured !== false
      ? () => withSession((active, serial) => active.requestTalkStream(serial))
      : undefined;

    let privacyFields: Pick<VimtagCameraFeatures, 'privacyEnabled' | 'readPrivacy' | 'writePrivacy'> = {};
    if (privacyEnabled !== undefined) {
      let cachedPrivacy = privacyEnabled;
      let privacyCacheTime = Date.now();
      let privacyWrites: Promise<unknown> = Promise.resolve();
      privacyFields = {
        privacyEnabled,
        readPrivacy: async () => {
          await privacyWrites;
          if (Date.now() - privacyCacheTime < 10_000) return cachedPrivacy;
          const value = await withSession((active, serial) => active.getSleepMode(serial));
          if (value === undefined) throw new Error('Vimtag privacy mode is unavailable');
          cachedPrivacy = value;
          privacyCacheTime = Date.now();
          return value;
        },
        writePrivacy: async (value: boolean) => {
          cachedPrivacy = value;
          privacyCacheTime = Date.now();
          const result = privacyWrites.then(() => withSession((active, serial) => active.setSleepMode(serial, value)));
          privacyWrites = result.catch(() => undefined);
          await result;
          cachedPrivacy = value;
          privacyCacheTime = Date.now();
        },
      };
    }

    let sirenFields: Pick<VimtagCameraFeatures, 'sirenSupported' | 'writeSiren'> = {};
    if (sirenSupported) {
      let sirenWrites: Promise<unknown> = Promise.resolve();
      sirenFields = {
        sirenSupported: true,
        writeSiren: async (value: boolean) => {
          const result = sirenWrites.then(() => withSession((active, serial) => active.setSiren(serial, value)));
          sirenWrites = result.catch(() => undefined);
          await result;
        },
      };
    }

    if (enabled === undefined) return { speakerConfigured, match, ...privacyFields, ...sirenFields, ...(requestTalkUrl ? { requestTalkUrl } : {}) };

    let cachedValue = enabled;
    let cacheTime = Date.now();
    const CACHE_TTL_MS = 10_000;

    let writes: Promise<unknown> = Promise.resolve();
    return {
      enabled, speakerConfigured, match, ...privacyFields, ...sirenFields, ...(requestTalkUrl ? { requestTalkUrl } : {}),
      read: async () => {
        await writes;
        if (Date.now() - cacheTime < CACHE_TTL_MS) return cachedValue;
        const value = await withSession((active, serial) => active.getWhiteLight(serial));
        if (value === undefined) throw new Error('Vimtag light is unavailable');
        cachedValue = value;
        cacheTime = Date.now();
        return value;
      },
      write: async (value: boolean) => {
        cachedValue = value;
        cacheTime = Date.now();
        const result = writes.then(() => withSession((active, serial) => active.setWhiteLight(serial, value)));
        writes = result.catch(() => undefined);
        await result;
        cachedValue = value;
        cacheTime = Date.now();
      },
    };
  }
}
