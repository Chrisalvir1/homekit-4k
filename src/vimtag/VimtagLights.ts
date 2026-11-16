import type { CameraDevice } from '@camera.ui/sdk';
import { VimtagMipcClient } from './VimtagClient.ts';

export function isVimtag(camera: CameraDevice): boolean {
  return /\bvimtag\b/i.test(`${camera.info?.manufacturer ?? ''} ${camera.name}`);
}

export class VimtagLights {
  private account?: { username: string; password: string;
    pending: Promise<{ client: VimtagMipcClient; serials: Map<string, string> }> };

  constructor(private readonly credentials: () => { username: string; password: string } | undefined,
    private readonly cameraMap?: () => string | undefined) {}

  private serialOverride(cameraId: string): string | undefined {
    const config = this.cameraMap?.()?.trim();
    if (!config) return undefined;
    const map: unknown = JSON.parse(config);
    if (!map || typeof map !== 'object' || Array.isArray(map) || !Object.hasOwn(map, cameraId)) return undefined;
    const serial = (map as Record<string, unknown>)[cameraId];
    return typeof serial === 'string' && serial.trim() ? serial : undefined;
  }

  private async clientFor(camera: CameraDevice) {
    const override = this.serialOverride(camera.id);
    const serialsToMatch = (override ? [override] : [camera.nativeId, camera.info?.serialNumber])
      .flatMap(value => value?.trim() ? [value.trim().replace(/^vimtag:/i, '').toLowerCase()] : []);
    const credentials = this.credentials();
    if (!credentials || !serialsToMatch.length) return undefined;
    if (this.account?.username !== credentials.username || this.account.password !== credentials.password) {
      const client = new VimtagMipcClient(credentials.username, credentials.password);
      const pending = client.loginAndList().then(devices => ({
        client, serials: new Map(devices.map(device => [device.id.toLowerCase(), device.id])),
      }));
      this.account = { ...credentials, pending };
      void pending.catch(() => { if (this.account?.pending === pending) this.account = undefined; });
    }
    const account = this.account;
    const { client, serials } = await account.pending;
    const id = serialsToMatch.map(serial => serials.get(serial)).find(value => value !== undefined);
    if (!id) return undefined;
    return { client, id, invalidate: () => {
      if (this.account === account) this.account = undefined;
    } };
  }

  async forCamera(camera: CameraDevice) {
    if (/\bring\b/i.test(`${camera.info?.manufacturer ?? ''} ${camera.name}`)) return undefined;
    const active = await this.clientFor(camera);
    if (!active) {
      if (isVimtag(camera) || this.serialOverride(camera.id)) throw new Error('Vimtag account or matching camera serial unavailable');
      return undefined;
    }
    const { client, id } = active;
    const [enabled, speakerConfigured] = await Promise.all([
      client.getWhiteLight(id),
      client.hasSpeakerConfiguration(id).catch(() => undefined),
    ]);
    if (enabled === undefined) return { speakerConfigured };
    const withSession = async <T>(run: (active: VimtagMipcClient, serial: string) => Promise<T>) => {
      const active = await this.clientFor(camera);
      if (!active || active.id !== id) throw new Error('Vimtag camera mapping changed; restart the plugin');
      try { return await run(active.client, active.id); }
      catch (error) { active.invalidate(); throw error; }
    };

    let writes: Promise<unknown> = Promise.resolve();
    return {
      enabled, speakerConfigured,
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
