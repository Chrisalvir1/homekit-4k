import { readFile, writeFile, cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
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
console.log('Prepared pinned HAP runtime crypto provider:', JSON.stringify({
  upstream: 'seydx/HAP-NodeJS@f844d293d62d843d7c7d5e9363bb606fd841ee00',
  runtimePackage: '2.2.3-homekit4k.1',
}));
