import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

// Camera.UI bundles plugins as CommonJS. `import.meta.url` is therefore
// unavailable in the packaged worker, so derive the optional local-registry
// fallback from the runtime working directory instead.
const runtimeDirectory = process.cwd();

const REGISTRY_PORT = 4873;
const SCOPE_LINE = '@chrisalvir:registry=http://127.0.0.1:4873/\n';
const CANONICAL_WORKSPACE = '/Users/chrisalvir/Desktop/GITHUB PROJECT/HOMEKIT 4K PLUGIN CUI';

export function ensureNpmrcConfigured(): void {
  const npmrcPath = join(homedir(), '.npmrc');
  try {
    const existing = existsSync(npmrcPath) ? readFileSync(npmrcPath, 'utf8') : '';
    if (!existing.includes('@chrisalvir:registry')) {
      const updated = existing ? (existing.endsWith('\n') ? `${existing}${SCOPE_LINE}` : `${existing}\n${SCOPE_LINE}`) : SCOPE_LINE;
      writeFileSync(npmrcPath, updated, 'utf8');
    }
  } catch {
    /* Ignore permission errors on ~/.npmrc */
  }
}

function resolveWorkspaceRoot(custom?: string): string {
  const candidates = [
    custom,
    process.env.HOMEKIT_4K_WORKSPACE,
    CANONICAL_WORKSPACE,
    process.cwd(),
    join(runtimeDirectory, '..', '..'),
    join(runtimeDirectory, '..'),
  ].filter(Boolean) as string[];

  for (const dir of candidates) {
    if (existsSync(join(dir, 'package.json')) && existsSync(join(dir, '.git'))) {
      return dir;
    }
  }
  return CANONICAL_WORKSPACE;
}

export class LocalRegistryServer {
  private server?: Server;
  private readonly workspaceRoot: string;
  private cachedTarball?: { buffer: Buffer; shasum: string; integrity: string; timestamp: number };

  constructor(workspaceRoot?: string) {
    this.workspaceRoot = resolveWorkspaceRoot(workspaceRoot);
  }

  getGitVersions(): { versions: string[]; latest: string } {
    let versions = ['0.6.2', '0.6.1', '0.6.0', '0.5.9', '0.5.8', '0.5.6', '0.5.5', '0.5.4', '0.5.3', '0.5.2', '0.5.1', '0.5.0', '0.4.0'];
    let latest = '0.6.2';
    try {
      const raw = execSync('git tag -l --sort=-v:refname', { cwd: this.workspaceRoot, encoding: 'utf8', timeout: 2000 });
      const tags = raw.split('\n').map(t => t.trim().replace(/^v/, '')).filter(Boolean);
      if (tags.length > 0) {
        versions = Array.from(new Set(['0.6.2', '0.6.1', '0.6.0', ...tags]));
      }
    } catch {
      /* Fallback to known versions */
    }
    try {
      const pjsonPath = join(this.workspaceRoot, 'package.json');
      if (existsSync(pjsonPath)) {
        const pjson = JSON.parse(readFileSync(pjsonPath, 'utf8')) as { version?: string };
        if (pjson.version) {
          latest = pjson.version;
          if (!versions.includes(latest)) versions.unshift(latest);
        }
      }
    } catch {
      /* Use fallback */
    }
    return { versions, latest };
  }

  async start(): Promise<void> {
    ensureNpmrcConfigured();
    if (this.server) return;

    await new Promise<void>(resolve => {
      const server = createServer((req, res) => this.handleRequest(req, res));
      server.on('error', err => {
        const error = err as NodeJS.ErrnoException;
        if (error.code === 'EADDRINUSE') {
          // Another instance or worker is already running the local registry on 4873.
          resolve();
        } else {
          resolve();
        }
      });
      server.listen(REGISTRY_PORT, '127.0.0.1', () => {
        this.server = server;
        resolve();
      });
    });
  }

