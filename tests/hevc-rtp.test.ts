import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeAccessUnit } from '../src/media/AccessUnitDigest.ts';
import { HevcRtpAssembler } from '../src/media/HevcRtpAssembler.ts';
type Packet = Parameters<HevcRtpAssembler['push']>[0];
const packet = (sequenceNumber: number, timestamp: number, marker: boolean, ...bytes: number[]): Packet =>
  ({ sequenceNumber, timestamp, marker, payload: Buffer.from(bytes) });
const nal = (type: number, ...bytes: number[]): Buffer => Buffer.from([type << 1, 1, ...bytes]);
function ap(...nals: Buffer[]): Buffer {
  return Buffer.concat([Buffer.from([48 << 1, 1]), ...nals.flatMap(unit => {
    const length = Buffer.alloc(2); length.writeUInt16BE(unit.length); return [length, unit];
  })]);
}

test('HEVC RTP reconstructs single NAL and AP (type 48), excludes parameter-set placement', () => {
  const irap = nal(19, 1, 2, 3); const one = new HevcRtpAssembler();
  one.push({ sequenceNumber: 1, timestamp: 10, marker: true, payload: irap });
  const oneResult = one.finish(); assert.equal(oneResult.accessUnitCount, 1); assert.deepEqual(oneResult.keyframeIndices, [0]);

  const aggregate = new HevcRtpAssembler();
  aggregate.push({ sequenceNumber: 5, timestamp: 20, marker: true, payload: ap(nal(32, 0x10), nal(33, 0x20), irap) });
  const aggregateResult = aggregate.finish();
  assert.deepEqual(aggregateResult.accessUnitDigests, oneResult.accessUnitDigests);
  assert.deepEqual(aggregateResult.packetizationTypes, { single: 0, aggregation: 1, fragmentation: 0 });
  assert.deepEqual(aggregateResult.accessUnitNalTypes, [[32, 33, 19]]);
});

test('HEVC RTP reassembles FU type 49, groups by timestamp, marker and sequence wrap', () => {
  const expected = nal(19, 1, 2, 3, 4, 5); const assembler = new HevcRtpAssembler();
  assembler.push(packet(65535, 50, false, 49 << 1, 1, 0x80 | 19, 1, 2));
  assembler.push(packet(0, 50, false, 49 << 1, 1, 19, 3, 4));
  assembler.push(packet(1, 50, true, 49 << 1, 1, 0x40 | 19, 5));
  const result = assembler.finish();
  assert.deepEqual(result.accessUnitDigests, [normalizeAccessUnit('hevc', [expected]).digest]);
  assert.deepEqual(result.keyframeIndices, [0]); assert.deepEqual(result.packetizationTypes, { single: 0, aggregation: 0, fragmentation: 3 });
});

test('HEVC RTP detects missing FU fragments, invalid APs and timestamp/marker incompleteness', () => {
  const missing = new HevcRtpAssembler();
  missing.push(packet(1, 70, false, 49 << 1, 1, 0x80 | 19, 1, 2));
  missing.push(packet(3, 70, true, 49 << 1, 1, 0x40 | 19, 3));
  const lost = missing.finish(); assert.equal(lost.accessUnitCount, 0); assert.equal(lost.incompleteAccessUnits, 1); assert.equal(lost.lostPackets, 1);

  const timestamp = new HevcRtpAssembler();
  timestamp.push(packet(10, 80, false, 49 << 1, 1, 0x80 | 19, 1));
  timestamp.push({ sequenceNumber: 11, timestamp: 81, marker: true, payload: nal(1, 8, 9) });
  const changed = timestamp.finish(); assert.equal(changed.incompleteAccessUnits, 1); assert.equal(changed.accessUnitCount, 1);

  const invalid = new HevcRtpAssembler(); invalid.push({ sequenceNumber: 1, timestamp: 2, marker: true, payload: ap(nal(32, 1)) });
  assert.equal(invalid.finish().accessUnitCount, 0);
});

test('HEVC FU enforces its byte limit incrementally, releases oversize chunks, and recovers on the next AU', () => {
  const exact = new HevcRtpAssembler(16, 8);
  exact.push(packet(1, 90, false, 49 << 1, 1, 0x80 | 19, 1, 2, 3));
  exact.push(packet(2, 90, true, 49 << 1, 1, 0x40 | 19, 4, 5, 6));
  assert.equal(exact.finish().accessUnitCount, 1, 'two-byte reconstructed HEVC NAL header is included in the exact limit');

  const many = new HevcRtpAssembler(16, 8);
  many.push(packet(10, 91, false, 49 << 1, 1, 0x80 | 19, 1));
  for (let seq = 11; seq <= 18; seq++) {
    many.push(packet(seq, 91, false, 49 << 1, 1, 19, seq));
    const state = many as unknown as { fuHeader: Buffer | undefined; fuBytes: number; fuChunks: Buffer[] };
    assert.ok(state.fuBytes + Number(state.fuHeader !== undefined) * 2 <= 8, 'logical FU bytes never exceed the configured limit');
    assert.ok(state.fuChunks.reduce((sum, chunk) => sum + chunk.length, 0) <= 8);
  }
  const rejected = many as unknown as { fuBytes: number; fuChunks: Buffer[] };
  assert.equal(rejected.fuBytes, 0, 'oversize fragments are released during reception');
  assert.equal(rejected.fuChunks.length, 0);
  many.push(packet(19, 91, true, 49 << 1, 1, 0x40 | 19, 19));
  many.push(packet(20, 92, false, 49 << 1, 1, 0x80 | 19, 1, 2));
  many.push(packet(21, 92, true, 49 << 1, 1, 0x40 | 19, 3));
  const result = many.finish();
  assert.equal(result.incompleteAccessUnits, 1);
  assert.equal(result.accessUnitCount, 1);
});

test('HEVC FU byte cap includes prior NALs and compacts many small fragments', () => {
  const totalCap = new HevcRtpAssembler(16, 8);
  totalCap.push({ sequenceNumber: 1, timestamp: 100, marker: false, payload: nal(1, 1, 2, 3) });
  totalCap.push(packet(2, 100, false, 49 << 1, 1, 0x80 | 19, 4, 5));
  totalCap.push(packet(3, 100, true, 49 << 1, 1, 0x40 | 19, 6));
  assert.equal(totalCap.finish().accessUnitCount, 0, 'existing NAL bytes count against the complete AU limit');

  const many = new HevcRtpAssembler(16, 1024);
  many.push(packet(10, 101, false, 49 << 1, 1, 0x80 | 19, 1));
  for (let seq = 11; seq <= 300; seq++) {
    many.push(packet(seq, 101, false, 49 << 1, 1, 19, seq & 0xff));
    const state = many as unknown as { fuBytes: number; fuChunks: Buffer[] };
    assert.ok(state.fuBytes + 2 <= 1024); assert.ok(state.fuChunks.length < 256);
  }
  many.push(packet(301, 101, true, 49 << 1, 1, 0x40 | 19, 0xaa));
  assert.equal(many.finish().accessUnitCount, 1);
});
