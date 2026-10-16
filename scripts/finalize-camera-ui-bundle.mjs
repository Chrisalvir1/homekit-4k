import { readFile, writeFile } from 'node:fs/promises';
const path = new URL('../bundle/package.json', import.meta.url);
const manifest = JSON.parse(await readFile(path, 'utf8'));
if (manifest.dependencies?.['@homebridge/hap-nodejs'] !== 'file:vendor/hap-nodejs') {
  throw new Error('Unexpected bundle HAP dependency; refusing non-reproducible rewrite');
}
manifest.dependencies['@homebridge/hap-nodejs'] = 'file:dist/vendor/hap-nodejs';
await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
console.log('Camera.UI bundle points to its packaged, pinned HAP compatibility build.');
