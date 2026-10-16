import type { LogRecord } from '../types/diagnostics.ts';
import { StructuredLogger } from './StructuredLogger.ts';
import { RateLimitedLogger } from './RateLimitedLogger.ts';
import { DiagnosticModeStore } from './DiagnosticModeStore.ts';
import { HomeKit4KError } from '../errors/errors.ts';
export class Diagnostics {
  private readonly events: LogRecord[] = [];
  readonly modes = new DiagnosticModeStore();
  readonly logger: StructuredLogger;
  readonly limited: RateLimitedLogger;
  constructor(sink: (record: LogRecord) => void = () => undefined, private readonly capacity = 500) {
    this.logger = new StructuredLogger(record => {
      this.events.push(record);
      if (this.events.length > this.capacity) this.events.shift();
      try { sink(record); } catch { /* A logging sink must not take down camera sessions. */ }
    }, this.modes);
    this.limited = new RateLimitedLogger(this.logger);
  }
  error(error: unknown): void {
    const context = error instanceof HomeKit4KError ? error.context : undefined;
    this.limited.log({ severity: 'ERROR', message: error instanceof Error ? error.message : 'Unknown error',
      component: context?.component ?? 'core', stage: context?.stage ?? 'unknown',
      cameraId: context?.cameraId, sessionId: context?.sessionId, errorCode: context?.code, details: error });
  }
  snapshot(): LogRecord[] { return structuredClone(this.events); }
  close(): void { this.limited.flush(); }
}
