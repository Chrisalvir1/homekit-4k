import { readdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const HAP_FILE_RE = /^(AccessoryInfo|IdentifierCache|ControllerStorage)\.([0-9A-Fa-f]{12})\.json$/u;

export function normalizeHapMac(username: string): string {
  return username.replace(/[^0-9A-Fa-f]/gu, '').toUpperCase();
}

export interface HapCleanupResult {
  removed: string[];
  keptPaired: string[];
  keptActive: string[];
  skippedUnreadable: string[];
}

/**
 * Removes HAP persistence files belonging strictly to cameras that are neither
 * currently active/assigned nor paired to any HomeKit controller.
 *
 * Fails closed: corrupt/unreadable AccessoryInfo records and any record with
 * one or more paired clients are never removed.
 */
export async function cleanupOrphanHapFiles(hapDir: string, activeUsernames: Iterable<string>): Promise<HapCleanupResult> {
  const active = new Set<string>();
  for (const username of activeUsernames) {
    const mac = normalizeHapMac(username);
    if (mac.length === 12) active.add(mac);
  }

  const result: HapCleanupResult = { removed: [], keptPaired: [], keptActive: [], skippedUnreadable: [] };
  let entries: string[];
  try {
    entries = await readdir(hapDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return result;
    throw error;
  }

  const filesByMac = new Map<string, string[]>();
  const infoByMac = new Map<string, string>();
  for (const name of entries) {
    const match = HAP_FILE_RE.exec(name);
    if (!match) continue;
    const mac = match[2]!.toUpperCase();
    const list = filesByMac.get(mac) ?? [];
    list.push(name);
    filesByMac.set(mac, list);
    if (match[1] === 'AccessoryInfo') infoByMac.set(mac, name);
  }

  for (const [mac, files] of filesByMac) {
    if (active.has(mac)) {
      result.keptActive.push(mac);
      continue;
    }
    const infoFile = infoByMac.get(mac);
    if (infoFile) {
      let parsed: { pairedClients?: Record<string, unknown> };
      try {
        parsed = JSON.parse(await readFile(join(hapDir, infoFile), 'utf8')) as { pairedClients?: Record<string, unknown> };
      } catch {
        result.skippedUnreadable.push(mac);
        continue;
      }
      if (!parsed || typeof parsed !== 'object' || Object.keys(parsed.pairedClients ?? {}).length > 0) {
        result.keptPaired.push(mac);
        continue;
      }
    }
    for (const file of files) {
      await unlink(join(hapDir, file));
      result.removed.push(file);
    }
  }

  result.removed.sort();
  return result;
}
