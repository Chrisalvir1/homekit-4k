import { readFile, mkdir, cp, rename, mkdtemp, rm, lstat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
// Explicit local development deployment. Uses the installed server's own extractor and dependency installer.
const [serverArgument, pluginsArgument, confirmation, replace] = process.argv.slice(2);
if (!serverArgument || !pluginsArgument || confirmation !== '--development-only') {
  throw new Error('Usage: node scripts/install-local-bundle.mjs <verified server package root> <verified local plugin directory> --development-only');
}
const server = resolve(serverArgument); const plugins = resolve(pluginsArgument);
const serverPackage = JSON.parse(await readFile(join(server, 'package.json'), 'utf8'));
if (serverPackage.name !== '@camera.ui/server' || serverPackage.version !== '2.3.0') throw new Error('Only the audited Camera.UI server 2.3.0 is supported by this deployment helper');
const manifest = JSON.parse(await readFile(new URL('../bundle/package.json', import.meta.url), 'utf8'));
if (manifest.name !== '@chrisalvir/camera-ui-homekit-4k' || manifest.cameraui?.protocolLevel !== 2 || manifest.version !== '0.4.0') throw new Error('Unexpected bundle identity, protocol or version');
if (!(await lstat(plugins)).isDirectory()) throw new Error('Plugin directory must already exist');
const scope = join(plugins, '@chrisalvir'); const target = join(scope, 'camera-ui-homekit-4k');
let existing = false;
try {
  await lstat(target); existing = true;
  if (replace !== '--replace-stopped-development-package') throw new Error('Target exists; stop the development plugin and explicitly request replacement');
  const previous = JSON.parse(await readFile(join(target, 'package.json'), 'utf8'));
  if (previous.name !== manifest.name) throw new Error('Refusing to replace a different package');
}
catch (error) { if (error.code !== 'ENOENT') throw error; }
await mkdir(scope, { recursive: true });
const staging = await mkdtemp(join(scope, '.homekit4k-staging-'));
try {
  for (const filename of ['package.json', 'bundle.zip', 'README.md', 'LICENSE.md', 'CHANGELOG.md']) {
    await cp(new URL(`../bundle/${filename}`, import.meta.url), join(staging, filename));
  }
  const { extractBundledPlugin } = await import(pathToFileURL(join(server, 'dist/server/src/plugins/bundle.js')).href);
  const { installDependencies } = await import(pathToFileURL(join(server, 'dist/server/src/utils/npm/index.js')).href);
  await extractBundledPlugin(staging);
  await installDependencies(staging, false, chunk => process.stdout.write(chunk));
  if (existing) {
    const backup = await mkdtemp(join(scope, '.homekit4k-previous-'));
    await rename(target, join(backup, 'package'));
    try { await rename(staging, target); }
    catch (error) { await rename(join(backup, 'package'), target); throw error; }
    console.log('Previous development package retained in hidden backup:', backup);
  } else await rename(staging, target);
  console.log('Local development package prepared:', manifest.name, manifest.version);
  console.log('Camera.UI discovers this directory at its next normal startup. No host config/source was edited.');
} finally { await rm(staging, { recursive: true, force: true }); }
