import { copyFile, readFile, writeFile } from 'node:fs/promises';
const path = new URL('../bundle/package.json', import.meta.url);
const manifest = JSON.parse(await readFile(path, 'utf8'));
const sourceManifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
manifest.version = sourceManifest.version;
if (!['file:vendor/hap-nodejs', 'file:dist/vendor/hap-nodejs'].includes(manifest.dependencies?.['@homebridge/hap-nodejs'])) {
  throw new Error('Unexpected bundle HAP dependency; refusing non-reproducible rewrite');
}
// Camera.UI invokes npm before it extracts bundle.zip. The complete HAP
// runtime lives in that archive, including its transitive dependencies, so
// publishing any npm dependency here would make installation depend on a
// writable per-user npm cache.
delete manifest.dependencies;
// The Camera.UI CLI copies the source LICENSE file to LICENSE.md in the
// publish directory; keep npm's metadata pointing at the file that ships.
manifest.license = 'SEE LICENSE IN LICENSE.md';
// Camera.UI reads logo.png from the npm artifact before it extracts bundle.zip.
// The generated publishing directory therefore needs its own copy.
await copyFile(new URL('../logo.png', import.meta.url), new URL('../bundle/logo.png', import.meta.url));
if (!manifest.files.includes('logo.png')) {
  manifest.files.push('logo.png');
}
await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
console.log('Camera.UI bundle contains a self-contained, pinned HAP compatibility runtime.');
