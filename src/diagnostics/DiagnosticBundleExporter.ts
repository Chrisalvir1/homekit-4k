import { mkdir, chmod, open, readdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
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
  async exportLog(text: string, requestedFilename: string): Promise<{ filePath: string; filename: string }> {
    if (Buffer.byteLength(text) > 4_500_000) throw new Error('Diagnostic log exceeds the 4.5 MB download limit');
    if (!requestedFilename.endsWith('.log.txt')) throw new Error('Diagnostic log filename must end in .log.txt');
    const stem = requestedFilename.slice(0, -'.log.txt'.length).replace(/[^a-z0-9._-]/giu, '_').slice(0, 100);
    const filename = `${stem}.log.txt`;
    const directory = join(this.root, 'diagnostics');
    await mkdir(directory, { recursive: true, mode: 0o700 }); await chmod(directory, 0o700);
    const filePath = join(directory, `${randomUUID()}-${filename}`);
    await this.writeFile(filePath, text);
    return { filePath, filename };
  }
  /** Only files in this plugin's private export directory can be discarded. */
  async discard(filePath: string): Promise<void> {
    if (dirname(resolve(filePath)) !== resolve(this.root, 'diagnostics')) throw new Error('Invalid diagnostic export path');
    try { await unlink(filePath); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  private async writeFile(filePath: string, data: string | Uint8Array): Promise<void> {
    // Exclusive open establishes ownership before cleanup is allowed. An
    // EEXIST/open failure must never remove someone else's existing file.
    const handle = await open(filePath, 'wx', 0o600);
    const errors: unknown[] = [];
    try { await handle.writeFile(data); } catch (error) { errors.push(error); }
    try { await handle.close(); } catch (error) { errors.push(error); }
    if (errors.length) await this.discardFailed(filePath, errors.length === 1 ? errors[0]
      : new AggregateError(errors, 'Diagnostic write and close failed'));
  }
  private async discardFailed(filePath: string, error: unknown): Promise<never> {
    try { await this.discard(filePath); }
    catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Diagnostic export and cleanup failed'); }
    throw error;
  }
  private async write(snapshot: AdminSnapshot, counters: unknown) {
    // Redact each top-level section with its own node budget so a full
    // diagnostic ring buffer cannot exhaust the node budget and replace
    // `accessories` with "[ENTRY LIMIT]" before `.map(...)`.
    const versions = this.redactor.redact(snapshot.versions) as AdminSnapshot['versions'];
    const accessories = Array.isArray(snapshot.accessories) ? snapshot.accessories : [];
    const diagnostics = Array.isArray(snapshot.diagnostics) ? snapshot.diagnostics : [];
    const files = ['manifest.json', 'environment.json', 'cameras.json', 'sessions.json', 'accessories.json', 'ptz-diagnostics.json',
      'mqtt-diagnostics.json', 'errors.json', 'plugin.log', 'video-diagnostics.json', 'audio-diagnostics.json', 'diagnostic-summary.txt'];
    const manifest: BundleManifest = { schemaVersion: 1, generatedAt: new Date().toISOString(), phase: 4,
      evidence: 'BOUNDED_AV_SAMPLE_SUMMARIES', files, redaction: 'SecretRedactor; aggregate video digests only; no SDP, media payloads, frames, fixture paths, URLs or credentials', version: versions };
    const json = (v: unknown) => JSON.stringify(this.redactor.redact(v), null, 2);
    const contents: Record<string, string> = {
      'manifest.json': json(manifest), 'environment.json': json(snapshot.overview), 'cameras.json': json(snapshot.cameras),
      'sessions.json': json(snapshot.sessions), 'errors.json': json({ events: diagnostics.filter(e => ['ERROR', 'WARN'].includes(e.severity)), counters }),
      'accessories.json': json(accessories),
      'ptz-diagnostics.json': json(accessories.map(item => ({ cameraId: item.cameraId, ptz: item.ptz ?? null }))),
      'mqtt-diagnostics.json': json(snapshot.mqtt ?? null),
      'video-diagnostics.json': json(snapshot.videoDiagnostics), 'audio-diagnostics.json': json(snapshot.audioDiagnostics),
      'plugin.log': diagnostics.map(e => json(e).replaceAll('\n', '')).join('\n'),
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
    await this.writeFile(filePath, bytes);
    try {
      const previous = (await readdir(directory)).filter(n => n !== filename && /^homekit4k-diagnostic-[\w.-]+\.zip$/.test(n)).sort();
      for (const name of previous.slice(0, Math.max(0, previous.length - 2))) await this.discard(join(directory, name));
      return { filePath, filename, manifest };
    } catch (error) { return this.discardFailed(filePath, error); }
  }
}
