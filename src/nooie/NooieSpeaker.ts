import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { request as httpRequest, type ClientRequest } from 'node:http';
import type { VimtagTalkUrlProvider } from '../vimtag/VimtagSpeaker.ts';

export interface NooieCameraEntry {
  uuid: string;
  nativeId: string;
  name: string;
  model: string;
  mac?: string;
  version?: string;
  slot: number;
  udpPort: number;
  controlPort: number;
  rtspPath: string;
  rtspUrl: string;
  talkUrl: string;
  online: boolean;
  openStatus?: number;
  wifiLevel?: number;
  localIp?: string;
  speakerMediaEnabled?: boolean;
}

interface NooieRegistryFile {
  updatedAt?: number;
  cameras?: NooieCameraEntry[];
}

export function defaultNooieRegistryPath(): string {
  return join(homedir(), '.config', 'nooie-bridge', 'cameras.json');
}

export async function readNooieRegistry(registryPath = defaultNooieRegistryPath()): Promise<NooieCameraEntry[]> {
  try {
    const raw = await readFile(registryPath, 'utf8');
    const parsed = JSON.parse(raw) as NooieRegistryFile;
    if (!Array.isArray(parsed.cameras)) return [];
    return parsed.cameras.filter(item =>
      Boolean(item && typeof item.uuid === 'string' && typeof item.nativeId === 'string' && Number.isInteger(item.controlPort)));
  } catch {
    return [];
  }
}

export function isNooieCamera(camera: {
  nativeId?: string;
  name?: string;
  info?: { manufacturer?: string; model?: string; serialNumber?: string };
}): boolean {
  const manufacturer = camera.info?.manufacturer?.trim() ?? '';
  const model = camera.info?.model?.trim() ?? '';
  const nativeId = camera.nativeId?.trim() ?? '';
  const name = camera.name?.trim() ?? '';
  if (/^nooie$/iu.test(manufacturer)) return true;
  if (/^ipc\d+[a-z0-9]*-[0-9a-f]{12}$/iu.test(nativeId) || /^nooie-/iu.test(nativeId)) return true;
  return /\b(?:nooie|ipc100d)\b/iu.test(`${manufacturer} ${model} ${name}`);
}

export async function resolveNooieControlEndpoint(
  camera: { nativeId?: string; name?: string; info?: { manufacturer?: string; model?: string; serialNumber?: string } },
  directRtspUrl?: string,
  registryPath = defaultNooieRegistryPath(),
): Promise<{ controlBaseUrl: string; talkUrl: string; entry?: NooieCameraEntry } | undefined> {
  const entries = await readNooieRegistry(registryPath);
  const nativeId = camera.nativeId?.trim();
  const serial = camera.info?.serialNumber?.trim().toLowerCase();
  const rtspPath = (() => {
    if (!directRtspUrl) return undefined;
    try { return new URL(directRtspUrl).pathname.replace(/^\/+/u, ''); } catch { return undefined; }
  })();

  const matched = entries.find(entry =>
    (nativeId && entry.nativeId === nativeId) ||
    (rtspPath && entry.rtspPath === rtspPath) ||
    (serial && entry.mac?.toLowerCase() === serial));

  if (matched) {
    return {
      controlBaseUrl: `http://127.0.0.1:${matched.controlPort}`,
      talkUrl: matched.talkUrl || `nooie://127.0.0.1:${matched.controlPort}/talk`,
      entry: matched,
    };
  }

  if (nativeId === 'ipc100d-20579e54f83a' || rtspPath === 'nooie-ipc100d') {
    return {
      controlBaseUrl: 'http://127.0.0.1:23101',
      talkUrl: 'nooie://127.0.0.1:23101/talk',
    };
  }
  return undefined;
}

