import { createRequire } from 'node:module';
import { readFile, mkdtemp, rm, mkdir, writeFile, symlink, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { PROTOCOL_LEVEL, getContractValidationErrors } from '@camera.ui/sdk';
import { unzipSync } from 'fflate';
const require = createRequire(import.meta.url);
const root = resolve('bundle');
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const pinnedHap = JSON.parse(await readFile(new URL('../vendor/hap-nodejs/package.json', import.meta.url), 'utf8'));
assert.equal(manifest.name, '@chrisalvir1/camera-ui-homekit-4k');
assert.deepEqual([...manifest.os].sort(), ['darwin', 'linux', 'win32']);
assert.deepEqual([...manifest.cpu].sort(), ['arm64', 'x64']);
const rootPkg = JSON.parse(await readFile(resolve('package.json'), 'utf8'));
assert.equal(manifest.version, rootPkg.version);
assert.equal(manifest.license, 'SEE LICENSE IN LICENSE.md');
assert.equal(manifest.cameraui.protocolLevel, PROTOCOL_LEVEL);
assert.ok(manifest.files.includes('logo.png'), 'published Camera.UI package must expose logo.png before bundle extraction');
assert.ok(!manifest.files.includes('docs'), 'maintainer audit documents must not ship in the public npm package');
const publishedLogo = await readFile(join(root, 'logo.png'));
assert.equal(publishedLogo.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
assert.deepEqual(manifest.dependencies ?? {}, {},
  'Camera.UI must not fetch runtime dependencies before it extracts bundle.zip');
const temporary = await mkdtemp(join(tmpdir(), 'homekit4k-bundle-smoke-'));
const previousDirectory = process.cwd();
try {
  // CLI archives runtime files and removes staging files after ZIP creation.
  const archive = unzipSync(await readFile(join(root, 'bundle.zip')));
  assert.ok(!Object.keys(archive).some(name => name.startsWith('dist/docs/')),
    'internal audit/checkpoint documents must not ship inside the Camera.UI runtime archive');
  const runtimeEntry = Buffer.from(archive['dist/index.js'] || []).toString('utf8');
  assert.ok(runtimeEntry.length > 0, 'Camera.UI runtime entry must be present');
  assert.ok(!runtimeEntry.includes('/Users/'), 'runtime bundle must not contain a developer home path');
  assert.ok(!runtimeEntry.includes('CANONICAL_WORKSPACE'), 'runtime bundle must not contain a hard-coded development workspace');
  const logo = archive['logo.png'];
  assert.ok(logo, 'Camera.UI package must contain the plugin icon');
  assert.equal(Buffer.from(logo.subarray(0, 8)).toString('hex'), '89504e470d0a1a0a');
  for (const [name, content] of Object.entries(archive)) {
    assert.ok(!name.startsWith('/') && !name.split('/').includes('..'));
    if (name.endsWith('/')) continue;
    const target = join(temporary, name);
    await mkdir(dirname(target), { recursive: true }); await writeFile(target, content);
  }
  await writeFile(join(temporary, 'package.json'), JSON.stringify(manifest));
  // SDK is deliberately host-provided by the CLI. Inject the installed SDK into this isolated fixture.
  await mkdir(join(temporary, 'node_modules/@camera.ui'), { recursive: true });
  await symlink(process.env.CAMERA_UI_SDK_ROOT || dirname(dirname(require.resolve('@camera.ui/sdk'))), join(temporary, 'node_modules/@camera.ui/sdk'), 'dir');
  // Import the actual extracted HAP, rather than the workspace HAP that can
  // mask a missing runtime dependency in the release artifact. HAP and all
  // of its dependencies must have arrived through bundle.zip alone.
  const bundledHap = join(temporary, 'dist/node_modules/@homebridge/hap-nodejs');
  for (const name of Object.keys(pinnedHap.dependencies)) {
    const segments = name.split('/');
    try {
      await access(join(bundledHap, 'node_modules', ...segments));
    } catch {
      assert.fail(`Bundled HAP dependency ${name} is missing`);
    }
  }
  const contract = require(join(temporary, 'contract.cjs')).contract;
  assert.deepEqual(getContractValidationErrors(contract), []);
  assert.equal(JSON.parse(await readFile(join(bundledHap, 'package.json'), 'utf8')).version,
    pinnedHap.version);
  const { ControllerStorage } = require(join(bundledHap, 'dist/lib/model/ControllerStorage.js'));
  assert.equal(typeof ControllerStorage.prototype.cancelPendingSave, 'function',
    'the extracted runtime must include controller storage recovery and cancellation');
  for (const file of ['Accessory.js', 'model/AccessoryInfo.js', 'model/ControllerStorage.js', 'model/HAPFileStorage.js',
    'camera/RecordingManagement.js', 'util/eventedhttp.js']) {
    assert.equal(await readFile(join(bundledHap, 'dist/lib', file), 'utf8'),
      await readFile(new URL(`../vendor/hap-nodejs/dist/lib/${file}`, import.meta.url), 'utf8'),
      `the archive must ship the exact verified persistence patch: ${file}`);
  }
  const Plugin = require(join(temporary, manifest.main)).default;
  process.chdir(temporary); // Same cwd contract as the real host's NodePluginRuntime.
  const storagePath = join(temporary, 'storage');
  const api = Object.assign(new EventEmitter(), { storagePath });
  const noop = () => undefined;
  const logger = { log: noop, debug: noop, error: noop, warn: noop, trace: noop, success: noop, attention: noop };
  const plugin = new Plugin(logger, api, { values: {} });
  await plugin.configureCameras([]); await plugin.start();
  const snapshot = await plugin.admin.snapshot();
  assert.equal(snapshot.overview.phase, 4);
  assert.equal(snapshot.overview.state, 'NATIVE_AUDIO_ENGINE');
  assert.equal(snapshot.overview.emptyState, 'No cameras assigned');
  assert.match(snapshot.videoDiagnostics.runId, /^HK4K-PHASE3E-/u);
  assert.deepEqual({ ...snapshot.videoDiagnostics, runId: undefined }, { runId: undefined,
    latestCaptureSummary: undefined, mediaLabJobs: [], mediaLabAttempts: [], mediaLabSamples: [],
    sources: [], plans: [], evidence: {} });
  const plan = await plugin.video.plan({ cameraId: 'no-camera', requestedRole: 'DEFAULT', route: 'CLASSIC_CAMERA' });
  assert.equal(plan.decision.reasonCode, 'NO_SOURCE');
  assert.equal(plan.decision.allowed, false);
  assert.equal(plan.audioEnabled, false);
  assert.equal(plugin.hap.initialized, true, JSON.stringify(plugin.diagnostics.snapshot()));
  assert.equal(plugin.hap.available, true);
  assert.ok(['NATIVE', 'PORTABLE'].includes(plugin.hap.cryptoProvider));
  // Exercise the actual extracted persistence backend with a simulated full
  // disk: an existing identity can be restored, but new pairing data cannot
  // be falsely reported as durable. No camera is published by this fixture.
  const runtime = plugin.hap.module;
  const testIdentity = runtime.AccessoryInfo.create('AA:BB:CC:DD:EE:FE');
  testIdentity.save();
  const restoredIdentity = runtime.AccessoryInfo.load(testIdentity.username);
  const disk = require('node:fs'); const write = disk.writeFileSync;
  const hapVersion = plugin.hap.version; const cryptoProvider = plugin.hap.cryptoProvider;
  if (/^2\.4\./u.test(String(hapVersion ?? ''))) {
    await restoredIdentity.save();
    restoredIdentity.addPairedClient('bundle-test-controller', Buffer.alloc(32, 7), 1);
    await restoredIdentity.save();
    const saved = runtime.HAPStorage.storage().getItem(runtime.AccessoryInfo.persistKey(testIdentity.username));
    assert.ok(saved.pairedClients['bundle-test-controller']);
  } else {
    let persistenceWrites = 0;
    try {
      disk.writeFileSync = (file, ...args) => {
        if (typeof file === 'string' && file.startsWith(join(storagePath, 'hap') + '/')) {
          persistenceWrites++;
          throw Object.assign(new Error('Simulated full disk in bundle fixture'), { code: 'ENOSPC' });
        }
        return write(file, ...args);
      };
      assert.doesNotThrow(() => restoredIdentity.save());
      assert.equal(persistenceWrites, 0);
      restoredIdentity.addPairedClient('bundle-test-controller', Buffer.alloc(32, 7), 1);
      assert.throws(() => restoredIdentity.save(), { code: 'ENOSPC' });
      assert.equal(persistenceWrites, 1);
      const saved = runtime.HAPStorage.storage().getItem(runtime.AccessoryInfo.persistKey(testIdentity.username));
      assert.equal(saved.pairedClients['bundle-test-controller'], undefined);
    } finally { disk.writeFileSync = write; }
  }
  assert.ok(!plugin.storageSchema.some(field => field.key.startsWith('admin.')),
    'operator-only Admin and diagnostics controls must remain outside the public Camera.UI plugin settings');
  await plugin.stop();
  console.log('Camera.UI bundle smoke passed: protocol', PROTOCOL_LEVEL,
    '; SDK injection fixture only, no real host/media. HAP:', hapVersion, cryptoProvider);
} finally { process.chdir(previousDirectory); await rm(temporary, { recursive: true, force: true }); }
