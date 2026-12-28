import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanupOrphanHapFiles } from '../src/hap/HapCleanup.ts';

test('cleanupOrphanHapFiles removes only unpaired inactive and orphan cache files while preserving paired and active cameras', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hk4k-hap-cleanup-'));
  try {
    // 1) Active paired camera (keep)
    writeFileSync(join(dir, 'AccessoryInfo.111111111111.json'), JSON.stringify({ pairedClients: { hub: 'abc' } }));
    writeFileSync(join(dir, 'IdentifierCache.111111111111.json'), '{}');
    writeFileSync(join(dir, 'ControllerStorage.111111111111.json'), '{}');

    // 2) Inactive BUT paired camera (must NEVER delete!)
    writeFileSync(join(dir, 'AccessoryInfo.222222222222.json'), JSON.stringify({ pairedClients: { hub: 'xyz' } }));
    writeFileSync(join(dir, 'IdentifierCache.222222222222.json'), '{}');

    // 3) Active unpaired camera waiting for pairing (keep)
    writeFileSync(join(dir, 'AccessoryInfo.333333333333.json'), JSON.stringify({ pairedClients: {} }));
    writeFileSync(join(dir, 'IdentifierCache.333333333333.json'), '{}');

    // 4) Deleted/old unpaired camera like WYZE OG 16A1 (REMOVE)
    writeFileSync(join(dir, 'AccessoryInfo.EEAABA9DD8F1.json'), JSON.stringify({ displayName: 'WYZE OG 16A1', pairedClients: {} }));
    writeFileSync(join(dir, 'IdentifierCache.EEAABA9DD8F1.json'), '{}');

    // 5) Orphan IdentifierCache + ControllerStorage with no AccessoryInfo (REMOVE)
    writeFileSync(join(dir, 'IdentifierCache.444444444444.json'), '{}');
    writeFileSync(join(dir, 'ControllerStorage.444444444444.json'), '{}');

    // 6) Corrupt AccessoryInfo (fail closed: KEEP)
    writeFileSync(join(dir, 'AccessoryInfo.555555555555.json'), '{not-json');
    writeFileSync(join(dir, 'IdentifierCache.555555555555.json'), '{}');

    const result = await cleanupOrphanHapFiles(dir, ['11:11:11:11:11:11', '33:33:33:33:33:33']);
    assert.deepEqual(result.removed, [
      'AccessoryInfo.EEAABA9DD8F1.json',
      'ControllerStorage.444444444444.json',
      'IdentifierCache.444444444444.json',
      'IdentifierCache.EEAABA9DD8F1.json',
    ]);
    assert.deepEqual(result.keptPaired, ['222222222222']);
    assert.deepEqual(result.keptActive, ['111111111111', '333333333333']);
    assert.deepEqual(result.skippedUnreadable, ['555555555555']);

    const remaining = readdirSync(dir).sort();
    assert.ok(remaining.includes('AccessoryInfo.111111111111.json'));
    assert.ok(remaining.includes('AccessoryInfo.222222222222.json'));
    assert.ok(remaining.includes('AccessoryInfo.333333333333.json'));
    assert.ok(remaining.includes('AccessoryInfo.555555555555.json'));
    assert.ok(!remaining.includes('AccessoryInfo.EEAABA9DD8F1.json'));
    assert.ok(!remaining.includes('IdentifierCache.444444444444.json'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
