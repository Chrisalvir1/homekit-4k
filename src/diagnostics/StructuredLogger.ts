import { SecretRedactor } from './SecretRedactor.ts';
import { DiagnosticModeStore } from './DiagnosticModeStore.ts';
import type { LogInput, LogRecord } from '../types/diagnostics.ts';
export class StructuredLogger {
  constructor(private readonly sink: (record: LogRecord) => void,
    readonly modes = new DiagnosticModeStore(), private readonly redactor = new SecretRedactor(),
    private readonly now = () => new Date(), private readonly capture: (record: LogRecord) => void = () => undefined) {}
  log(input: LogInput): void {
    const safe = this.prepare(input);
    if (!safe) return;
    this.capture(safe);
    this.sink(safe);
  }
  /** Capture a rate-limited event in the detailed file history without writing each repeat to the host console. */
  captureEvent(input: LogInput): void {
    const safe = this.prepare(input);
    if (safe) this.capture(safe);
  }
  native(message: string): void {
    this.log({ message, severity: 'WARN', component: 'native', stage: 'unattributed', origin: 'unknown' });
  }
  private prepare(input: LogInput): LogRecord | undefined {
    if (!this.modes.allows(input.severity, input.cameraId)) return undefined;
    return this.redactor.redact({ ...input, timestamp: this.now().toISOString() }) as LogRecord;
  }
}
