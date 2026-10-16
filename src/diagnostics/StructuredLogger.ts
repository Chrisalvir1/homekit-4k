import { SecretRedactor } from './SecretRedactor.ts';
import { DiagnosticModeStore } from './DiagnosticModeStore.ts';
import type { LogInput, LogRecord } from '../types/diagnostics.ts';
export class StructuredLogger {
  constructor(private readonly sink: (record: LogRecord) => void,
    readonly modes = new DiagnosticModeStore(), private readonly redactor = new SecretRedactor(),
    private readonly now = () => new Date()) {}
  log(input: LogInput): void {
    if (!this.modes.allows(input.severity, input.cameraId)) return;
    const safe = this.redactor.redact({ ...input, timestamp: this.now().toISOString() }) as LogRecord;
    this.sink(safe);
  }
  native(message: string): void {
    this.log({ message, severity: 'WARN', component: 'native', stage: 'unattributed', origin: 'unknown' });
  }
}
