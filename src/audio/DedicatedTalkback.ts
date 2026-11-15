import { Go2RtcBackchannelClient, type BackchannelTrackInfo } from './Go2RtcBackchannelClient.ts';

export function dedicatedTalkbackUrl(cameraId: string, config?: string): string | undefined {
  if (!config) return undefined;
  const routes: unknown = JSON.parse(config);
  if (!routes || typeof routes !== 'object' || Array.isArray(routes)) throw new Error('Expected a map of camera IDs to local go2rtc RTSP URLs');
  if (!Object.hasOwn(routes, cameraId)) return undefined;
  const value = (routes as Record<string, unknown>)[cameraId];
  if (typeof value !== 'string') throw new Error('Expected a local go2rtc RTSP URL');
  const url = new URL(value);
  if (url.protocol !== 'rtsp:' || url.hostname !== '127.0.0.1' || url.username || url.password ||
      !/^\/[A-Za-z0-9_-]+$/.test(url.pathname) || url.search || url.hash) {
    throw new Error('Use rtsp://127.0.0.1:<port>/<alias> without credentials or query parameters');
  }
  url.search = 'backchannel=1';
  return url.href;
}

export function supportsDedicatedTalkback(track: BackchannelTrackInfo): boolean {
  return track.codec === 'opus' ? track.clockRate === 48_000 : track.clockRate === 8_000 && track.channels === 1;
}

export async function verifyDedicatedTalkback(url: string): Promise<boolean> {
  const client = new Go2RtcBackchannelClient(url, { connectTimeoutMs: 1_500 });
  try {
    const track = await client.start();
    return !!track && supportsDedicatedTalkback(track);
  } finally {
    await client.stop();
  }
}
