/** Audio-only AAC-LC fMP4 component. Video stays in the independent video pipeline. */
const box = (type: string, body: Buffer) => { const b = Buffer.alloc(8 + body.length); b.writeUInt32BE(b.length); b.write(type, 4, 4, 'ascii'); body.copy(b, 8); return b; };
const u32 = (...values: number[]) => { const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4)); return b; };
const full = (type: string, flags: number, body: Buffer, version = 0) => { const h = Buffer.alloc(4); h[0] = version; h.writeUIntBE(flags, 1, 3); return box(type, Buffer.concat([h, body])); };
const matrix = u32(65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000);
export function muxSyntheticAacRecording(samples: readonly Buffer[], sampleRate: number, channels = 1): Buffer {
  const rateIndex = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350].indexOf(sampleRate);
  if (rateIndex < 0 || channels !== 1 || !samples.length || samples.length > 1024 || samples.some(s => !s.length || s.length > 8191) || samples.reduce((sum, s) => sum + s.length, 0) > 2_000_000) throw new Error('Invalid bounded AAC recording input');
  // Profile is explicitly negotiated as AAC-LC before encoder creation; decode validation is still required.
  const asc = Buffer.from([(2 << 3) | (rateIndex >> 1), ((rateIndex & 1) << 7) | (channels << 3)]);
  const descriptor = (tag: number, body: Buffer) => Buffer.concat([Buffer.from([tag, body.length]), body]);
  const dc = descriptor(4, Buffer.concat([Buffer.from([0x40, 0x15, 0, 0, 0]), u32(32000, 32000), descriptor(5, asc)]));
  const esds = full('esds', 0, descriptor(3, Buffer.concat([Buffer.from([0, 1, 0]), dc, descriptor(6, Buffer.from([2]))])));
  const audioEntry = Buffer.alloc(28); audioEntry.writeUInt16BE(1, 6); audioEntry.writeUInt16BE(channels, 16); audioEntry.writeUInt16BE(16, 18); audioEntry.writeUInt32BE((sampleRate * 65536) >>> 0, 24);
  const stbl = box('stbl', Buffer.concat([full('stsd', 0, Buffer.concat([u32(1), box('mp4a', Buffer.concat([audioEntry, esds]))])),
    full('stts', 0, u32(0)), full('stsc', 0, u32(0)), full('stsz', 0, u32(0, 0)), full('stco', 0, u32(0))]));
  const dref = full('dref', 0, Buffer.concat([u32(1), full('url ', 1, Buffer.alloc(0))]));
  const minf = box('minf', Buffer.concat([full('smhd', 0, Buffer.alloc(4)), box('dinf', dref), stbl]));
  const mdhd = full('mdhd', 0, Buffer.concat([u32(0, 0, sampleRate, 0), Buffer.from([0x55, 0xc4, 0, 0])]));
  const hdlr = full('hdlr', 0, Buffer.concat([u32(0), Buffer.from('soun'), Buffer.alloc(12), Buffer.from('Synthetic Audio\0')]));
  const tkhd = full('tkhd', 7, Buffer.concat([u32(0, 0, 1, 0, 0), Buffer.alloc(8), Buffer.from([0, 0, 0, 0, 1, 0, 0, 0]), matrix, u32(0, 0)]));
  const trak = box('trak', Buffer.concat([tkhd, box('mdia', Buffer.concat([mdhd, hdlr, minf]))]));
  const mvhd = full('mvhd', 0, Buffer.concat([u32(0, 0, 1000, 0, 65536), Buffer.from([1, 0]), Buffer.alloc(10), matrix, Buffer.alloc(24), u32(2)]));
  const moov = box('moov', Buffer.concat([mvhd, trak, box('mvex', full('trex', 0, u32(1, 1, 1024, 0, 0)))]));
  const parts = [box('ftyp', Buffer.from('isom\0\0\0\0isomiso6mp41', 'binary')), moov];
  for (let start = 0, seq = 1; start < samples.length; start += 48, seq++) {
    const group = samples.slice(start, start + 48), time = Buffer.alloc(8); time.writeBigUInt64BE(BigInt(start * 1024));
    const tfhd = full('tfhd', 0x020000, u32(1)), tfdt = full('tfdt', 0, time, 1);
    const trun = (offset: number) => full('trun', 0x201, Buffer.concat([u32(group.length, offset), u32(...group.map(s => s.length))]));
    const fragment = (offset: number) => box('moof', Buffer.concat([full('mfhd', 0, u32(seq)), box('traf', Buffer.concat([tfhd, tfdt, trun(offset)]))]));
    const initial = fragment(0); parts.push(fragment(initial.length + 8), box('mdat', Buffer.concat(group)));
  }
  return Buffer.concat(parts);
}
