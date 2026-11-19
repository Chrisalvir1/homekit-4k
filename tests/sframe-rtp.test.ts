import assert from 'node:assert/strict';
import test from 'node:test';
import { RtpHeader, RtpPacket } from 'werift';
import { SFrameRtpDepacketizer, SFrameRtpPacketizer, VideoAccessUnitAssembler } from '../src/hksv3/SFrameRtp.ts';

test('HEVC RTP NAL access unit becomes length-prefixed bytes for SFrame', () => {
  const assembler = new VideoAccessUnitAssembler('HEVC');
  assert.equal(assembler.push(new RtpPacket(new RtpHeader({ version: 2, marker: false, payloadType: 99,
    sequenceNumber: 1, timestamp: 9000, ssrc: 1 }), Buffer.from([0x02, 0x01, 0xaa]))), undefined);
  const result = assembler.push(new RtpPacket(new RtpHeader({ version: 2, marker: true, payloadType: 99,
    sequenceNumber: 2, timestamp: 9000, ssrc: 1 }), Buffer.from([0x02, 0x01, 0xbb])));
  assert.ok(result);
  assert.equal(result.timestamp, 9000);
  assert.equal(result.data.toString('hex'), '000000030201aa000000030201bb');
});

test('SFrame RTP packetizer/depacketizer preserves ciphertext across fragments', () => {
  const ciphertext = Buffer.alloc(3012); for (let i = 0; i < ciphertext.length; i++) ciphertext[i] = i & 0xff;
  const packetizer = new SFrameRtpPacketizer({ ssrc: 0x12345678, payloadType: 110, maxPayload: 1200 });
  const packets = packetizer.packetize(ciphertext, 0xfffffff0);
  assert.equal(packets.length, 3);
  assert.equal(packets[0]!.payload[0], 0x80);
  assert.equal(packets[1]!.payload[0], 0x00);
  assert.equal(packets[2]!.payload[0], 0x40);
  assert.equal(packets.at(-1)!.header.marker, true);
  const depacketizer = new SFrameRtpDepacketizer();
  let decoded: Buffer | undefined;
  for (const packet of packets) decoded = depacketizer.push(packet) ?? decoded;
  assert.deepEqual(decoded, ciphertext);
});

test('SFrame RTP audio packetizer preserves a false source marker', () => {
  const packetizer = new SFrameRtpPacketizer({ ssrc: 0x12345678, payloadType: 111, maxPayload: 1200 });
  const packets = packetizer.packetize(Buffer.alloc(64, 1), 48_000, false);
  assert.equal(packets.length, 1);
  assert.equal(packets[0]!.header.marker, false);
});

test('H264 FU-A access unit is reconstructed and malformed aggregation is discarded', () => {
  const assembler = new VideoAccessUnitAssembler('H264');
  assert.equal(assembler.push(new RtpPacket(new RtpHeader({ version: 2, marker: false, payloadType: 96,
    sequenceNumber: 1, timestamp: 123, ssrc: 2 }), Buffer.from([0x7c, 0x85, 0x11]))), undefined);
  const frame = assembler.push(new RtpPacket(new RtpHeader({ version: 2, marker: true, payloadType: 96,
    sequenceNumber: 2, timestamp: 123, ssrc: 2 }), Buffer.from([0x7c, 0x45, 0x22])));
  assert.equal(frame?.data.toString('hex'), '00000003651122');
  const malformed = new VideoAccessUnitAssembler('H264');
  assert.equal(malformed.push(new RtpPacket(new RtpHeader({ version: 2, marker: true, payloadType: 96,
    sequenceNumber: 3, timestamp: 124, ssrc: 2 }), Buffer.from([0x78, 0, 10, 1]))), undefined);
});

test('SFrame discards missing fragments and timestamp changes, then recovers at the next start', () => {
  const depacketizer = new SFrameRtpDepacketizer();
  const fragment = (sequenceNumber: number, timestamp: number, descriptor: number, byte: number) =>
    new RtpPacket(new RtpHeader({ sequenceNumber, timestamp }), Buffer.from([descriptor, byte]));

  assert.equal(depacketizer.push(fragment(20, 100, 0x80, 1)), undefined);
  assert.equal(depacketizer.push(fragment(22, 100, 0x40, 2)), undefined);
  assert.equal(depacketizer.push(fragment(23, 200, 0x80, 3)), undefined);
  assert.equal(depacketizer.push(fragment(24, 201, 0x40, 4)), undefined);
  assert.equal(depacketizer.push(fragment(25, 201, 0x40, 5)), undefined);

  const start = fragment(65534, 300, 0x80, 6);
  const middle = fragment(65535, 300, 0, 7);
  assert.equal(depacketizer.push(start), undefined);
  assert.equal(depacketizer.push(middle), undefined);
  assert.equal(depacketizer.push(middle), undefined);
  assert.deepEqual(depacketizer.push(fragment(0, 300, 0x40, 8)), Buffer.from([6, 7, 8]));
});
