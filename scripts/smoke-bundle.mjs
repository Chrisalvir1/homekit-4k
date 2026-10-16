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
assert.equal(manifest.name, '@chrisalvir/camera-ui-homekit-4k');
assert.equal(manifest.cameraui.protocolLevel, PROTOCOL_LEVEL);
const temporary = await mkdtemp(join(tmpdir(), 'homekit4k-bundle-smoke-'));
try {
  // CLI archives runtime files and removes staging files after ZIP creation.
  for (const [name, content] of Object.entries(unzipSync(await readFile(join(root, 'bundle.zip'))))) {
    assert.ok(!name.startsWith('/') && !name.split('/').includes('..'));
    if (name.endsWith('/')) continue;
    const target = join(temporary, name);
    await mkdir(dirname(target), { recursive: true }); await writeFile(target, content);
  }
  await writeFile(join(temporary, 'package.json'), JSON.stringify(manifest));
  // SDK is deliberately host-provided by the CLI. Inject the installed SDK into this isolated fixture.
  await mkdir(join(temporary, 'node_modules/@camera.ui'), { recursive: true });
  await symlink(dirname(dirname(require.resolve('@camera.ui/sdk'))), join(temporary, 'node_modules/@camera.ui/sdk'), 'dir');
  const contract = require(join(temporary, 'contract.cjs')).contract;
  assert.deepEqual(getContractValidationErrors(contract), []);
  const Plugin = require(join(temporary, manifest.main)).default;
  const storagePath = join(temporary, 'storage');
  const api = Object.assign(new EventEmitter(), { storagePath });
  const noop = () => undefined;
  const logger = { log: noop, debug: noop, error: noop, warn: noop, trace: noop, success: noop, attention: noop };
  const plugin = new Plugin(logger, api, { values: {} });
  await plugin.configureCameras([]); await plugin.start();
  assert.equal((await plugin.admin.snapshot()).overview.state, 'FOUNDATION_ONLY');
  assert.ok(plugin.storageSchema.some(field => field.key === 'admin.overview'));
  await plugin.stop();
  console.log('Camera.UI bundle smoke passed: protocol', PROTOCOL_LEVEL, '; SDK injection fixture only, no real host/media.');
} finally { await rm(temporary, { recursive: true, force: true }); }
