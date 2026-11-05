import type { LogInput, LogRecord } from '../types/diagnostics.ts';
import { StructuredLogger } from './StructuredLogger.ts';
import { RateLimitedLogger } from './RateLimitedLogger.ts';
import { DiagnosticModeStore } from './DiagnosticModeStore.ts';
import { HomeKit4KError } from '../errors/errors.ts';
import { AtomicJsonStore } from '../persistence/AtomicJsonStore.ts';
import { DiagnosticLogStore } from './DiagnosticLogStore.ts';
import { join } from 'node:path';
export class Diagnostics {
  private readonly events: LogRecord[] = [];
  readonly modes = new DiagnosticModeStore();
  readonly logs = new DiagnosticLogStore();
  readonly logger: StructuredLogger;
  readonly limited: RateLimitedLogger;
  private readonly modeStore?: AtomicJsonStore<ReturnType<DiagnosticModeStore['snapshot']>>;
  constructor(sink: (record: LogRecord) => void = () => undefined, private readonly capacity = 500, root?: string) {
    if (root) this.modeStore = new AtomicJsonStore(join(root, 'config', 'diagnostics.json'),
      () => ({ schemaVersion: 1, settings: [] }), value => {
        const validator = new DiagnosticModeStore(); validator.restore(value); return validator.snapshot();
      });
    this.logger = new StructuredLogger(record => {
      this.events.push(record);
      if (this.events.length > this.capacity) this.events.shift();
      try { sink(record); } catch { /* A logging sink must not take down camera sessions. */ }
    }, this.modes, undefined, undefined, record => this.logs.append(record));
    this.limited = new RateLimitedLogger(this.logger);
  }
  async initializeModes(): Promise<void> { if (this.modeStore) this.modes.restore(await this.modeStore.read()); }
  async persistModes(): Promise<void> { await this.modeStore?.update(() => this.modes.snapshot()); }
  error(error: unknown, attribution: Partial<Pick<LogInput, 'cameraId' | 'sourceId' | 'sessionId' | 'component' | 'stage'>> = {}): void {
    const errorContext = error instanceof HomeKit4KError ? error.context : undefined;
    this.limited.log({ severity: 'ERROR', message: error instanceof Error ? error.message : 'Unknown error',
      component: errorContext?.component ?? attribution.component ?? 'core', stage: errorContext?.stage ?? attribution.stage ?? 'unknown',
      cameraId: errorContext?.cameraId ?? attribution.cameraId, sourceId: errorContext?.sourceId ?? attribution.sourceId,
      sessionId: errorContext?.sessionId ?? attribution.sessionId, errorCode: errorContext?.code, details: error });
  }
  snapshot(): LogRecord[] { return structuredClone(this.events); }
  close(): void { this.limited.flush(); }
}
