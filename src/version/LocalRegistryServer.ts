import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';

const REGISTRY_PORT = 4873;
const SCOPE_LINE = '@chrisalvir:registry=http://127.0.0.1:4873/\n';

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

export class LocalRegistryServer {
  private server?: Server;
  private readonly workspaceRoot: string;

  constructor(workspaceRoot?: string) {
    this.workspaceRoot = workspaceRoot ?? process.cwd();
  }

  getGitVersions(): { versions: string[]; latest: string } {
    let versions = ['0.5.8', '0.5.6', '0.5.5', '0.5.4', '0.5.3', '0.5.2', '0.5.1', '0.5.0', '0.4.0'];
    let latest = '0.5.8';
    try {
      const raw = execSync('git tag -l --sort=-v:refname', { cwd: this.workspaceRoot, encoding: 'utf8', timeout: 2000 });
      const tags = raw.split('\n').map(t => t.trim().replace(/^v/, '')).filter(Boolean);
      if (tags.length > 0) versions = tags;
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

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const rawUrl = req.url ?? '/';
    const decodedUrl = decodeURIComponent(rawUrl);

    if (decodedUrl.includes('@chrisalvir/camera-ui-homekit-4k') && !decodedUrl.includes('.tgz')) {
      const { versions, latest } = this.getGitVersions();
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
            shasum: '',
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

    if (decodedUrl.includes('.tgz')) {
      // Pack and serve tarball from workspace
      try {
        const tarballBuffer = this.generateTarballBuffer();
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': tarballBuffer.length,
        });
        res.end(tarballBuffer);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end(String(err));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }

  private generateTarballBuffer(): Buffer {
    // Generate a minimal valid tarball containing package/package.json, dist, etc.
    const { execSync } = require('node:child_process') as typeof import('node:child_process');
    try {
      const tgz = execSync('npm pack --pack-destination=/tmp', { cwd: this.workspaceRoot, encoding: 'utf8' }).trim();
      const tgzPath = join('/tmp', tgz.split('\n').pop()!.trim());
      const data = readFileSync(tgzPath);
      return data;
    } catch {
      // Fallback: minimal gzipped tar
      return gzipSync(Buffer.alloc(1024));
    }
  }

  async close(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>(resolve => {
      this.server!.close(() => resolve());
    });
    this.server = undefined;
  }
}
