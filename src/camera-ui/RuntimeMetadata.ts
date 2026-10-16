import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { getCiphers } from 'node:crypto';
/** Resolves metadata through the host's actual module search path; never imports the server. */
export function runtimeMetadata() {
  const require = createRequire(join(process.cwd(), 'homekit4k-runtime.cjs'));
  const version = (name: string): string | null => {
    try {
      let directory = dirname(require.resolve(name));
      for (let i = 0; i < 12; i++) {
        try {
          const pkg = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as { name?: string; version?: string };
          if (pkg.name === name && typeof pkg.version === 'string') return pkg.version;
        } catch { /* The next ancestor may contain the owning package manifest. */ }
        const parent = dirname(directory); if (parent === directory) break; directory = parent;
      }
    } catch { /* SDK does not expose host version; unresolved metadata stays unknown. */ }
    return null;
  };
  return { cameraUiVersion: version('@camera.ui/server'), sdkVersion: version('@camera.ui/sdk'),
    nodeVersion: process.version, electronVersion: process.versions.electron ?? null,
    opensslVersion: process.versions.openssl ?? null,
    nativeChaCha20Poly1305: getCiphers().includes('chacha20-poly1305') };
}
