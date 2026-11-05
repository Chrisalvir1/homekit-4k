import type { LogRecord } from '../types/diagnostics.ts';

const MAX_LINES = 10_000;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_LINE_BYTES = 8 * 1024;

class LogRing {
  private readonly lines: string[] = [];
  private bytes = 0;

  push(line: string): void {
    let bounded = line;
    if (Buffer.byteLength(bounded) > MAX_LINE_BYTES) {
      bounded = JSON.stringify({ truncated: true, originalBytes: Buffer.byteLength(line), preview: line.slice(0, MAX_LINE_BYTES - 128) });
    }
    const size = Buffer.byteLength(bounded);
    while (this.lines.length >= MAX_LINES || (this.bytes + size > MAX_BYTES && this.lines.length > 0)) {
      this.bytes -= Buffer.byteLength(this.lines.shift()!);
    }
    this.lines.push(bounded);
    this.bytes += size;
  }

  latest(limit: number): string[] {
    return this.lines.slice(-Math.max(0, Math.min(MAX_LINES, Math.floor(limit))));
  }
}

/** Bounded JSONL history: one interleaved global stream and independent camera streams. */
export class DiagnosticLogStore {
  private readonly all = new LogRing();
  private readonly cameras = new Map<string, LogRing>();

  append(record: LogRecord): void {
    const line = JSON.stringify(record);
    this.all.push(line);
    if (!record.cameraId) return;
    let ring = this.cameras.get(record.cameraId);
    if (!ring) {
      ring = new LogRing();
      this.cameras.set(record.cameraId, ring);
    }
    ring.push(line);
  }

  lines(cameraId?: string, limit = MAX_LINES): string[] {
    return (cameraId ? this.cameras.get(cameraId) : this.all)?.latest(limit) ?? [];
  }

  text(cameraId?: string, limit = MAX_LINES): string {
    return this.lines(cameraId, limit).join('\n');
  }
}