export function parseNooieControlOrigin(publisherUrl: string): { hostname: string; port: number } {
  const normalized = publisherUrl.replace(/^nooie:\/\//iu, 'http://');
  const parsed = new URL(normalized);
  const port = Number(parsed.port || '23101');
  if (!parsed.hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid Nooie talkback control endpoint');
  }
  return { hostname: parsed.hostname, port };
}

function httpJsonPost(hostname: string, port: number, path: string, body?: Record<string, unknown>, timeoutMs = 4_000): Promise<{ statusCode: number; body: string }> {
  const payload = body ? Buffer.from(JSON.stringify(body), 'utf8') : Buffer.alloc(0);
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname,
      port,
      path,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(payload.length),
      },
    }, res => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => resolve({ statusCode: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('Nooie HTTP request timed out')); });
    if (payload.length) req.write(payload);
    req.end();
  });
}

function httpGetStatus(hostname: string, port: number, timeoutMs = 3_000): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname, port, path: '/status', method: 'GET' }, res => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => resolve({ statusCode: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('Nooie status check timed out')); });
    req.end();
  });
}

const STREAM_IDLE_CLOSE_MS = 1_200;

/**
 * Streams 16 kHz mono AAC-LC ADTS frames to nooie-proxy's local HTTP /talk/stream endpoint.
 * Lazily opens /talk/stream only when microphone frames arrive so viewing live video never
 * activates speaker half-duplex mode until the user taps the microphone in Apple Home.
 */
export class NooieTalkbackClient {
  private readonly hostname: string;
  private readonly port: number;
  private activeReq?: ClientRequest;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private ready = false;

  constructor(publisherUrl: string, private readonly options?: { onDiagnostic?: (stage: string, message: string) => void; idleCloseMs?: number }) {
    const { hostname, port } = parseNooieControlOrigin(publisherUrl);
    this.hostname = hostname;
    this.port = port;
  }

  async start(): Promise<void> {
    if (this.closed) return;
    const res = await httpGetStatus(this.hostname, this.port);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error(`Nooie talkback control returned HTTP ${res.statusCode}`);
    }
    this.ready = true;
    this.options?.onDiagnostic?.('ready', `nooie-talkback-ready: endpoint=${this.hostname}:${this.port}`);
  }

  sendRtpPacket(_packet: Buffer): boolean {
    return false;
  }

  sendAdtsFrame(frame: Buffer): boolean {
    if (this.closed || !this.ready) return false;
    if (frame.length < 7 || frame[0] !== 0xff || (frame[1]! & 0xf0) !== 0xf0) return false;
    const req = this.ensureStreamRequest();
    if (!req || req.destroyed) return false;
    this.resetIdleTimer();
    try {
      req.write(frame);
      return true;
    } catch {
      return false;
    }
  }

  async stop(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
    const hadActive = Boolean(this.activeReq);
    await this.closeStreamRequest();
    if (hadActive) {
      await httpJsonPost(this.hostname, this.port, '/talk/stop', {}, 2_000).catch(() => undefined);
    }
  }

  private ensureStreamRequest(): ClientRequest | undefined {
    if (this.closed) return undefined;
    if (this.activeReq && !this.activeReq.destroyed && this.activeReq.writable) return this.activeReq;
    const req = httpRequest({
      hostname: this.hostname,
      port: this.port,
      path: '/talk/stream',
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Transfer-Encoding': 'chunked',
      },
    }, res => {
      res.resume();
      res.on('end', () => {
        if (this.activeReq === req) this.activeReq = undefined;
      });
    });
    req.on('error', err => {
      if (this.activeReq === req) this.activeReq = undefined;
      this.options?.onDiagnostic?.('error', `nooie-talkback-stream-error: ${err.message}`);
    });
    req.flushHeaders();
    this.activeReq = req;
    this.options?.onDiagnostic?.('open', 'nooie-talkback-stream-opened');
    return req;
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const delay = this.options?.idleCloseMs ?? STREAM_IDLE_CLOSE_MS;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      void this.closeStreamRequest();
    }, delay);
    this.idleTimer.unref?.();
  }

  private async closeStreamRequest(): Promise<void> {
    const req = this.activeReq;
    this.activeReq = undefined;
    if (!req || req.destroyed) return;
    await new Promise<void>(resolve => {
      const done = () => resolve();
      req.once('close', done);
      req.once('error', done);
      try {
        req.end(() => resolve());
      } catch {
        resolve();
      }
    });
  }
}

