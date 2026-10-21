import { readFile, writeFile } from 'node:fs/promises';
const path = new URL('../bundle/package.json', import.meta.url);
const manifest = JSON.parse(await readFile(path, 'utf8'));
if (!['file:vendor/hap-nodejs', 'file:dist/vendor/hap-nodejs'].includes(manifest.dependencies?.['@homebridge/hap-nodejs'])) {
  throw new Error('Unexpected bundle HAP dependency; refusing non-reproducible rewrite');
}
manifest.dependencies['@homebridge/hap-nodejs'] = 'file:dist/vendor/hap-nodejs';
// Camera.UI installs dependencies before extracting bundle.zip. Extraction
// replaces dist/vendor, so HAP dependencies must survive in root node_modules.
const hap = JSON.parse(await readFile(new URL('../vendor/hap-nodejs/package.json', import.meta.url), 'utf8'));
for (const [name, version] of Object.entries(hap.dependencies ?? {})) {
  if (manifest.dependencies[name] && manifest.dependencies[name] !== version) {
    throw new Error(`Conflicting bundled HAP dependency: ${name}`);
  }
  manifest.dependencies[name] = version;
}
await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
console.log('Camera.UI bundle points to its packaged, pinned HAP compatibility build.');
