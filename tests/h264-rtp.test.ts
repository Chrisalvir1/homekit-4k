import assert from 'node:assert/strict';
import test from 'node:test';
import { H264RtpAssembler } from '../src/media/H264RtpAssembler.ts';
import { normalizeAccessUnit } from '../src/media/AccessUnitDigest.ts';

function avccDigest(...nals: Buffer[]): string {
  return normalizeAccessUnit('h264', nals).digest;
}
function packet(sequenceNumber: number, timestamp: number, marker: boolean, ...payload: number[]): Parameters<H264RtpAssembler['push']>[0] {
  return { sequenceNumber, timestamp, marker, payload: Buffer.from(payload) };
}

test('H.264 RTP assembler normalizes single NAL, FU-A and STAP-A into access-unit digests', () => {
  const single = new H264RtpAssembler(); const nal = Buffer.from([0x65, 1, 2, 3]);
  single.push({ sequenceNumber: 1, timestamp: 10, marker: true, payload: nal });
  assert.deepEqual(single.finish().accessUnitDigests, [avccDigest(nal)]);

  const fu = new H264RtpAssembler();
  fu.push(packet(10, 20, false, 0x7c, 0x85, 1, 2));
  fu.push(packet(11, 20, false, 0x7c, 0x05, 3));
  fu.push(packet(12, 20, true, 0x7c, 0x45, 4, 5));
  assert.deepEqual(fu.finish().accessUnitDigests, [avccDigest(Buffer.from([0x65, 1, 2, 3, 4, 5]))]);

  const stap = new H264RtpAssembler();
  stap.push(packet(65535, 30, true, 24, 0, 2, 0x67, 0x64, 0, 3, 0x68, 0xee, 0x3c, 0, 2, 0x65, 0x99));
  assert.deepEqual(stap.finish().accessUnitDigests, [avccDigest(Buffer.from([0x67, 0x64]), Buffer.from([0x68, 0xee, 0x3c]), Buffer.from([0x65, 0x99]))]);
});

test('H.264 RTP assembler rejects incomplete/lost access units and bounds retained hashes', () => {
  const assembler = new H264RtpAssembler(1, 8);
  assembler.push(packet(1, 10, false, 0x7c, 0x85, 1));
  assembler.push(packet(3, 10, true, 0x7c, 0x45, 2));
  assembler.push(packet(4, 20, true, 0x61, 3));
  const result = assembler.finish();
  assert.equal(result.lostPackets, 1); assert.equal(result.accessUnitCount, 1);
  assert.equal(result.incompleteAccessUnits, 1); assert.deepEqual(result.accessUnitDigests, [avccDigest(Buffer.from([0x61, 3]))]);

  const capped = new H264RtpAssembler(1);
  capped.push(packet(10, 1, true, 0x61, 1)); capped.push(packet(11, 2, true, 0x61, 2));
  assert.equal(capped.finish().accessUnitCount, 1);
});

