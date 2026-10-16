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
