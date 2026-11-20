import { randomUUID } from 'node:crypto';
import type { ProbeStream } from '@camera.ui/sdk';
import type { CameraUiAdapter, CameraVideoSourceRef } from '../camera-ui/CameraUiAdapter.ts';
import type { VideoRequirement, VideoRouteCapabilities, VideoSessionPlan, VideoSourceInspection, VideoSourceRole } from '../types/media.ts';
import { SourceInspector } from './SourceInspector.ts';
import { SourceSelector } from './SourceSelector.ts';
import { VideoPolicy } from './VideoPolicy.ts';
import { VideoEvidenceCollector } from './VideoEvidenceCollector.ts';
import { VideoSessionManager } from './VideoSessionManager.ts';

interface CacheEntry { value: VideoSourceInspection; expiresAt: number }
export class NativeVideoEngine {
  private readonly cache = new Map<string, CacheEntry>();
  readonly sessions = new VideoSessionManager();
  constructor(private readonly host: CameraUiAdapter, private readonly inspector = new SourceInspector(),
    private readonly selector = new SourceSelector(), private readonly policy = new VideoPolicy(),
    readonly evidence = new VideoEvidenceCollector(), private readonly now = () => Date.now(),
    private readonly cacheTtlMs = 5 * 60_000, private readonly cacheLimit = 256) {}

  async inspectCamera(cameraId: string, options: { probeSourceId?: string; refresh?: boolean; signal?: AbortSignal } = {}): Promise<VideoSourceInspection[]> {
    const sources = this.host.videoSources(cameraId);
    const inspected: VideoSourceInspection[] = [];
    for (const source of sources) {
      options.signal?.throwIfAborted();
      const key = `${cameraId}\0${source.sourceId}`;
      const cached = this.cache.get(key);
      if (!options.probeSourceId && cached && cached.expiresAt > this.now()) { inspected.push(cached.value); continue; }
      let probe: ProbeStream | undefined;
      let status: VideoSourceInspection['probeStatus'] = 'NOT_REQUESTED';
      const warnings: string[] = [];
      let probeStartedAt = this.now();
      if (options.probeSourceId === source.sourceId) {
        probeStartedAt = this.now();
        this.host.reportDiagnostic({ severity: 'DEBUG', component: 'camera-ui', stage: 'video-source-probe-start',
          cameraId, sourceId: source.sourceId, message: 'Starting Camera.UI video source probe',
          details: { refresh: options.refresh ?? false, declaredCodec: source.declaredCodec ?? 'UNKNOWN' } });
        try {
          probe = await this.host.probeVideoSource(cameraId, source.sourceId, { signal: options.signal, refresh: options.refresh });
          status = probe ? probe.video.length ? 'AVAILABLE' : 'UNAVAILABLE' : 'UNAVAILABLE';
        } catch (error) {
          status = error instanceof Error && error.name === 'TimeoutError' ? 'TIMED_OUT' : 'FAILED';
          warnings.push(status === 'TIMED_OUT' ? 'Probe wait timed out; Camera.UI controls the underlying probe lifetime.' : 'Camera.UI probe failed; error details were omitted from video metadata.');
          this.host.reportDiagnostic({ severity: status === 'TIMED_OUT' ? 'WARN' : 'ERROR', component: 'camera-ui',
            stage: 'video-source-probe-failed', cameraId, sourceId: source.sourceId,
            message: error instanceof Error ? error.message : 'Camera.UI video source probe failed',
            details: { status, refresh: options.refresh ?? false, durationMs: Math.max(0, this.now() - probeStartedAt), error } });
        }
      }
      let value = this.inspector.inspect({ sourceId: source.sourceId, role: source.role, roles: source.roles,
        declaredCodec: source.declaredCodec, probe });
      if (options.refresh && options.probeSourceId === source.sourceId && status === 'AVAILABLE' &&
        value.codec?.value === 'H264' && value.codec.provenance === 'PROBED' && (!value.width || !value.height)) {
        const measured = await this.host.measureH264Frame?.(cameraId, source.sourceId);
        options.signal?.throwIfAborted();
        if (measured) {
          const observedAt = new Date(this.now()).toISOString();
          value = { ...value, width: { value: measured.width, provenance: 'PROBED', observedAt },
            height: { value: measured.height, provenance: 'PROBED', observedAt } };
        }
      }
      if (status !== value.probeStatus || warnings.length) value = { ...value, probeStatus: status, warnings: [...value.warnings, ...warnings] };
      if (options.probeSourceId === source.sourceId) this.host.reportDiagnostic({
        severity: status === 'AVAILABLE' && value.codec?.provenance === 'PROBED' ? 'DEBUG' : 'WARN',
        component: 'media', stage: 'video-source-probe-result', cameraId, sourceId: source.sourceId,
        message: 'Camera.UI video source probe completed', details: { durationMs: Math.max(0, this.now() - probeStartedAt),
          declaredCodec: source.declaredCodec ?? 'UNKNOWN', probeStatus: value.probeStatus, codec: value.codec,
          width: value.width, height: value.height, fps: value.fps, warnings: value.warnings } });
      if (status !== 'FAILED' && status !== 'TIMED_OUT') this.setCache(key, value);
      inspected.push(value);
    }
    return inspected;
  }

  async plan(input: { cameraId: string; requestedRole: VideoSourceRole; route: VideoRequirement['requestedRoute'];
    routeCapabilities?: VideoRouteCapabilities; probeSourceId?: string; signal?: AbortSignal }): Promise<VideoSessionPlan> {
    const sources = await this.inspectCamera(input.cameraId, { probeSourceId: input.probeSourceId, signal: input.signal });
    const selection = this.selector.select(sources, input.requestedRole, input.routeCapabilities);
    const decision = this.policy.decidePlan(selection.selected, {
      cameraId: input.cameraId, requestedRole: input.requestedRole, requestedRoute: input.route,
      routeCapabilities: input.routeCapabilities,
    }, selection.alternatives);
    if (selection.selected && decision.reasonCode === 'EVIDENCE_INSUFFICIENT') {
      decision.reason = `${selection.reason} ${decision.reason}`;
    }
    const plan: VideoSessionPlan = { sessionId: `HK4K-VIDEO-${randomUUID()}`, cameraId: input.cameraId,
      ...(selection.selected ? { sourceId: selection.selected.sourceId } : {}), route: input.route, decision, audioEnabled: false,
      state: 'CREATED', createdAt: new Date(this.now()).toISOString(),
      errors: [],
      warnings: ['Planning only: this engine does not open streams, create HAP services, or publish accessories.'] };
    this.sessions.add(plan);
    return structuredClone(plan);
  }
  snapshot(): VideoSessionPlan[] { return this.sessions.snapshot(); }
  stopPlan(sessionId: string): void {
    if (!this.sessions.stop(sessionId)) return;
    this.evidence.remove(sessionId);
  }
  clear(): void { this.cache.clear(); this.sessions.clear(); this.evidence.clear(); }
  private setCache(key: string, value: VideoSourceInspection): void {
    this.cache.delete(key);
    while (this.cache.size >= this.cacheLimit) this.cache.delete(this.cache.keys().next().value ?? '');
    this.cache.set(key, { value: structuredClone(value), expiresAt: this.now() + this.cacheTtlMs });
  }
}

export type { CameraVideoSourceRef };
