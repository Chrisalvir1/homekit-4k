import type { VideoEvidence } from '../types/media.ts';
export class VideoEvidenceCollector {
  private readonly bySession = new Map<string, VideoEvidence[]>();
  constructor(private readonly maxSessions = 256, private readonly maxPerSession = 64) {}
  add(evidence: VideoEvidence): void {
    if (!evidence.sessionId || !Number.isFinite(Date.parse(evidence.observedAt))) throw new TypeError('Invalid video evidence correlation');
    if (evidence.kind === 'BITSTREAM_COMPARISON' && (!/^[a-f0-9]{64}$/i.test(evidence.inputAccessUnitDigest) ||
      !/^[a-f0-9]{64}$/i.test(evidence.outputAccessUnitDigest) || !Number.isSafeInteger(evidence.matchedAccessUnits) || evidence.matchedAccessUnits < 0)) {
      throw new TypeError('Invalid compressed access-unit comparison');
    }
    if (!this.bySession.has(evidence.sessionId) && this.bySession.size >= this.maxSessions) {
      const oldest = this.bySession.keys().next().value;
      if (oldest) this.bySession.delete(oldest);
    }
    const list = this.bySession.get(evidence.sessionId) ?? [];
    if (list.length >= this.maxPerSession) return;
    // Store only the typed, bounded evidence fields; no packets, frames or SDP.
    list.push(structuredClone(evidence)); this.bySession.set(evidence.sessionId, list);
  }
  forSession(sessionId: string): VideoEvidence[] { return (this.bySession.get(sessionId) ?? []).map(item => structuredClone(item)); }
  snapshot(): Record<string, VideoEvidence[]> {
    return Object.fromEntries([...this.bySession].map(([id, items]) => [id, items.map(item => structuredClone(item))]));
  }
  remove(sessionId: string): void { this.bySession.delete(sessionId); }
  clear(): void { this.bySession.clear(); }
}