export class NooieSpeaker {
  readonly requestTalkUrl: VimtagTalkUrlProvider;
  private liveUsers = 0;
  private activeMedia?: { controller: AbortController; done: Promise<boolean>; req?: ClientRequest };
  private closed = false;

  constructor(
    private readonly resolveTalkUrl: () => Promise<string>,
    private readonly mediaEnabledCheck: () => boolean = () => true,
  ) {
    this.requestTalkUrl = Object.assign(
      async () => ({ publisherUrl: await this.resolveTalkUrl() }),
      {
        acquire: () => {
          this.liveUsers += 1;
          let released = false;
          return {
            ready: this.cancelMedia(),
            release: () => {
              if (released) return;
              released = true;
              this.liveUsers = Math.max(0, this.liveUsers - 1);
            },
          };
        },
      },
    );
  }

  isMediaPlayerEnabled(): boolean {
    return !this.closed && this.mediaEnabledCheck();
  }

  async playMedia(audio: () => Promise<Buffer>, onPlaying: () => void): Promise<boolean> {
    if (this.closed || this.liveUsers > 0 || this.activeMedia) return false;
    const controller = new AbortController();
    const state: { controller: AbortController; done: Promise<boolean>; req?: ClientRequest } = {
      controller,
      done: Promise.resolve(false),
    };
    state.done = this.sendMedia(state, audio, onPlaying);
    this.activeMedia = state;
    try {
      return await state.done;
    } finally {
      if (this.activeMedia === state) this.activeMedia = undefined;
    }
  }

  async stopMedia(): Promise<void> {
    await this.cancelMedia();
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.cancelMedia();
  }

  private async cancelMedia(): Promise<void> {
    const current = this.activeMedia;
    if (!current) return;
    current.controller.abort();
    if (current.req && !current.req.destroyed) {
      current.req.destroy();
    }
    try {
      const talkUrl = await this.resolveTalkUrl();
      const { hostname, port } = parseNooieControlOrigin(talkUrl);
      await httpJsonPost(hostname, port, '/talk/stop', {}, 2_000);
    } catch {
      // Best-effort speaker stop on cancellation.
    }
    await current.done.catch(() => undefined);
  }

  private async sendMedia(
    state: { controller: AbortController; req?: ClientRequest },
    audio: () => Promise<Buffer>,
    onPlaying: () => void,
  ): Promise<boolean> {
    const bytes = await audio();
    if (!bytes.length || state.controller.signal.aborted) return false;
    const talkUrl = await this.resolveTalkUrl();
    if (state.controller.signal.aborted) return false;
    const { hostname, port } = parseNooieControlOrigin(talkUrl);
    const status = await httpGetStatus(hostname, port);
    if (status.statusCode < 200 || status.statusCode >= 300 || state.controller.signal.aborted) return false;

    return await new Promise<boolean>((resolve, reject) => {
      const req = httpRequest({
        hostname,
        port,
        path: '/talk/media',
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(bytes.length),
        },
      }, res => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          if (state.controller.signal.aborted) {
            resolve(false);
            return;
          }
          const code = res.statusCode ?? 0;
          if (code >= 200 && code < 300) {
            resolve(true);
            return;
          }
          reject(new Error(`Nooie media playback failed with HTTP ${code}: ${Buffer.concat(chunks).toString('utf8').slice(0, 160)}`));
        });
      });
      state.req = req;
      req.on('error', err => {
        if (state.controller.signal.aborted) resolve(false);
        else reject(err);
      });
      req.write(bytes, err => {
        if (!err && !state.controller.signal.aborted) onPlaying();
      });
      req.end();
    });
  }
}
