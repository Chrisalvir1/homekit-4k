import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const baseDir = resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('Usage: node scripts/rebase-hap-nodejs-230.mjs <extracted @homebridge/hap-nodejs@2.3.0 directory>');

const baseManifest = JSON.parse(await readFile(join(baseDir, 'package.json'), 'utf8'));
if (baseManifest.name !== '@homebridge/hap-nodejs' || !/^2\.[34]\.\d+$/u.test(baseManifest.version) || baseManifest.type !== 'module') {
  throw new Error(`Expected official @homebridge/hap-nodejs 2.3.x/2.4.x ESM package, got ${baseManifest.name}@${baseManifest.version} type=${baseManifest.type}`);
}

const root = resolve('vendor/hap-nodejs');
await rm(join(root, 'dist'), { recursive: true, force: true });
await mkdir(root, { recursive: true });
await cp(join(baseDir, 'dist'), join(root, 'dist'), { recursive: true });
await cp(join(baseDir, 'LICENSE'), join(root, 'LICENSE'));
await cp(join(baseDir, 'README.md'), join(root, 'README.md'));

const manifest = {
  name: '@homebridge/hap-nodejs',
  type: 'module',
  version: `${baseManifest.version}-homekit4k.1`,
  description: baseManifest.description,
  maintainers: baseManifest.maintainers,
  author: baseManifest.author,
  license: baseManifest.license,
  homepage: baseManifest.homepage,
  repository: baseManifest.repository,
  bugs: baseManifest.bugs,
  keywords: baseManifest.keywords,
  main: 'dist/index.js',
  types: 'dist/index.d.ts',
  files: ['LICENSE', 'README.md', 'PATCH.md', 'dist'],
  engines: baseManifest.engines,
  dependencies: {
    ...baseManifest.dependencies,
    '@noble/ciphers': '2.5.0',
  },
};
await writeFile(join(root, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify({
  base: `@homebridge/hap-nodejs@${baseManifest.version}`,
  runtime: manifest.version,
  type: manifest.type,
  dependencies: manifest.dependencies,
}, null, 2));