test('H.264 FU-A enforces the AU byte limit at exact boundaries and releases rejected fragments', () => {
  const makeFu = (limit: number, terminal: boolean) => {
    const assembler = new H264RtpAssembler(16, limit);
    assembler.push(packet(1, 100, false, 0x7c, 0x85, 1, 2));
    assembler.push(packet(2, 100, terminal, 0x7c, 0x45, 3, 4, 5, 6, 7));
    return assembler;
  };

  const small = makeFu(32, true);
  assert.equal(small.finish().accessUnitCount, 1, 'a small valid FU-A is reconstructed');

  const under = makeFu(9, true);
  assert.equal(under.finish().accessUnitCount, 1, 'one reconstructed header plus seven fragment bytes is below the limit');

  const exact = makeFu(8, true);
  assert.equal(exact.finish().incompleteAccessUnits, 0, 'an FU exactly at the limit is valid');

  const over = new H264RtpAssembler(16, 8);
  over.push(packet(1, 101, false, 0x7c, 0x85, 1, 2, 3));
  over.push(packet(2, 101, true, 0x7c, 0x45, 4, 5, 6, 7, 8));
  const overState = over as unknown as { fuBytes: number; fuChunks: Buffer[] };
  assert.equal(overState.fuBytes, 0, 'oversize FU storage is released immediately');
  assert.equal(overState.fuChunks.length, 0);
  const overResult = over.finish();
  assert.equal(overResult.accessUnitCount, 0);
  assert.equal(overResult.incompleteAccessUnits, 1);

  const many = new H264RtpAssembler(16, 8);
  many.push(packet(10, 102, false, 0x7c, 0x85, 1));
  for (let seq = 11; seq <= 19; seq++) {
    many.push(packet(seq, 102, false, 0x7c, 0x05, seq));
    const state = many as unknown as { fuHeader: number | undefined; fuBytes: number; fuChunks: Buffer[] };
    assert.ok(state.fuBytes + Number(state.fuHeader !== undefined) <= 8, 'logical FU bytes never exceed the configured limit');
    assert.ok(state.fuChunks.reduce((sum, chunk) => sum + chunk.length, 0) <= 8);
  }
  many.push(packet(20, 102, true, 0x7c, 0x45, 20));
  const manyState = many as unknown as { fuBytes: number; fuChunks: Buffer[] };
  assert.equal(manyState.fuBytes, 0);
  assert.equal(manyState.fuChunks.length, 0);
  assert.equal(many.finish().accessUnitCount, 0);

  const recovered = new H264RtpAssembler(16, 8);
  recovered.push(packet(30, 103, false, 0x7c, 0x85, 1, 2, 3, 4, 5, 6, 7));
  recovered.push(packet(31, 103, true, 0x7c, 0x45, 8));
  recovered.push(packet(32, 104, false, 0x7c, 0x85, 1, 2));
  recovered.push(packet(33, 104, true, 0x7c, 0x45, 3));
  const recoveredResult = recovered.finish();
  assert.equal(recoveredResult.incompleteAccessUnits, 1);
  assert.equal(recoveredResult.accessUnitCount, 1, 'a later AU is assembled after the rejected FU');
});

test('H.264 FU-A sequence gaps invalidate and release the active FU without breaking the next AU', () => {
  const assembler = new H264RtpAssembler(16, 16);
  assembler.push(packet(1, 200, false, 0x7c, 0x85, 1, 2));
  assembler.push(packet(3, 200, true, 0x7c, 0x45, 3));
  const state = assembler as unknown as { fuBytes: number; fuChunks: Buffer[] };
  assert.equal(state.fuBytes, 0);
  assert.equal(state.fuChunks.length, 0);
  assembler.push(packet(4, 201, true, 0x61, 4, 5));
  const result = assembler.finish();
  assert.equal(result.lostPackets, 1);
  assert.equal(result.incompleteAccessUnits, 1);
  assert.equal(result.accessUnitCount, 1);
});

test('H.264 FU-A compacts many tiny fragments and includes existing NAL bytes in the AU cap', () => {
  const many = new H264RtpAssembler(16, 1024);
  many.push(packet(1, 300, false, 0x7c, 0x85, 1));
  for (let seq = 2; seq <= 300; seq++) {
    many.push(packet(seq, 300, false, 0x7c, 0x05, seq & 0xff));
    const state = many as unknown as { fuBytes: number; fuChunks: Buffer[] };
    assert.ok(state.fuBytes <= 1024); assert.ok(state.fuChunks.length < 256);
  }
  many.push(packet(301, 300, true, 0x7c, 0x45, 0xaa));
  assert.equal(many.finish().accessUnitCount, 1);

  const totalCap = new H264RtpAssembler(16, 8);
  totalCap.push(packet(10, 301, false, 0x61, 1, 2, 3));
  totalCap.push(packet(11, 301, false, 0x7c, 0x85, 4, 5));
  totalCap.push(packet(12, 301, true, 0x7c, 0x45, 6, 7));
  assert.equal(totalCap.finish().accessUnitCount, 0, 'an earlier NAL counts against the whole access-unit limit');
});
