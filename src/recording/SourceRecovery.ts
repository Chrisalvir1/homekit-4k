import { createHash, randomBytes } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { get } from 'node:https';

export function configuredOnvif(yaml: string, name: string): URL | undefined {
  const lines = yaml.split(/\r?\n/);
  const start = lines.indexOf('streams:');
  if (start < 0) return;
  let selected = false;
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!line.startsWith('  ')) break;
    if (line[2] !== ' ') selected = line === '  ' + name + ':';
    if (!selected) continue;
    const raw = /^    - (onvif:\/\/[^\s#]+)/.exec(line)?.[1];
    if (!raw) continue;
    if (!URL.canParse(raw)) return;
    const url = new URL(raw);
    if (isIPv4(url.hostname) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname)
      && url.username && url.password && url.searchParams.get('subtype')) return url;
  }
}

const media = 'http://www.onvif.org/ver10/media/wsdl';
const ws = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-';
function escape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

// Ask for the configured profile only. A camera can issue a new path per connection.
export async function freshRtsp(source: URL, request = fetch): Promise<string | undefined> {
  try {
    const token = source.searchParams.get('subtype');
    if (!token) return;
    const nonce = randomBytes(20);
    const created = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const digest = createHash('sha1').update(nonce).update(created).update(decodeURIComponent(source.password)).digest('base64');
    const body = `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:d="${media}"
      xmlns:w="${ws}wssecurity-secext-1.0.xsd" xmlns:u="${ws}wssecurity-utility-1.0.xsd" xmlns:t="http://www.onvif.org/ver10/schema">
      <s:Header><w:Security s:mustUnderstand="1"><w:UsernameToken>
      <w:Username>${escape(decodeURIComponent(source.username))}</w:Username>
      <w:Password Type="${ws}username-token-profile-1.0#PasswordDigest">${digest}</w:Password>
      <w:Nonce EncodingType="${ws}soap-message-security-1.0#Base64Binary">${nonce.toString('base64')}</w:Nonce>
      <u:Created>${created}</u:Created></w:UsernameToken></w:Security></s:Header>
      <s:Body><d:GetStreamUri><d:StreamSetup><t:Stream>RTP-Unicast</t:Stream>
      <t:Transport><t:Protocol>RTSP</t:Protocol></t:Transport></d:StreamSetup>
      <d:ProfileToken>${escape(token)}</d:ProfileToken></d:GetStreamUri></s:Body></s:Envelope>`;
    const result = await request('http://' + source.host + '/onvif/media_service', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3500), body,
      headers: { 'Content-Type': 'application/soap+xml; charset=utf-8; action="' + media + '/GetStreamUri"' },
    });
    if (!result.ok || !result.body) return;
    let xml = '';
    for await (const chunk of result.body) {
      xml += Buffer.from(chunk).toString();
      if (xml.length > 65536) return;
    }
    const raw = /<(?:[\w.-]+:)?Uri>\s*([^<]+)</.exec(xml)?.[1];
    if (!raw) return;
    const url = new URL(raw.trim().replaceAll('&amp;', '&'));
    if (url.protocol !== 'rtsp:' || url.hostname !== source.hostname) return;
    url.username = source.username;
    url.password = source.password;
    return url.href;
  } catch { return; }
}

export function producerId(name: string): Promise<number | undefined> {
  return new Promise(resolve => {
    const req = get('https://127.0.0.1:2100/api/streams?src=' + encodeURIComponent(name),
      { rejectUnauthorized: false, signal: AbortSignal.timeout(1500) }, res => {
        let data = '';
        res.on('data', chunk => {
          data += chunk;
          if (data.length > 262144) res.destroy();
        });
        res.on('end', () => {
          try {
            const id = JSON.parse(data).producers?.[0]?.id;
            resolve(typeof id === 'number' ? id : undefined);
          } catch { resolve(undefined); }
        });
        res.on('error', () => resolve(undefined));
        res.on('close', () => resolve(undefined));
      });
    req.on('error', () => resolve(undefined));
  });
}

// Keep polling scoped to this session. A change alone is harmless if FFmpeg continues emitting media.
export class ProducerMonitor {
  private previous?: number;
  private pending = false;
  private nextRead = 0;
  private changedAt?: number;

  constructor(private readonly read: () => Promise<number | undefined>) {}

  async poll(now: number, lastByte: number, interval: number): Promise<boolean> {
    if (!this.pending && now >= this.nextRead) {
      this.pending = true;
      this.nextRead = now + interval;
      try {
        const id = await this.read();
        if (id !== undefined) {
          if (this.previous !== undefined && id !== this.previous) this.changedAt = now;
          this.previous = id;
        }
      } catch { /* The existing stall watchdog remains active. */ }
      finally { this.pending = false; }
    }
    if (this.changedAt === undefined) return false;
    if (lastByte > this.changedAt) this.changedAt = undefined;
    return this.changedAt !== undefined && now - lastByte >= 4500;
  }
}
