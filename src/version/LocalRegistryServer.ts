import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, renameSync, rmSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

// Keep this port independent from the old in-worker registry (4873). Camera.UI
// stops a plugin worker before it downloads that plugin's update.
const REGISTRY_PORT = 4874;
const SCOPE = '@chrisalvir';
const SCOPE_LINE = `${SCOPE}:registry=http://127.0.0.1:${REGISTRY_PORT}/`;
const CANONICAL_WORKSPACE = '/Users/chrisalvir/Desktop/GITHUB PROJECT/HOMEKIT 4K PLUGIN CUI';
const ARCHIVE_NAME = 'camera-ui-homekit-4k.tgz';
const PACKUMENT_NAME = 'packument.json';
const LEASE_NAME = 'registry.lease';
const REGISTRY_DAEMON = String.raw`
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.HOMEKIT4K_REGISTRY_DIR;
const port = Number(process.env.HOMEKIT4K_REGISTRY_PORT);
const lease = path.join(dir, 'registry.lease');
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url || '/');
  if (url === '/_homekit4k/health') { res.writeHead(200, {'content-type':'text/plain'}); res.end('ok'); return; }
  if (url.includes('.tgz')) {
    try { const data = fs.readFileSync(path.join(dir, 'camera-ui-homekit-4k.tgz')); res.writeHead(200, {'content-type':'application/octet-stream','content-length':data.length}); res.end(data); }
    catch (e) { res.writeHead(503); res.end('Package archive unavailable'); }
    return;
  }
  if (url.includes('@chrisalvir/camera-ui-homekit-4k')) {
    try { const data = fs.readFileSync(path.join(dir, 'packument.json')); res.writeHead(200, {'content-type':'application/json','content-length':data.length}); res.end(data); }
    catch (e) { res.writeHead(503); res.end('Package metadata unavailable'); }
    return;
  }
  res.writeHead(404, {'content-type':'application/json'}); res.end(JSON.stringify({error:'Not found'}));
});
server.on('error', () => process.exit(0));
server.listen(port, '127.0.0.1');
const timer = setInterval(() => {
  try { if (Date.now() - fs.statSync(lease).mtimeMs > 5 * 60 * 1000) { clearInterval(timer); server.close(() => process.exit(0)); } }
  catch { clearInterval(timer); server.close(() => process.exit(0)); }
}, 15_000);
`;

function resolveWorkspaceRoot(): string {
  const candidates = [process.env.HOMEKIT_4K_WORKSPACE, CANONICAL_WORKSPACE, process.cwd(), join(process.cwd(), '..', '..')].filter(Boolean) as string[];
  return candidates.find(dir => existsSync(join(dir, 'package.json')) && existsSync(join(dir, '.git'))) ?? CANONICAL_WORKSPACE;
}

function configureNpmrc(): void {
  const npmrcPath = join(homedir(), '.npmrc');
  try {
    const existing = existsSync(npmrcPath) ? readFileSync(npmrcPath, 'utf8') : '';
    const lines = existing.split(/\r?\n/u).filter(line => !/^@chrisalvir:registry=/u.test(line));
    lines.push(SCOPE_LINE);
    writeFileSync(npmrcPath, `${lines.filter((line, index, all) => line || index < all.length - 1).join('\n')}\n`, 'utf8');
  } catch { /* A read-only host can still use the direct bundle installation path. */ }
}

export class LocalRegistryServer {
  private heartbeat?: NodeJS.Timeout;
  private readonly workspaceRoot = resolveWorkspaceRoot();
  private readonly dataDir: string;
  private readonly archivePath: string;

  constructor(storagePath: string) {
    this.dataDir = join(storagePath, 'update-registry');
    this.archivePath = join(this.dataDir, ARCHIVE_NAME);
  }

