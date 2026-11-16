import type { CameraDevice } from '@camera.ui/sdk';
import { VimtagMipcClient, type VimtagDevice } from './VimtagClient.ts';

export function isVimtag(camera: CameraDevice): boolean {
  return /\bvimtag\b/i.test(`${camera.info?.manufacturer ?? ''} ${camera.name}`);
}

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
    const override = this.cameraOverride(camera.id);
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

  async forCamera(camera: CameraDevice, allowAlias = false) {
    if (/\bring\b/i.test(`${camera.info?.manufacturer ?? ''} ${camera.name}`)) return undefined;
    const active = await this.clientFor(camera, allowAlias);
    if (!active) {
      if (isVimtag(camera) || this.cameraOverride(camera.id)) throw new Error('Vimtag account or matching camera serial unavailable');
      return undefined;
    }
    const { client, id, match } = active;
    const [enabled, speakerConfigured] = await Promise.all([
      client.getWhiteLight(id),
      client.hasSpeakerConfiguration(id).catch(() => undefined),
    ]);
    if (enabled === undefined) return { speakerConfigured, match };
    const withSession = async <T>(run: (active: VimtagMipcClient, serial: string) => Promise<T>) => {
      const active = await this.clientFor(camera, allowAlias);
      if (!active || active.id !== id) throw new Error('Vimtag camera mapping changed; restart the plugin');
      try { return await run(active.client, active.id); }
      catch (error) { active.invalidate(); throw error; }
    };

    let writes: Promise<unknown> = Promise.resolve();
    return {
      enabled, speakerConfigured, match,
      read: async () => {
        await writes;
        const value = await withSession((active, serial) => active.getWhiteLight(serial));
        if (value === undefined) throw new Error('Vimtag light is unavailable');
        return value;
      },
      write: async (value: boolean) => {
        const result = writes.then(() => withSession((active, serial) => active.setWhiteLight(serial, value)));
        writes = result.catch(() => undefined);
        await result;
      },
    };
  }
}
