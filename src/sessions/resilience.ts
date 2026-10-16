import { TimeoutError } from '../errors/errors.ts';
export function backoff(attempt: number, baseMs = 1000, maxMs = 30_000): number {
  if (!Number.isSafeInteger(attempt) || attempt < 0) throw new RangeError('Invalid retry attempt');
  return Math.min(maxMs, baseMs * 2 ** Math.min(attempt, 30));
}
/** Cooperative timeout: operation must honor its signal. No automatic retries. */
export async function withTimeout<T>(operation: (signal: AbortSignal) => Promise<T>, ms: number, parent?: AbortSignal): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) throw new RangeError('Invalid timeout');
  const controller = new AbortController();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  signal.throwIfAborted();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => controller.abort(new TimeoutError('Operation deadline exceeded',
        { code: 'TIMEOUT', component: 'sessions', stage: 'deadline' })), ms);
    });
    return await Promise.race([Promise.resolve().then(() => operation(signal)), cancelled]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}
