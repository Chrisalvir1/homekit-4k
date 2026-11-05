import { readFile, writeFile, cp, mkdir, rm, lstat, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = new URL('../vendor/hap-nodejs/', import.meta.url);
const sourcePath = new URL('src/lib/util/hapCrypto.ts', root);
const source = await readFile(sourcePath, 'utf8');
const result = ts.transpileModule(source, {
  fileName: 'hapCrypto.ts',
  reportDiagnostics: true,
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    esModuleInterop: true,
    importHelpers: true,
    sourceMap: true,
    inlineSources: true,
  },
});
const errors = (result.diagnostics ?? []).filter(item => item.category === ts.DiagnosticCategory.Error);
if (errors.length) throw new Error(ts.formatDiagnostics(errors, {
  getCurrentDirectory: () => process.cwd(), getCanonicalFileName: value => value,
  getNewLine: () => '\n',
}));
const outputPath = new URL('dist/lib/util/hapCrypto.js', root);
await writeFile(outputPath, result.outputText);
await writeFile(new URL('dist/lib/util/hapCrypto.js.map', root), result.sourceMapText ?? '{}');

const typesPath = new URL('dist/lib/util/hapCrypto.d.ts', root);
const types = await readFile(typesPath, 'utf8');
const declarations = `\nexport type HapCryptoProviderName = "NATIVE" | "PORTABLE" | "UNAVAILABLE";
export interface HapCryptoProvider { readonly name: "NATIVE" | "PORTABLE"; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, plaintext: Buffer): EncryptedData; open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, authTag: Buffer): Buffer; }
export declare class NativeChaCha20Poly1305Provider implements HapCryptoProvider { readonly name: "NATIVE"; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, plaintext: Buffer): EncryptedData; open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, authTag: Buffer): Buffer; }
export declare class PortableChaCha20Poly1305Provider implements HapCryptoProvider { readonly name: "PORTABLE"; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, plaintext: Buffer): EncryptedData; open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, authTag: Buffer): Buffer; }
export declare function getCryptoProviderName(): HapCryptoProviderName;
export declare function layerEncryptWithProvider(data: Buffer, encryption: HAPEncryption, provider: HapCryptoProvider): Buffer;
export declare function layerDecryptWithProvider(packet: Buffer, encryption: HAPEncryption, provider: HapCryptoProvider): Buffer;
`;
if (!types.includes('getCryptoProviderName')) await writeFile(typesPath, `${types}\n${declarations}`);
const packageRoot = fileURLToPath(root);
const bundlePackageRoot = fileURLToPath(new URL('../.bundle-assets/hap-nodejs/', import.meta.url));
await rm(bundlePackageRoot, { recursive: true, force: true });
await mkdir(bundlePackageRoot, { recursive: true });
for (const file of ['package.json', 'LICENSE', 'README.md']) await cp(join(packageRoot, file), join(bundlePackageRoot, file));
await cp(join(packageRoot, 'dist'), join(bundlePackageRoot, 'dist'), { recursive: true });
// Camera.UI executes `npm install` before it extracts bundle.zip. Ship the
// complete, already-resolved HAP runtime dependency tree inside the ZIP so a
// plugin install never needs the user's global npm cache. The workspace uses
// pnpm symlinks, therefore `dereference` is essential: the ZIP must contain
// the package files rather than symlinks to this development machine.
const installedHapLink = fileURLToPath(new URL('../node_modules/@homebridge/hap-nodejs/', import.meta.url));
const installedHapRoot = await realpath(installedHapLink);
try {
  if (!(await lstat(installedHapRoot)).isDirectory()) throw new Error('not a directory');
} catch {
  throw new Error('Pinned HAP runtime is missing; run pnpm install before bundling.');
}

// pnpm stores packages in a virtual directory containing symlinks. A blind
// copy preserves an incomplete tree: transitive modules such as source-map
// remain outside the ZIP. Resolve every package from its real package root and
// materialize the complete production dependency graph in the same layout
// Node will use once Camera.UI extracts bundle.zip.
const copied = new Set();
async function copyDependencies(sourceRoot, destinationRoot) {
  const sourceManifest = JSON.parse(await readFile(join(sourceRoot, 'package.json'), 'utf8'));
  const dependencyNames = Object.keys({ ...sourceManifest.dependencies, ...sourceManifest.optionalDependencies });
  const resolver = createRequire(join(sourceRoot, 'package.json'));
  for (const name of dependencyNames) {
    let dependencyEntry;
    try {
      dependencyEntry = resolver.resolve(name);
    } catch (error) {
      if (sourceManifest.optionalDependencies?.[name]) continue;
      throw new Error(`Cannot resolve bundled HAP dependency ${name} from ${sourceManifest.name}: ${error.message}`);
    }
    let dependencySource = dirname(dependencyEntry);
    for (;;) {
      try {
        const manifest = JSON.parse(await readFile(join(dependencySource, 'package.json'), 'utf8'));
        if (manifest.name === name) break;
      } catch { /* Continue walking to the package root. */ }
      const parent = dirname(dependencySource);
      if (parent === dependencySource) throw new Error(`Cannot find package root for ${name}`);
      dependencySource = parent;
    }
    dependencySource = await realpath(dependencySource);
    const dependencyDestination = join(destinationRoot, 'node_modules', ...name.split('/'));
    const identity = `${dependencySource}\u0000${dependencyDestination}`;
    if (copied.has(identity)) continue;
    copied.add(identity);
    await cp(dependencySource, dependencyDestination, {
      recursive: true,
      dereference: true,
      preserveTimestamps: true,
      filter: candidate => basename(candidate) !== 'node_modules',
    });
    await copyDependencies(dependencySource, dependencyDestination);
  }
}
await copyDependencies(installedHapRoot, bundlePackageRoot);
console.log('Prepared pinned HAP runtime crypto provider:', JSON.stringify({
  upstream: 'seydx/HAP-NodeJS@f844d293d62d843d7c7d5e9363bb606fd841ee00',
  runtimePackage: '2.2.3-homekit4k.2',
}));
