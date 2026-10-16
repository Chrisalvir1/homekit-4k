import type { VideoSessionPlan } from '../types/media.ts';
import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';

const NEXT: Record<VideoSessionPlan['state'], readonly VideoSessionPlan['state'][]> = {
  CREATED: ['PREPARING', 'STOPPING', 'FAILED'],
  PREPARING: ['READY', 'STOPPING', 'FAILED'],
  READY: ['STREAMING', 'STOPPING', 'FAILED'],
  STREAMING: ['STOPPING', 'FAILED'],
  STOPPING: ['STOPPED', 'FAILED'],
  STOPPED: [],
  FAILED: ['STOPPING', 'STOPPED'],
};

/** Tracks a video plan's lifecycle without opening streams or publishing HAP services. */
export class VideoSessionManager {
  private readonly sessions = new Map<string, VideoSessionPlan>();
  private readonly redactor = new SecretRedactor();

  add(plan: VideoSessionPlan): void {
    if (this.sessions.has(plan.sessionId)) throw new Error('Duplicate video session ID');
    if (this.sessions.size >= 256) this.sessions.delete(this.sessions.keys().next().value ?? '');
    this.sessions.set(plan.sessionId, structuredClone(plan));
  }

  transition(sessionId: string, state: VideoSessionPlan['state']): VideoSessionPlan {
    const plan = this.require(sessionId);
    if (plan.state === state) return structuredClone(plan);
    if (!NEXT[plan.state].includes(state)) throw new Error(`Invalid video session transition: ${plan.state} -> ${state}`);
    plan.state = state;
    if (state === 'STOPPED' || state === 'FAILED') plan.endTime = new Date().toISOString();
    return structuredClone(plan);
  }

  fail(sessionId: string, error: { code: string; message: string }): VideoSessionPlan {
    const plan = this.require(sessionId);
    if (plan.state === 'STOPPED') return structuredClone(plan);
    plan.errors.push({ code: this.redactor.text(error.code).slice(0, 80),
      message: this.redactor.text(error.message).slice(0, 500), timestamp: new Date().toISOString() });
    if (plan.state !== 'FAILED') return this.transition(sessionId, 'FAILED');
    return structuredClone(plan);
  }

  stop(sessionId: string): VideoSessionPlan | undefined {
    const plan = this.sessions.get(sessionId);
    if (!plan) return undefined;
    if (plan.state === 'STOPPED') return structuredClone(plan);
    if (plan.state !== 'STOPPING') this.transition(sessionId, 'STOPPING');
    return this.transition(sessionId, 'STOPPED');
  }

  snapshot(): VideoSessionPlan[] { return [...this.sessions.values()].map(plan => structuredClone(plan)); }
  clear(): void { this.sessions.clear(); }

  private require(sessionId: string): VideoSessionPlan {
    const plan = this.sessions.get(sessionId);
    if (!plan) throw new Error('Unknown video session');
    return plan;
  }
}
