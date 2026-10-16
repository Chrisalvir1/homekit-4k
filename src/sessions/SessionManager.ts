import { createSessionId } from './SessionId.ts';
import type { SessionContext, SessionMode, Protocol } from '../types/sessions.ts';
import type { StreamProcessingMode } from '../types/media.ts';
import { StreamProcessingMode as Mode } from '../types/media.ts';
import { withTimeout } from './resilience.ts';
import { HomeKit4KError } from '../errors/errors.ts';
export interface SessionView extends SessionContext {
  state: 'ACTIVE' | 'CLOSED';
  videoProcessing: StreamProcessingMode;
  audioProcessing: StreamProcessingMode;
  durationMs: number;
}
interface Entry { view: SessionView; abort: AbortController; cleanup: Set<(signal: AbortSignal) => void | Promise<void>>; closing?: Promise<void> }
export class SessionManager {
  private readonly entries = new Map<string, Entry>();
  private generation = 0;
  constructor(private readonly now = () => new Date(), private readonly limit = 256, private readonly cleanupTimeoutMs = 2000) {}
  create(cameraId: string, sourceId: string, mode: SessionMode, protocol: Protocol): SessionContext {
    if (this.entries.size >= this.limit) throw new Error('Session capacity reached');
    const context: SessionContext = { cameraId, sourceId, mode, protocol, sessionId: createSessionId(),
      sessionGeneration: ++this.generation, startTime: this.now().toISOString() };
    this.entries.set(context.sessionId, { view: { ...context, state: 'ACTIVE',
      videoProcessing: Mode.UNKNOWN_NOT_VERIFIED, audioProcessing: Mode.UNKNOWN_NOT_VERIFIED, durationMs: 0 },
      abort: new AbortController(), cleanup: new Set() });
    return { ...context };
  }
  signal(id: string): AbortSignal { return this.entry(id).abort.signal; }
  own(id: string, cleanup: (signal: AbortSignal) => void | Promise<void>): void { this.entry(id).cleanup.add(cleanup); }
  snapshot(): SessionView[] { return [...this.entries.values()].map(entry => ({ ...entry.view,
    durationMs: Math.max(0, this.now().getTime() - Date.parse(entry.view.startTime)) })); }
  async close(id: string): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.closing ??= Promise.resolve().then(async () => {
      entry.abort.abort();
      entry.view.state = 'CLOSED';
      const results = await Promise.allSettled([...entry.cleanup].map(fn => withTimeout(signal => Promise.resolve().then(() => fn(signal)), this.cleanupTimeoutMs)));
      entry.cleanup.clear();
      this.entries.delete(id);
      const errors = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (errors.length) throw new HomeKit4KError('Session cleanup failed', { code: 'SESSION_CLEANUP_FAILED',
        component: 'sessions', stage: 'cleanup', cameraId: entry.view.cameraId, sessionId: id,
        cause: new AggregateError(errors.map(r => r.reason), 'Resource cleanup failures') });
    });
    return entry.closing;
  }
  async closeCamera(cameraId: string): Promise<PromiseSettledResult<void>[]> {
    return Promise.allSettled(this.snapshot().filter(s => s.cameraId === cameraId).map(s => this.close(s.sessionId)));
  }
  async closeAll(): Promise<PromiseSettledResult<void>[]> { return Promise.allSettled([...this.entries.keys()].map(id => this.close(id))); }
  private entry(id: string): Entry {
    const entry = this.entries.get(id);
    if (!entry || entry.closing) throw new Error('Session unavailable');
    return entry;
  }
}
