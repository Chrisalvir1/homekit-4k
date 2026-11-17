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
      !/^\/[A-Za-z0-9_-]+$/.test(url.pathname) || (url.search && url.search !== '?backchannel=pcma') || url.hash) {
    throw new Error('Use a loopback RTSP alias without credentials, optionally with ?backchannel=pcma');
  }
  if (!url.search) url.search = 'backchannel=1';
  return url.href;
}

export function supportsDedicatedTalkback(track: BackchannelTrackInfo): boolean {
  return track.codec === 'opus' ? track.clockRate === 48_000 : (track.clockRate === 8_000 || track.clockRate === 16_000) && track.channels === 1;
}

export async function verifyDedicatedTalkback(url: string): Promise<boolean> {
  const client = new Go2RtcBackchannelClient(url, { connectTimeoutMs: 1_500, acceptTrack: supportsDedicatedTalkback });
  try {
    const track = await client.start();
    return !!track;
  } finally {
    await client.stop();
  }
}

/** Camera.UI accepts an explicit codec list. Upstream go2rtc uses an enable flag. */
export async function discoverDedicatedTalkback(candidate: string): Promise<string | undefined> {
  const alternate = new URL(candidate);
  if (alternate.protocol !== 'rtsp:' || !alternate.searchParams.has('backchannel')) return undefined;
  const mode = alternate.searchParams.get('backchannel');
  alternate.searchParams.set('backchannel', mode === '1' ? 'opus,pcma,pcmu' : '1');
  const pcma = new URL(candidate);
  pcma.searchParams.set('backchannel', 'pcma');
  for (const url of new Set([candidate, alternate.href, pcma.href])) {
    if (await verifyDedicatedTalkback(url).catch(() => false)) return url;
  }
  return undefined;
}
