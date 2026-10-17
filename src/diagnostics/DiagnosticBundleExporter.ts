import { mkdir, chmod, writeFile, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import { SecretRedactor } from './SecretRedactor.ts';
import type { AdminSnapshot } from '../admin/AdminModels.ts';
export interface BundleManifest { schemaVersion: 1; generatedAt: string; phase: 4; evidence: 'BOUNDED_AV_SAMPLE_SUMMARIES';
  files: string[]; redaction: string; version: AdminSnapshot['versions'] }
export class DiagnosticBundleExporter {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly root: string, private readonly redactor = new SecretRedactor()) {}
  export(snapshot: AdminSnapshot, counters: unknown = []): Promise<{ filePath: string; filename: string; manifest: BundleManifest }> {
    const task = this.queue.then(() => this.write(snapshot, counters));
    this.queue = task.catch(() => undefined);
    return task;
  }
  private async write(snapshot: AdminSnapshot, counters: unknown) {
    // All inputs pass through the redactor, even if previously sanitized.
    const safe = this.redactor.redact(snapshot) as AdminSnapshot;
  const files = ['manifest.json', 'environment.json', 'cameras.json', 'sessions.json', 'accessories.json', 'ptz-diagnostics.json',
    'mqtt-diagnostics.json', 'errors.json', 'plugin.log', 'video-diagnostics.json', 'audio-diagnostics.json', 'diagnostic-summary.txt'];
    const manifest: BundleManifest = { schemaVersion: 1, generatedAt: new Date().toISOString(), phase: 4,
      evidence: 'BOUNDED_AV_SAMPLE_SUMMARIES', files, redaction: 'SecretRedactor; aggregate video digests only; no SDP, media payloads, frames, fixture paths, URLs or credentials', version: safe.versions };
    const json = (v: unknown) => JSON.stringify(this.redactor.redact(v), null, 2);
    const contents: Record<string, string> = {
      'manifest.json': json(manifest), 'environment.json': json(safe.overview), 'cameras.json': json(safe.cameras),
      'sessions.json': json(safe.sessions), 'errors.json': json({ events: safe.diagnostics.filter(e => ['ERROR', 'WARN'].includes(e.severity)), counters }),
      'accessories.json': json(safe.accessories),
      'ptz-diagnostics.json': json(safe.accessories.map(item => ({ cameraId: item.cameraId, ptz: item.ptz ?? null }))),
      'mqtt-diagnostics.json': json(safe.mqtt ?? null),
      'video-diagnostics.json': json(safe.videoDiagnostics), 'audio-diagnostics.json': json(safe.audioDiagnostics),
      'plugin.log': safe.diagnostics.map(e => json(e).replaceAll('\n', '')).join('\n'),
      'diagnostic-summary.txt': 'HOMEKIT 4K — development build\nThis bundle contains bounded metadata, accessory/PTZ state, and MQTT connection status. It contains no HAP PIN/setup URI, broker password, media payload, frame, local fixture path, or credentials. Video processing remains UNKNOWN_NOT_VERIFIED unless source-to-output evidence passes the documented threshold. HAP advertises PCMA mono 8 kHz live audio; end-to-end playback remains unverified.\n',
    };
    if (Object.values(contents).reduce((sum, content) => sum + Buffer.byteLength(content), 0) > 8_000_000) throw new Error('Diagnostic input exceeds size limit');
    const entries = Object.fromEntries(Object.entries(contents).map(([name, content]) => [name, strToU8(content)]));
    const bytes = zipSync(entries);
    if (bytes.length > 8_000_000) throw new Error('Diagnostic export exceeds size limit');
    const directory = join(this.root, 'diagnostics');
    await mkdir(directory, { recursive: true, mode: 0o700 }); await chmod(directory, 0o700);
    const filename = `homekit4k-diagnostic-${manifest.generatedAt.replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.zip`;
    const filePath = join(directory, filename);
    await writeFile(filePath, bytes, { flag: 'wx', mode: 0o600 });
    const previous = (await readdir(directory)).filter(n => n !== filename && /^homekit4k-diagnostic-[\w.-]+\.zip$/.test(n)).sort();
    await Promise.all(previous.slice(0, Math.max(0, previous.length - 2)).map(n => unlink(join(directory, n))));
    return { filePath, filename, manifest };
  }
}
