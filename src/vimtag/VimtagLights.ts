import type { CameraDevice } from '@camera.ui/sdk';
import { VimtagMipcClient } from './VimtagClient.ts';

export function isVimtag(camera: CameraDevice): boolean {
  return /\bvimtag\b/i.test(`${camera.info?.manufacturer ?? ''} ${camera.name}`);
}

export class VimtagLights {
  private account?: { username: string; password: string;
    pending: Promise<{ client: VimtagMipcClient; serials: Map<string, string> }> };

  constructor(private readonly credentials: () => { username: string; password: string } | undefined) {}

  private async clientFor(camera: CameraDevice) {
    const serialsToMatch = [camera.nativeId, camera.info?.serialNumber]
      .flatMap(value => value ? [value.trim().replace(/^vimtag:/i, '').toLowerCase()] : []);
    if (!serialsToMatch.length) throw new Error('Vimtag camera has no device ID');
    const credentials = this.credentials();
    if (!credentials) throw new Error('Vimtag credentials are missing');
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
    if (!id) throw new Error('Vimtag camera ID is absent from the account');
    return { client, id, invalidate: () => {
      if (this.account === account) this.account = undefined;
    } };
  }

  async forCamera(camera: CameraDevice) {
    if (!isVimtag(camera)) return undefined;
    const { client, id } = await this.clientFor(camera);
    const [enabled, speakerConfigured] = await Promise.all([
      client.getWhiteLight(id),
      client.hasSpeakerConfiguration(id).catch(() => undefined),
    ]);
    if (enabled === undefined) return { speakerConfigured };
    const withSession = async <T>(run: (active: VimtagMipcClient, serial: string) => Promise<T>) => {
      const active = await this.clientFor(camera);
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
