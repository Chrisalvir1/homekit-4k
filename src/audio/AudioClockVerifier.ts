import type { AudioClockEvidence, AudioPacketObservation } from './AudioTypes.ts';
export class AudioClockVerifier {
  verify(packets: readonly AudioPacketObservation[], clockRate: number): AudioClockEvidence {
    if (!Number.isSafeInteger(clockRate) || clockRate <= 0 || packets.length > 4096) throw new RangeError('Invalid audio clock or observation bound');
    let expected = 0, observed = 0, gaps = 0, reordered = 0, errors = 0;
    const timestampAnomalies: AudioClockEvidence['timestampAnomalies'] = [];
    for (let i = 0; i < packets.length; i++) {
      const p = packets[i]!;
      if (!Number.isInteger(p.timestamp) || p.timestamp < 0 || p.timestamp > 0xffffffff ||
        !Number.isInteger(p.sequenceNumber) || p.sequenceNumber < 0 || p.sequenceNumber > 0xffff ||
        !Number.isFinite(p.packetDurationMs) || p.packetDurationMs <= 0 || p.packetDurationMs > 120 ||
        !Number.isFinite(p.receivedAtMs)) throw new Error('Malformed audio timing observation');
      if (i === 0) continue;
      const prev = packets[i - 1]!; const seq = (p.sequenceNumber - prev.sequenceNumber + 65536) % 65536;
      if (seq === 0 || seq > 32768) reordered++;
      else if (seq > 1) gaps += seq - 1;
      const want = prev.packetDurationMs * clockRate / 1000;
      const delta = (p.timestamp - prev.timestamp + 0x100000000) % 0x100000000;
      expected += want; observed += delta;
      if (Math.abs(delta - want) > 1) {
        errors++;
        if (timestampAnomalies.length < 16) timestampAnomalies.push({ packetIndex: i,
          previousSequenceNumber: prev.sequenceNumber, sequenceNumber: p.sequenceNumber,
          expectedDeltaTicks: want, observedDeltaTicks: delta });
      }
    }
    const first = packets[0], last = packets.at(-1);
    const duration = packets.reduce((sum, p) => sum + p.packetDurationMs, 0);
    const wall = first && last ? last.receivedAtMs - first.receivedAtMs + last.packetDurationMs : 0;
    return { verificationScope: 'RTP_TIMESTAMP_CONTINUITY_ONLY',
      status: packets.length < 2 ? 'UNKNOWN_NOT_VERIFIED' : reordered ? 'TIMESTAMP_DISCONTINUITY' : gaps ? 'SEQUENCE_GAP' : errors ? 'CLOCK_RATE_MISMATCH' : 'VERIFIED',
      clockRate, packetCount: packets.length, firstTimestamp: first?.timestamp, lastTimestamp: last?.timestamp,
      expectedTimestampDelta: expected, observedTimestampDelta: observed, payloadDurationMs: duration,
      wallClockDurationMs: wall, sequenceGaps: gaps, reorderedPackets: reordered,
      timestampErrors: errors, timestampAnomalies, timestampAnomaliesTruncated: errors > timestampAnomalies.length,
      durationDriftMs: wall - duration };
  }
}
