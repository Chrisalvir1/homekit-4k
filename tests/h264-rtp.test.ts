import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { H264RtpAssembler } from '../src/media/H264RtpAssembler.ts';

function avccDigest(...nals: Buffer[]): string {
  const hash = createHash('sha256');
  for (const nal of nals) { const size = Buffer.alloc(4); size.writeUInt32BE(nal.length); hash.update(size); hash.update(nal); }
  return hash.digest('hex');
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
  stap.push(packet(65535, 30, true, 24, 0, 2, 0x67, 0x64, 0, 3, 0x68, 0xee, 0x3c));
  assert.deepEqual(stap.finish().accessUnitDigests, [avccDigest(Buffer.from([0x67, 0x64]), Buffer.from([0x68, 0xee, 0x3c]))]);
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
