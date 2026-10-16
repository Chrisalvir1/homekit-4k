import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { Fmp4Inspector } from '../src/media/Fmp4Inspector.ts';
import { makeFmp4Fragment, makeFmp4Init } from './fmp4-fixture.ts';

test('FMP4 inspector identifies video track, codec configuration and extracts bounded trun samples', () => {
  const init = Fmp4Inspector.inspectInit(makeFmp4Init());
  assert.equal(init.trackId, 1); assert.equal(init.codec, 'h264'); assert.equal(init.sampleEntry, 'avc1'); assert.equal(init.timescale, 768);
  assert.match(init.configurationDigest, /^[a-f0-9]{64}$/);
  const samples = [Buffer.from([0, 0, 0, 2, 0x65, 0x88]), Buffer.from([0, 0, 0, 2, 0x41, 0x9a])];
  const parsed = Fmp4Inspector.inspectFragment(makeFmp4Fragment(samples), init);
  assert.equal(parsed.count, 2); assert.equal(parsed.bytes, samples.reduce((sum, sample) => sum + sample.length, 0));
  assert.equal(parsed.decodeTime, 10); assert.deepEqual(parsed.durations, [1, 1]);
  assert.equal(parsed.accessUnitDigest, createHash('sha256').update(Buffer.concat(samples)).digest('hex'));
});

test('FMP4 inspector fails closed on missing video configuration, malformed boxes and sample offsets outside mdat', () => {
  assert.throws(() => Fmp4Inspector.inspectInit(makeFmp4Init().subarray(0, 24)), /ftyp and moov/);
  const init = Fmp4Inspector.inspectInit(makeFmp4Init());
  assert.throws(() => Fmp4Inspector.inspectFragment(Buffer.alloc(8), init), /moof and mdat/);
  const bad = makeFmp4Fragment([Buffer.from([1, 2, 3, 4])]); bad.writeInt32BE(0x7fffffff, bad.indexOf('trun') + 12);
  assert.throws(() => Fmp4Inspector.inspectFragment(bad, init), /outside mdat/);
});
