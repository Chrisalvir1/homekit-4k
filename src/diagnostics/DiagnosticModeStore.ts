import type { DiagnosticMode, Severity } from '../types/diagnostics.ts';
interface Setting { mode: DiagnosticMode; previous: DiagnosticMode; expiresAt?: number }
const rank: Record<Severity, number> = { ERROR: 0, WARN: 0, INFO: 1, DEBUG: 2, TRACE: 3 };
const threshold: Record<DiagnosticMode, number> = { OFF: -1, NORMAL: 1, VERBOSE: 2, TRACE: 3 };
export class DiagnosticModeStore {
  private settings = new Map<string, Setting>();
  constructor(private readonly now = Date.now) {}
  snapshot(): { schemaVersion: 1; settings: [string, Setting][] } {
    return { schemaVersion: 1, settings: structuredClone([...this.settings]) };
  }
  restore(value: unknown): void {
    if (!value || typeof value !== 'object' || !('schemaVersion' in value) || value.schemaVersion !== 1 ||
      !('settings' in value) || !Array.isArray(value.settings) || value.settings.length > 1000) throw new Error('Invalid diagnostic settings');
    const settings = new Map<string, Setting>();
    for (const row of value.settings as unknown[]) {
      if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string' || !row[0] ||
        !row[1] || typeof row[1] !== 'object') throw new Error('Invalid diagnostic scope');
      const entry = row[1] as Setting;
      if (!Object.hasOwn(threshold, entry.mode) || !Object.hasOwn(threshold, entry.previous) ||
        (entry.expiresAt !== undefined && (!Number.isFinite(entry.expiresAt) || entry.expiresAt < 0)) ||
        (entry.mode === 'TRACE' && (entry.expiresAt === undefined || entry.previous === 'TRACE'))) throw new Error('Invalid diagnostic expiration');
      settings.set(row[0], { mode: entry.mode, previous: entry.previous, expiresAt: entry.expiresAt });
    }
    this.settings = settings;
  }
  get(cameraId?: string): DiagnosticMode {
    const key = cameraId ?? '*';
    const setting = this.settings.get(key);
    if (!setting) return cameraId ? this.get() : 'NORMAL';
    if (setting.expiresAt !== undefined && this.now() >= setting.expiresAt) {
      this.settings.set(key, { mode: setting.previous, previous: setting.previous });
      return setting.previous;
    }
    return setting.mode;
  }
  set(mode: DiagnosticMode, cameraId?: string, minutes?: 15 | 30 | 60): void {
    if (!Object.hasOwn(threshold, mode) || (minutes !== undefined && ![15, 30, 60].includes(minutes))) throw new Error('Invalid diagnostic mode');
    if (mode === 'TRACE' && minutes === undefined) throw new Error('TRACE requires expiration');
    const previous = this.get(cameraId);
    const old = this.settings.get(cameraId ?? '*');
    this.settings.set(cameraId ?? '*', { mode,
      previous: old?.expiresAt !== undefined ? old.previous : previous,
      expiresAt: minutes === undefined ? undefined : this.now() + minutes * 60_000 });
  }
  allows(severity: Severity, cameraId?: string): boolean { return rank[severity] <= threshold[this.get(cameraId)]; }
}
