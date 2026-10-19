import { randomUUID, randomBytes } from 'node:crypto';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import { HevcRtpAssembler } from '../media/HevcRtpAssembler.ts';
import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';
import { withTimeout } from '../sessions/resilience.ts';

export interface ConcurrentTierSource { sourceId: string; source: CameraDeviceSource }
export interface ConcurrentTierSessionEvidence {
  sessionId: string; sourceId: string; status: 'PASS' | 'FAIL'; packetCount: number; accessUnitCount: number;
  incompleteAccessUnits: number; lostPackets: number; firstPacketAtMs?: number; lastPacketAtMs?: number; error?: string;
}
export interface ConcurrentTierProbeEvidence {
  runId: string; attemptId: string; observedAt: string; durationMs: number;
  result: 'PASS' | 'FAIL'; sourceIds: string[]; overlappingPacketWindowMs: number; sessions: ConcurrentTierSessionEvidence[];
}

type ActiveSession = { sourceId: string; sessionId: string; session: RtpSession; assembler: HevcRtpAssembler;
  disposables: Array<{ dispose(): void }>; packetCount: number; firstPacketAtMs?: number; lastPacketAtMs?: number; error?: string };

/** Proves three SDK source sessions deliver complete HEVC RTP at the same time; it does not prove passthrough. */
export async function captureConcurrentHevcTiers(sources: readonly ConcurrentTierSource[], durationMs = 1_500): Promise<ConcurrentTierProbeEvidence> {
  if (sources.length !== 3 || new Set(sources.map(source => source.sourceId)).size !== 3 ||
    sources.some(source => !source.sourceId.trim()) || !Number.isSafeInteger(durationMs) || durationMs < 500 || durationMs > 5_000) {
    throw new Error('Concurrent HEVC probe requires three distinct sources and a bounded capture duration');
  }
  const runId = `HK4K-HKSV3-${randomUUID()}`; const attemptId = randomUUID();
  const active: ActiveSession[] = []; const redactor = new SecretRedactor();
  const safeError = (error: unknown) => redactor.text(error instanceof Error ? error.message : String(error)).replace(/rtsps?:\/\/[^\s"']+/giu, '[STREAM_URL]').slice(0, 300);
  const captureStartedAt = performance.now();
  try {
    for (const source of sources) {
      const url = source.source.generateRTSPUrl({ video: true, audio: false, backchannel: false, gop: true });
      const session = source.source.createRtpSession(url); const item: ActiveSession = { sourceId: source.sourceId,
        sessionId: `HK4K-HKSV3-TIER-${randomUUID()}`, session, assembler: new HevcRtpAssembler(), disposables: [], packetCount: 0 };
      item.disposables.push(session.onVideoRtp.subscribe((packet: RtpPacket) => {
        const at = performance.now(); item.firstPacketAtMs ??= at; item.lastPacketAtMs = at; item.packetCount++;
        try { item.assembler.push({ payload: Buffer.from(packet.payload), timestamp: packet.header.timestamp,
          sequenceNumber: packet.header.sequenceNumber, marker: packet.header.marker }); }
        catch (error) { item.error ??= safeError(error); }
      }));
      item.disposables.push(session.onError.subscribe(error => { item.error ??= safeError(error); }));
      active.push(item);
    }
    const starts = await Promise.allSettled(active.map(item => withTimeout(() => item.session.startStream({ video: {
      mtu: 1200, payloadType: 98, ssrc: randomBytes(4).readUInt32BE(0) || 1,
    } }), 8_000)));
    starts.forEach((result, index) => { if (result.status === 'rejected') active[index]!.error ??= safeError(result.reason); });
    if (starts.every(result => result.status === 'fulfilled')) await new Promise(resolve => setTimeout(resolve, durationMs));
  } catch (error) {
    if (active.length) active[0]!.error ??= safeError(error);
  } finally {
    for (const item of active) for (const disposable of item.disposables) {
      try { disposable.dispose(); } catch (error) { item.error ??= safeError(error); }
    }
    const stops = await Promise.allSettled(active.map(item => withTimeout(() => item.session.stop(), 5_000)));
    stops.forEach((result, index) => { if (result.status === 'rejected') active[index]!.error ??= safeError(result.reason); });
  }
  const sessions = active.map(item => {
    const parsed = item.assembler.finish();
    const status = item.packetCount > 0 && parsed.accessUnitCount > 0 && parsed.incompleteAccessUnits === 0 && parsed.lostPackets === 0 && !item.error ? 'PASS' as const : 'FAIL' as const;
    return { sessionId: item.sessionId, sourceId: item.sourceId, status, packetCount: item.packetCount,
      accessUnitCount: parsed.accessUnitCount, incompleteAccessUnits: parsed.incompleteAccessUnits,
      lostPackets: parsed.lostPackets, firstPacketAtMs: item.firstPacketAtMs, lastPacketAtMs: item.lastPacketAtMs,
      ...(item.error ? { error: item.error } : {}) };
  });
  const starts = sessions.flatMap(session => session.firstPacketAtMs === undefined ? [] : [session.firstPacketAtMs]);
  const ends = sessions.flatMap(session => session.lastPacketAtMs === undefined ? [] : [session.lastPacketAtMs]);
  const overlappingPacketWindowMs = starts.length === 3 && ends.length === 3 ? Math.max(0, Math.min(...ends) - Math.max(...starts)) : 0;
  if (overlappingPacketWindowMs < 200) for (const session of sessions) session.status = 'FAIL';
  return { runId, attemptId, observedAt: new Date().toISOString(), durationMs: performance.now() - captureStartedAt,
    result: sessions.length === 3 && overlappingPacketWindowMs >= 200 && sessions.every(session => session.status === 'PASS') ? 'PASS' : 'FAIL',
    sourceIds: sources.map(source => source.sourceId), overlappingPacketWindowMs, sessions };
}
