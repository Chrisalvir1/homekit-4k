import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { inspectH264AudioRuntime, type H264AudioRuntime } from './AudioRuntime.ts';

const version = '7.1.0';
const packages = {
  arm64: 'wSBggj0TbNB352Q5r4MlgEvbUCl1K1FcqWgaD4FEIuQUy+fMqt3MG8nowAXiLT+0VxfZ3bNxO/s1ZaoXL/5wUQ==',
  x64: 'EWD4nCrrMMwQMEqOnJCiN7DFhGNPwJFCm9cvFg86PRqeuxpxVKryyuObqNzTUWiFgVJLTnxbEPM+HEYV2rNFNw==',
};
const pending = new Map<string, Promise<H264AudioRuntime>>();

export async function resolveH264AudioRuntime(storagePath: string, onFallbackError: (error: unknown) => void): Promise<H264AudioRuntime> {
  const primary = await inspectH264AudioRuntime();
  if (primary.aacEld || process.platform !== 'darwin') return primary;

  const arch = process.arch;
  if (arch !== 'arm64' && arch !== 'x64') return primary;
  let result = pending.get(storagePath);
  if (!result) {
    result = installMacRuntime(storagePath, arch);
    pending.set(storagePath, result);
    void result.catch(() => {
      setTimeout(() => pending.delete(storagePath), 60_000).unref();
    });
  }
  try { return await result; }
  catch (error) {
    onFallbackError(error);
    return primary;
  }
}

async function installMacRuntime(storagePath: string, arch: keyof typeof packages): Promise<H264AudioRuntime> {
  const directory = join(storagePath, 'media-runtime', version, arch);
  const executable = join(directory, 'ffmpeg');
  try {
    const existing = await inspectH264AudioRuntime(executable);
    if (existing.aacEld) return existing;
  } catch { /* A fresh installation has no cached executable. */ }

  await mkdir(directory, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(directory, '.download-'));
  try {
    // Official node-av Light build with FDK AAC, pinned by npm tarball integrity.
    const name = `node-av-ffmpeg-light-darwin-${arch}`;
    const url = `https://registry.npmjs.org/@seydx/${name}/-/${name}-${version}.tgz`;
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(45_000) });
    if (!response.ok) throw new Error(`AAC-ELD runtime download failed (HTTP ${response.status})`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash('sha512').update(bytes).digest('base64') !== packages[arch]) {
      throw new Error('AAC-ELD runtime archive integrity check failed');
    }

    const archive = join(staging, 'runtime.tgz');
    await writeFile(archive, bytes, { mode: 0o600 });
    await promisify(execFile)('/usr/bin/tar', ['-xzf', archive, '-C', staging, 'package/ffmpeg'], { timeout: 15_000 });
    const staged = join(staging, 'package', 'ffmpeg');
    await chmod(staged, 0o700);
    const verified = await inspectH264AudioRuntime(staged);
    if (!verified.aacEld) throw new Error('Downloaded FFmpeg cannot encode AAC-ELD');
    await rename(staged, executable);
    return { ...verified, binary: executable };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
