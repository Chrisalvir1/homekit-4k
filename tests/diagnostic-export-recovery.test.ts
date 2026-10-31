import assert from 'node:assert/strict';
import fsPromises, { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import HomeKit4K from '../src/index.ts';
import { DiagnosticBundleExporter } from '../src/diagnostics/DiagnosticBundleExporter.ts';
import { mockHost, temporary } from './helpers.ts';

async function fixture() {
  const t = await temporary();
  const host = mockHost(t.root);
  const plugin = new HomeKit4K(host.logger, host.api, host.storage);
  const exporter = new DiagnosticBundleExporter(t.root);
  return { ...t, plugin, exporter, snapshot: await plugin.admin.snapshot(),
    async close() { await plugin.stop(); await t.close(); } };
}

for (const format of ['log', 'zip'] as const) for (const stage of ['write', 'close', 'both'] as const) {
  test(`a ${stage} failure in a ${format} export closes the handle and removes each owned partial file`, async context => {
    const f = await fixture();
    const originalOpen = fsPromises.open;
    let closed = 0;
    try {
      context.mock.method(fsPromises, 'open', async (...args: Parameters<typeof originalOpen>) => {
        const handle = await originalOpen(...args);
        const realWrite = handle.writeFile.bind(handle); const realClose = handle.close.bind(handle);
        context.mock.method(handle, 'writeFile', async (data: Parameters<typeof realWrite>[0]) => {
          const bytes = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data as Uint8Array);
          await realWrite(stage !== 'close' ? bytes.subarray(0, 256) : bytes);
          if (stage !== 'close') throw Object.assign(new Error('partial write failed'), { code: 'ENOSPC' });
        });
        context.mock.method(handle, 'close', async () => {
          closed++; await realClose();
          if (stage !== 'write') throw Object.assign(new Error('close failed'), { code: 'EIO' });
        });
        return handle;
      });
      syncBuiltinESMExports();
      for (let attempt = 0; attempt < 3; attempt++) {
        const exportTask = format === 'log' ? f.exporter.exportLog('x'.repeat(1024), 'camera.log.txt') : f.exporter.export(f.snapshot);
        if (stage === 'both') await assert.rejects(exportTask, error => error instanceof AggregateError &&
          error.errors[0].code === 'ENOSPC' && error.errors[1].code === 'EIO');
        else await assert.rejects(exportTask, { code: stage === 'write' ? 'ENOSPC' : 'EIO' });
        assert.deepEqual(await readdir(join(f.root, 'diagnostics')), []);
      }
      assert.equal(closed, 3);
    } finally { context.mock.restoreAll(); syncBuiltinESMExports(); await f.close(); }
  });
}

test('exclusive-open failure never deletes a pre-existing file and discard refuses paths outside diagnostics', async () => {
  const f = await fixture();
  try {
    const directory = join(f.root, 'diagnostics'); await mkdir(directory);
    const existing = join(directory, 'existing.log.txt'); await writeFile(existing, 'existing owner data');
    const writer = f.exporter as unknown as { writeFile(path: string, text: string): Promise<void> };
    await assert.rejects(writer.writeFile(existing, 'replacement'), { code: 'EEXIST' });
    assert.equal(await readFile(existing, 'utf8'), 'existing owner data');
    const outside = join(f.root, 'identity.json'); await writeFile(outside, 'identity data');
    await assert.rejects(f.exporter.discard(outside), /Invalid diagnostic export path/);
    assert.equal(await readFile(outside, 'utf8'), 'identity data');
  } finally { await f.close(); }
});

for (const format of ['log', 'zip'] as const) {
  test(`failed ${format} download registration removes the completed export without publishing a broken URL`, async context => {
    const f = await fixture();
    try {
      const error = new Error('download registry unavailable');
      context.mock.method(f.plugin.host, 'download', async () => { throw error; });
      f.plugin.diagnostics.logger.log({ severity: 'INFO', component: 'audit', stage: 'export', message: 'Export test' });
      await assert.rejects(format === 'log' ? f.plugin.admin.downloadDiagnosticLog() : f.plugin.admin.exportBundle(), reason => reason === error);
      assert.deepEqual(await readdir(join(f.root, 'diagnostics')), []);
      assert.equal(f.plugin.admin.getDownloadUrl(), ''); assert.equal(f.plugin.admin.diagnosticLogDownloadUrl(), '');
    } finally { context.mock.restoreAll(); await f.close(); }
  });
}

test('successfully registered exports remain available for the host download/TTL lifecycle', async () => {
  const f = await fixture();
  try {
    f.plugin.diagnostics.logger.log({ severity: 'INFO', component: 'audit', stage: 'export', message: 'Export test' });
    assert.match(await f.plugin.admin.downloadDiagnosticLog(), /^\/download\?/);
    await f.plugin.admin.exportBundle(); assert.match(f.plugin.admin.getDownloadUrl(), /^\/download\?/);
    assert.equal((await readdir(join(f.root, 'diagnostics'))).length, 2);
  } finally { await f.close(); }
});

test('a failed ZIP retention pass removes its newly created, unregistered archive', async context => {
  const f = await fixture();
  try {
    context.mock.method(fsPromises, 'readdir', async () => { throw Object.assign(new Error('retention scan failed'), { code: 'EIO' }); });
    syncBuiltinESMExports();
    await assert.rejects(f.exporter.export(f.snapshot), { code: 'EIO' });
    context.mock.restoreAll(); syncBuiltinESMExports();
    assert.deepEqual(await readdir(join(f.root, 'diagnostics')), []);
  } finally { context.mock.restoreAll(); syncBuiltinESMExports(); await f.close(); }
});

test('cleanup permission failures retain both error causes instead of pretending the export was cleaned', async context => {
  const f = await fixture();
  try {
    const registrationError = new Error('download registration failed');
    const cleanupError = Object.assign(new Error('cleanup denied'), { code: 'EACCES' });
    context.mock.method(f.plugin.host, 'download', async () => { throw registrationError; });
    context.mock.method(fsPromises, 'unlink', async () => { throw cleanupError; }); syncBuiltinESMExports();
    f.plugin.diagnostics.logger.log({ severity: 'INFO', component: 'audit', stage: 'export', message: 'Export test' });
    await assert.rejects(f.plugin.admin.downloadDiagnosticLog(), error => error instanceof AggregateError &&
      error.errors[0] === registrationError && error.errors[1] === cleanupError);
  } finally { context.mock.restoreAll(); syncBuiltinESMExports(); await f.close(); }
});