  async start(): Promise<void> {
    mkdirSync(this.dataDir, { recursive: true });
    configureNpmrc();
    const packageJson = JSON.parse(readFileSync(join(this.workspaceRoot, 'package.json'), 'utf8')) as { name: string; version: string; displayName?: string; description?: string; main?: string; engines?: Record<string, string>; cameraui?: Record<string, unknown> };
    const archivePath = this.createPackageArchive(packageJson.version);
    const archive = readFileSync(archivePath);
    const shasum = createHash('sha1').update(archive).digest('hex');
    const integrity = `sha512-${createHash('sha512').update(archive).digest('base64')}`;
    const tarball = `http://127.0.0.1:${REGISTRY_PORT}/@chrisalvir/camera-ui-homekit-4k/-/camera-ui-homekit-4k-${packageJson.version}.tgz`;
    const manifest = {
      name: packageJson.name,
      version: packageJson.version,
      displayName: packageJson.displayName,
      description: packageJson.description,
      main: packageJson.main,
      engines: packageJson.engines,
      cameraui: packageJson.cameraui,
      dist: { tarball, shasum, integrity },
    };
    const packument = { _id: packageJson.name, name: packageJson.name, 'dist-tags': { latest: packageJson.version }, versions: { [packageJson.version]: manifest } };
    const nextMetadata = join(this.dataDir, `${PACKUMENT_NAME}.next`);
    writeFileSync(nextMetadata, JSON.stringify(packument));
    renameSync(nextMetadata, join(this.dataDir, PACKUMENT_NAME));
    writeFileSync(join(this.dataDir, LEASE_NAME), String(Date.now()));

    if (!(await this.isDaemonAvailable())) {
      const child = spawn(process.execPath, ['-e', REGISTRY_DAEMON], {
        detached: true,
        stdio: 'ignore',
        env: { ...process.env, HOMEKIT4K_REGISTRY_DIR: this.dataDir, HOMEKIT4K_REGISTRY_PORT: String(REGISTRY_PORT) },
      });
      child.unref();
      await this.waitForDaemon();
    }
    this.heartbeat = setInterval(() => {
      try { writeFileSync(join(this.dataDir, LEASE_NAME), String(Date.now())); } catch { /* daemon will expire if storage vanishes */ }
    }, 15_000);
    this.heartbeat.unref();
  }

  async close(): Promise<void> {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    // The daemon intentionally outlives this worker while Camera.UI replaces it.
    // It exits five minutes after the last worker lease expires.
  }

  private async isDaemonAvailable(): Promise<boolean> {
    try { return (await fetch(`http://127.0.0.1:${REGISTRY_PORT}/_homekit4k/health`)).ok; } catch { return false; }
  }

  private async waitForDaemon(): Promise<void> {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (await this.isDaemonAvailable()) return;
      await delay(100);
    }
    throw new Error('Local update registry daemon did not start on loopback');
  }

  private createPackageArchive(_version: string): string {
    const packageJson = JSON.parse(readFileSync(join(this.workspaceRoot, 'package.json'), 'utf8')) as { files?: string[] };
    const staging = mkdtempSync(join(tmpdir(), 'homekit4k-package-'));
    const packageDir = join(staging, 'package');
    mkdirSync(packageDir);
    const nextArchive = `${this.archivePath}.next`;
    try {
      cpSync(join(this.workspaceRoot, 'package.json'), join(packageDir, 'package.json'));
      for (const entry of packageJson.files ?? []) {
        const source = join(this.workspaceRoot, entry);
        if (!existsSync(source)) throw new Error(`Package file is missing: ${entry}`);
        if (entry === 'docs') {
          const trackedDocs = execFileSync('git', ['ls-files', '-z', '--', 'docs'], { cwd: this.workspaceRoot }).toString().split('\0').filter(Boolean);
          for (const doc of trackedDocs) {
            const target = join(packageDir, doc);
            mkdirSync(join(target, '..'), { recursive: true });
            cpSync(join(this.workspaceRoot, doc), target, { dereference: true });
          }
          continue;
        }
        cpSync(source, join(packageDir, entry), { recursive: true, dereference: true });
      }
      execFileSync('tar', ['-czf', nextArchive, '-C', staging, 'package'], { stdio: 'ignore', timeout: 30_000 });
      const bytes = readFileSync(nextArchive);
      if (bytes.length < 1024 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw new Error('Package archive failed gzip validation');
      rmSync(this.archivePath, { force: true });
      renameSync(nextArchive, this.archivePath);
      return this.archivePath;
    } finally {
      rmSync(staging, { recursive: true, force: true });
      rmSync(nextArchive, { force: true });
    }
  }
}
