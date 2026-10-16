import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, readdir } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { SecretRedactor } from '../src/diagnostics/SecretRedactor.ts';
import { DiagnosticBundleExporter } from '../src/diagnostics/DiagnosticBundleExporter.ts';
import HomeKit4K from '../src/index.ts';
import { temporary, mockHost, mockCameraView } from './helpers.ts';
const redactor = new SecretRedactor();
test('redacts URL credentials, query secrets, setup URI, PIN and auth headers', () => {
  const text = 'rtsp://alice:camera-password@host/main?token=secret-token&quality=high\n' +
    'https://host/path?api_key=secret-api#access_token=secret-fragment\n' +
    'Authorization: Bearer secret-auth\nCookie: session=secret-cookie\n' +
    'X-HM://secret-setup 123-45-678 password="secret with spaces"';
  const result = redactor.text(text);
  for (const secret of ['alice', 'camera-password', 'secret-token', 'secret-api', 'secret-fragment', 'secret-auth', 'secret-cookie', 'secret-setup', '123-45-678', 'secret with spaces']) assert.ok(!result.includes(secret), secret);
  assert.ok(result.includes('rtsp://[REDACTED]@host/main'));
  assert.ok(result.includes('quality=high'));
});
test('redacts nested secrets, binary keys, PEM and error cause; handles cycles', () => {
  const value: Record<string, unknown> = {
    HomeKit_PIN: 'hidden-pin', srtp: { key: Buffer.from('binary-secret') },
    SFrameKey: 'hidden-sframe', username: 'hidden-user', certificates: ['private-certificate'],
    privateKey: '-----BEGIN PRIVATE KEY-----\nsecret-pem\n-----END PRIVATE KEY-----',
    failure: new Error('password=hidden-password', { cause: new Error('token=hidden-token') }),
  };
  value.self = value;
  const result = JSON.stringify(redactor.redact(value));
  for (const secret of ['hidden-pin', 'binary-secret', 'hidden-sframe', 'hidden-user', 'private-certificate', 'secret-pem', 'hidden-password', 'hidden-token']) assert.ok(!result.includes(secret));
  assert.ok(result.includes('[CIRCULAR]'));
  assert.ok(result.includes('cause'));
});
test('caps untrusted diagnostic payloads', () => {
  assert.equal(redactor.text('x'.repeat(20_000)).length, 16_384);
  assert.equal((redactor.redact(Array(2000).fill('safe')) as unknown[]).length, 1000);
});
test('redacts labelled transport secrets and preserves sanitized aggregate causes', () => {
  const result = redactor.text('SRTP key: secret-srtp\nSFrame key: secret-sframe\nprivate_key=secret-private');
  for (const secret of ['secret-srtp', 'secret-sframe', 'secret-private']) assert.ok(!result.includes(secret));
  const error = redactor.redact(new AggregateError([new Error('token=hidden-cause')], 'cleanup failed'));
  const text = JSON.stringify(error);
  assert.ok(text.includes('errors')); assert.ok(!text.includes('hidden-cause'));
});
test('exports actual ZIP with all required files and redacts every input', async () => {
  const temp = await temporary();
  try {
    const host = mockHost(temp.root);
    const plugin = new HomeKit4K(host.logger, host.api, host.storage);
    const snapshot = await plugin.admin.snapshot();
    snapshot.cameras.push({ ...mockCameraView(), name: 'rtsp://user:export-secret@host/main' });
    const exporter = new DiagnosticBundleExporter(temp.root);
    const bundle = await exporter.export(snapshot, { apiKey: 'counter-secret' });
    const entries = unzipSync(await readFile(bundle.filePath));
    assert.deepEqual(Object.keys(entries).sort(), [...bundle.manifest.files].sort());
    assert.ok(entries['video-diagnostics.json']);
    const videoDiagnostics = strFromU8(entries['video-diagnostics.json']);
    const parsedVideoDiagnostics = JSON.parse(videoDiagnostics) as { runId: string; sources: unknown[]; plans: unknown[];
      evidence: unknown; mediaLabJobs: unknown[]; mediaLabAttempts: unknown[]; mediaLabSamples: unknown[] };
    assert.match(parsedVideoDiagnostics.runId, /^HK4K-PHASE3E-/u);
    assert.deepEqual({ ...parsedVideoDiagnostics, runId: undefined }, { runId: undefined, sources: [], plans: [], evidence: {},
      mediaLabJobs: [], mediaLabAttempts: [], mediaLabSamples: [] });
    for (const [name, bytes] of Object.entries(entries)) {
      const content = strFromU8(bytes);
      assert.ok(!content.includes('export-secret') && !content.includes('counter-secret'), name);
      assert.ok(!content.includes('rtsp://user:'), name);
      if (name.endsWith('.json')) assert.doesNotThrow(() => JSON.parse(content));
    }
    assert.equal((await stat(bundle.filePath)).mode & 0o777, 0o600);
    for (let i = 0; i < 4; i++) await exporter.export(snapshot);
    assert.equal((await readdir(temp.root + '/diagnostics')).length, 3);
    await plugin.stop();
  } finally { await temp.close(); }
});
