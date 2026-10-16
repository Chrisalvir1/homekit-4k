import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeAccessUnit } from '../src/media/AccessUnitDigest.ts';
import { SourceBitstreamExtractor } from '../src/media/SourceBitstreamExtractor.ts';
import { makeSourceMp4 } from './source-bitstream-fixture.ts';

test('normalized H.264 identity ignores AUD, SEI, and parameter-set placement but includes ordered VCL bytes', () => {
  const vcl = Buffer.from([0x41, 0x10, 0x20, 0x30]);
  const withMetadata = normalizeAccessUnit('h264', [Buffer.from([0x09, 0xf0]), Buffer.from([0x67, 1]),
    Buffer.from([0x06, 0xaa, 0xbb]), vcl, Buffer.from([0x68, 2])]);
  const metadataChanged = normalizeAccessUnit('h264', [Buffer.from([0x67, 9]), Buffer.from([0x09, 0x80]),
    vcl, Buffer.from([0x06, 0x11, 0x22]), Buffer.from([0x68, 8])]);
  assert.equal(withMetadata.digest, metadataChanged.digest);
  assert.deepEqual(withMetadata.nalTypes, [9, 7, 6, 1, 8]);
  assert.notEqual(withMetadata.digest, normalizeAccessUnit('h264', [Buffer.from([0x41, 0x10, 0x20, 0x31])]).digest);
  assert.notEqual(normalizeAccessUnit('h264', [Buffer.from([0x41, 1]), Buffer.from([0x41, 2])]).digest,
    normalizeAccessUnit('h264', [Buffer.from([0x41, 2]), Buffer.from([0x41, 1])]).digest);
});

test('normalized HEVC identity ignores AUD, SEI, VPS, SPS and PPS while preserving VCL', () => {
  const vcl = Buffer.from([0x02, 0x01, 0x31, 0x42]);
  const first = normalizeAccessUnit('hevc', [Buffer.from([0x46, 1]), Buffer.from([0x40, 1, 2]),
    Buffer.from([0x42, 1, 3]), Buffer.from([0x44, 1, 4]), Buffer.from([0x4e, 1, 0xaa]), vcl]);
  const second = normalizeAccessUnit('hevc', [Buffer.from([0x40, 1, 9]), Buffer.from([0x42, 1, 8]),
    Buffer.from([0x46, 1]), vcl, Buffer.from([0x50, 1, 0xbb]), Buffer.from([0x44, 1, 7])]);
  assert.equal(first.digest, second.digest);
  assert.notEqual(first.digest, normalizeAccessUnit('hevc', [Buffer.from([0x02, 0x01, 0x31, 0x43])]).digest);
});

test('source extractor reads H.264 AVCC sample boundaries, times, keyframes and normalized VCL digests', () => {
  const source = SourceBitstreamExtractor.extract('fixture-h264', makeSourceMp4('h264'));
  assert.equal(source.codec, 'h264'); assert.equal(source.width, 1280); assert.equal(source.height, 720);
  assert.equal(source.timescale, 90_000); assert.equal(source.fps, 30); assert.equal(source.sourceAuCount, 35);
  assert.deepEqual(source.parameterSetTypes, [7, 8]);
  assert.deepEqual(source.keyframeIndices, [0, 30]); assert.deepEqual(source.accessUnits[0]?.nalTypes, [7, 8, 5]);
  assert.equal(source.accessUnits[0]?.keyframe, true); assert.equal(source.accessUnits[1]?.keyframe, false);
  assert.equal(source.accessUnits[1]?.dtsTicks, 3000); assert.equal(source.accessUnits[1]?.ptsTicks, 3000);
  assert.match(source.sourceSequenceDigest, /^[a-f0-9]{64}$/u);
});

test('source extractor reads HEVC HVCC samples and excludes VPS/SPS/PPS placement from AU identity', () => {
  const source = SourceBitstreamExtractor.extract('fixture-hevc', makeSourceMp4('hevc'));
  assert.equal(source.codec, 'hevc'); assert.equal(source.width, 1920); assert.equal(source.height, 1080);
  assert.equal(source.sourceAuCount, 35); assert.deepEqual(source.keyframeIndices, [0, 30]);
  assert.deepEqual(source.parameterSetTypes, [32, 33, 34]);
  assert.deepEqual(source.accessUnits[0]?.nalTypes, [32, 33, 34, 19]); assert.equal(source.accessUnits[0]?.keyframe, true);
});

test('source extractor fails closed on malformed sample tables and unsupported codec', () => {
  assert.throws(() => SourceBitstreamExtractor.extract('bad', Buffer.alloc(80)), /missing moov/);
  const unsupported = makeSourceMp4('h264'); const avc1 = unsupported.indexOf('avc1'); unsupported.write('vp09', avc1, 4, 'ascii');
  assert.throws(() => SourceBitstreamExtractor.extract('unsupported', unsupported), /Unsupported MP4 source codec entry vp09/);
});
