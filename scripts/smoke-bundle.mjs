import { createRequire } from 'node:module';
import { readFile, mkdtemp, rm, mkdir, writeFile, symlink } from 'node:fs/promises';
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
assert.equal(manifest.cameraui.protocolLevel, PROTOCOL_LEVEL);
assert.equal(manifest.dependencies['@homebridge/hap-nodejs'], 'file:dist/vendor/hap-nodejs');
for (const [name, version] of Object.entries(pinnedHap.dependencies)) {
  assert.equal(manifest.dependencies[name], version, `HAP dependency ${name} must survive Camera.UI bundle extraction`);
}
const temporary = await mkdtemp(join(tmpdir(), 'homekit4k-bundle-smoke-'));
const previousDirectory = process.cwd();
try {
  // CLI archives runtime files and removes staging files after ZIP creation.
  const archive = unzipSync(await readFile(join(root, 'bundle.zip')));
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
  await mkdir(join(temporary, 'node_modules/@homebridge'), { recursive: true });
  // Import the actual extracted HAP, rather than the workspace HAP that can
  // mask a missing runtime dependency in the release artifact.
  await symlink(join(temporary, 'dist/vendor/hap-nodejs'), join(temporary, 'node_modules/@homebridge/hap-nodejs'), 'dir');
  const hapRequire = createRequire(require.resolve('@homebridge/hap-nodejs'));
  for (const name of Object.keys(pinnedHap.dependencies)) {
    let dependencyRoot = dirname(hapRequire.resolve(name));
    for (;;) {
      let metadata;
      try { metadata = JSON.parse(await readFile(join(dependencyRoot, 'package.json'), 'utf8')); } catch { /* Keep walking. */ }
      if (metadata?.name === name) break;
      const parent = dirname(dependencyRoot);
      assert.notEqual(parent, dependencyRoot, `Cannot locate fixture dependency ${name}`);
      dependencyRoot = parent;
    }
    await mkdir(dirname(join(temporary, 'node_modules', name)), { recursive: true });
    await symlink(dependencyRoot, join(temporary, 'node_modules', name), 'dir');
  }
  const contract = require(join(temporary, 'contract.cjs')).contract;
  assert.deepEqual(getContractValidationErrors(contract), []);
  assert.equal(JSON.parse(await readFile(join(temporary, 'dist/vendor/hap-nodejs/package.json'), 'utf8')).version,
    pinnedHap.version);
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
  const hapVersion = plugin.hap.version; const cryptoProvider = plugin.hap.cryptoProvider;
  assert.ok(!plugin.storageSchema.some(field => field.key.startsWith('admin.')),
    'operator-only Admin and diagnostics controls must remain outside the public Camera.UI plugin settings');
  await plugin.stop();
  console.log('Camera.UI bundle smoke passed: protocol', PROTOCOL_LEVEL,
    '; SDK injection fixture only, no real host/media. HAP:', hapVersion, cryptoProvider);
} finally { process.chdir(previousDirectory); await rm(temporary, { recursive: true, force: true }); }