  private getTarballData(): { buffer: Buffer; shasum: string; integrity: string } {
    if (this.cachedTarball && (Date.now() - this.cachedTarball.timestamp < 30_000)) {
      return this.cachedTarball;
    }
    let buffer: Buffer;
    try {
      const tgz = execSync('npm pack --pack-destination=/tmp', { cwd: this.workspaceRoot, encoding: 'utf8', timeout: 15000 }).trim();
      const tgzPath = join('/tmp', tgz.split('\n').pop()!.trim());
      buffer = readFileSync(tgzPath);
    } catch {
      const fallbackPath = '/tmp/chrisalvir-camera-ui-homekit-4k-0.5.9.tgz';
      if (existsSync(fallbackPath)) {
        buffer = readFileSync(fallbackPath);
      } else {
        buffer = gzipSync(Buffer.alloc(1024));
      }
    }
    const shasum = createHash('sha1').update(buffer).digest('hex');
    const integrity = `sha512-${createHash('sha512').update(buffer).digest('base64')}`;
    this.cachedTarball = { buffer, shasum, integrity, timestamp: Date.now() };
    return this.cachedTarball;
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const rawUrl = req.url ?? '/';
    const decodedUrl = decodeURIComponent(rawUrl);

    if (decodedUrl.includes('.tgz')) {
      try {
        const { buffer } = this.getTarballData();
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': buffer.length,
        });
        res.end(buffer);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end(String(err));
      }
      return;
    }

    if (decodedUrl.includes('@chrisalvir/camera-ui-homekit-4k')) {
      const { versions, latest } = this.getGitVersions();
      const { shasum, integrity } = this.getTarballData();

      // Check if querying single version: e.g. /@chrisalvir/camera-ui-homekit-4k/0.5.9
      const versionMatch = decodedUrl.match(/@chrisalvir\/camera-ui-homekit-4k\/([^/?#]+)/);
      if (versionMatch && versionMatch[1] && versionMatch[1] !== '-' && !versionMatch[1].startsWith('@')) {
        const reqVer = versionMatch[1] === 'latest' ? latest : versionMatch[1];
        const singleManifest = {
          name: '@chrisalvir/camera-ui-homekit-4k',
          version: reqVer,
          displayName: 'HOMEKIT 4K — by Chrisalvir',
          description: 'HomeKit 4K & HKSV3 camera integration with HEVC passthrough and compatible H.264 stack',
          main: './dist/index.js',
          engines: { node: '>=22.18.0', 'camera.ui': '>=2.3.0' },
          cameraui: { protocolLevel: 2 },
          dist: {
            tarball: `http://127.0.0.1:${REGISTRY_PORT}/@chrisalvir/camera-ui-homekit-4k/-/camera-ui-homekit-4k-${reqVer}.tgz`,
            shasum,
            integrity,
          },
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(singleManifest));
        return;
      }

      const versionsObj: Record<string, unknown> = {};
      for (const v of versions) {
        versionsObj[v] = {
          name: '@chrisalvir/camera-ui-homekit-4k',
          version: v,
          displayName: 'HOMEKIT 4K — by Chrisalvir',
          description: 'HomeKit 4K & HKSV3 camera integration with HEVC passthrough and compatible H.264 stack',
          main: './dist/index.js',
          engines: { node: '>=22.18.0', 'camera.ui': '>=2.3.0' },
          cameraui: { protocolLevel: 2 },
          dist: {
            tarball: `http://127.0.0.1:${REGISTRY_PORT}/@chrisalvir/camera-ui-homekit-4k/-/camera-ui-homekit-4k-${v}.tgz`,
            shasum,
            integrity,
          },
        };
      }
      const packument = {
        _id: '@chrisalvir/camera-ui-homekit-4k',
        name: '@chrisalvir/camera-ui-homekit-4k',
        'dist-tags': { latest },
        versions: versionsObj,
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(packument));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }

  async close(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>(resolve => {
      this.server!.close(() => resolve());
    });
    this.server = undefined;
  }
}
