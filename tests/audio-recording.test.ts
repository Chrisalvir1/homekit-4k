import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioRecordingInspector } from '../src/audio/AudioRecordingInspector.ts';
import { makeFmp4Init } from './fmp4-fixture.ts';
function box(type: string, body: Buffer) { const b = Buffer.alloc(body.length + 8); b.writeUInt32BE(b.length); b.write(type, 4); body.copy(b, 8); return b; }
function full(type: string, flags: number, body: Buffer) { const h = Buffer.alloc(4); h.writeUIntBE(flags, 1, 3); return box(type, Buffer.concat([h, body])); }
const u32 = (...values: number[]) => { const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeUInt32BE(v, i * 4)); return b; };
function init() {
  const tkhd = full('tkhd', 0, Buffer.concat([Buffer.alloc(8), u32(2)]));
  const mdhd = full('mdhd', 0, Buffer.concat([Buffer.alloc(8), u32(48000)]));
  const hdlr = full('hdlr', 0, Buffer.concat([Buffer.alloc(4), Buffer.from('soun')]));
  const specific = Buffer.from([5, 2, 0x11, 0x88]);
  const decoder = Buffer.concat([Buffer.from([4, 13 + specific.length]), Buffer.alloc(13), specific]);
  const es = Buffer.concat([Buffer.from([3, 3 + decoder.length]), Buffer.alloc(3), decoder]);
  const entry = box('mp4a', Buffer.concat([Buffer.alloc(28), full('esds', 0, es)]));
  const stsd = full('stsd', 0, Buffer.concat([u32(1), entry]));
  return box('moov', Buffer.concat([box('trak', Buffer.concat([tkhd, box('mdia', Buffer.concat([mdhd, hdlr, box('minf', box('stbl', stsd))]))])),
    box('mvex', full('trex', 0, u32(2, 1, 1024, 2, 0)))]));
}
function fragment(offsetBad = false, time = 0) {
  const tfhd = full('tfhd', 0x020000, u32(2)), tfdt = full('tfdt', 0, u32(time));
  const trun = (offset: number) => full('trun', 0x301, Buffer.concat([u32(2, offset), u32(1024, 2, 1024, 2)]));
  let moof = box('moof', box('traf', Buffer.concat([tfhd, tfdt, trun(0)])));
  moof = box('moof', box('traf', Buffer.concat([tfhd, tfdt, trun(offsetBad ? 100000 : moof.length + 8)])));
  return Buffer.concat([moof, box('mdat', Buffer.from([1, 2, 3, 4]))]);
}
test('AAC recording requires an actual soun track, AudioSpecificConfig and mdat samples with tfdt/trun timing', () => {
  const track = AudioRecordingInspector.inspectInit(init());
  assert.equal(track.trackId, 2); assert.equal(track.config.profile, 'AAC_LC'); assert.equal(track.config.sampleRate, 48000);
  const first = AudioRecordingInspector.inspectFragment(fragment(), track), second = AudioRecordingInspector.inspectFragment(fragment(false, 2048), track);
  assert.equal(first.count, 2); assert.equal(first.bytes, 4); assert.equal(first.endDecodeTime, second.decodeTime);
  assert.ok(first.durationMs > 42 && first.durationMs < 43);
  assert.throws(() => AudioRecordingInspector.inspectFragment(fragment(true), track), /Invalid or missing audio sample/);
});
test('video-only MP4 and corrupt initialization cannot masquerade as valid recording audio', () => {
  assert.throws(() => AudioRecordingInspector.inspectInit(makeFmp4Init()), /AUDIO_MISSING/);
  assert.throws(() => AudioRecordingInspector.inspectInit(Buffer.alloc(7)));
  const data = init(); const index = data.indexOf(Buffer.from('esds')); data[index] = 0;
  assert.throws(() => AudioRecordingInspector.inspectInit(data), /esds/);
});

test('AAC RTP AU headers preserve samples and reject fragmentation or extra bytes', async () => {
  const { parseAacRtp } = await import('../src/audio/AacRtpPacket.ts');
  assert.deepEqual(parseAacRtp(Buffer.from([0, 16, 0, 24, 1, 2, 3])), [Buffer.from([1, 2, 3])]);
  assert.throws(() => parseAacRtp(Buffer.from([0, 16, 0, 32, 1, 2, 3])), /Fragmented/);
  assert.throws(() => parseAacRtp(Buffer.from([0, 16, 0, 24, 1, 2, 3, 4])), /Unexpected/);
});
test('bounded AAC muxer produces continuous real sample tables and rejects unsupported channel layouts', async () => {
  const { muxSyntheticAacRecording } = await import('../src/audio/AudioRecordingMuxer.ts');
  const { isoBoxes } = await import('../src/audio/IsoBmff.ts');
  const data = muxSyntheticAacRecording(Array.from({ length: 49 }, () => Buffer.from([1, 2, 3])), 48000, 1);
  const boxes = isoBoxes(data), first = boxes.find(b => b.type === 'moof')!;
  const track = AudioRecordingInspector.inspectInit(data.subarray(0, first.start));
  const fragments = boxes.filter(b => b.type === 'moof').map(b => {
    const mdat = boxes.find(m => m.type === 'mdat' && m.start > b.start)!;
    return AudioRecordingInspector.inspectFragment(data.subarray(b.start, mdat.end), track);
  });
  assert.equal(track.config.channels, 1); assert.equal(fragments[0]!.count, 48);
  assert.equal(fragments[0]!.endDecodeTime, fragments[1]!.decodeTime);
  assert.throws(() => muxSyntheticAacRecording([], 48000, 1));
  assert.throws(() => muxSyntheticAacRecording([Buffer.from([1])], 48000, 2));
});
