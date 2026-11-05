import type { LogInput } from '../types/diagnostics.ts';
import { StructuredLogger } from './StructuredLogger.ts';
import { SecretRedactor } from './SecretRedactor.ts';
interface Repeat { input: LogInput; first: number; last: number; count: number; emitted: number; reportedAt: number }
export class RateLimitedLogger {
  private readonly groups = new Map<string, Repeat>();
  private readonly redactor = new SecretRedactor();
  constructor(private readonly logger: StructuredLogger, private readonly now = Date.now,
    private readonly windowMs = 30_000, private readonly capacity = 256) {}
  log(input: LogInput): void {
    const safe = this.redactor.redact(input) as LogInput;
    const normalized = safe.message.replace(/\b\d+\b/g, '#');
    const key = JSON.stringify([safe.cameraId ?? 'unknown', safe.sensorId, safe.sourceId, safe.sessionId,
      safe.severity, safe.origin, safe.component, safe.stage, safe.errorCode ?? normalized]);
    const now = this.now();
    let group = this.groups.get(key);
    if (!group) {
      if (this.groups.size >= this.capacity) {
        const first = this.groups.keys().next().value!;
        this.emit(this.groups.get(first)!); this.groups.delete(first);
      }
      group = { input: safe, first: now, last: now, count: 1, emitted: 1, reportedAt: now };
      this.groups.set(key, group);
      this.logger.log(safe);
      return;
    }
    this.logger.captureEvent(safe);
    group.last = now; group.count++;
    if (now - group.reportedAt >= this.windowMs && group.count > group.emitted) this.emit(group);
  }
  flush(): void { for (const group of this.groups.values()) this.emit(group); this.groups.clear(); }
  snapshot() {
    return [...this.groups.values()].map(g => ({ cameraId: g.input.cameraId, component: g.input.component,
      stage: g.input.stage, errorCode: g.input.errorCode, message: g.input.message,
      occurrences: g.count, first: new Date(g.first).toISOString(), last: new Date(g.last).toISOString() }));
  }
  private emit(group: Repeat): void {
    if (group.count <= group.emitted) return;
    this.logger.log({ ...group.input, message: 'Repeated diagnostic event', details: {
      occurrences: group.count, first: new Date(group.first).toISOString(), last: new Date(group.last).toISOString(),
    } });
    group.emitted = group.count;
    group.reportedAt = this.now();
  }
}
