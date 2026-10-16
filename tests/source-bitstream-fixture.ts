function box(type: string, body: Buffer): Buffer {
  const output = Buffer.alloc(8 + body.length); output.writeUInt32BE(output.length); output.write(type, 4, 4, 'ascii'); body.copy(output, 8); return output;
}
function fullBox(type: string, body: Buffer, version = 0): Buffer {
  const flags = Buffer.alloc(4); flags[0] = version; return box(type, Buffer.concat([flags, body]));
}
function u32(value: number): Buffer { const out = Buffer.alloc(4); out.writeUInt32BE(value); return out; }
function lengthPrefixed(...nals: Buffer[]): Buffer {
  return Buffer.concat(nals.flatMap(nal => [u32(nal.length), nal]));
}
function makeVideoSample(codec: 'h264' | 'hevc', index: number): Buffer {
  if (codec === 'h264') {
    const sets = index === 0 ? [Buffer.from([0x67, 0x64, 0, 0x1f]), Buffer.from([0x68, 0xee, 0x3c])] : [];
    const vcl = Buffer.from([index % 30 === 0 ? 0x65 : 0x41, index & 255, (index * 13) & 255, 0x7a]);
    return lengthPrefixed(...sets, vcl);
  }
  const sets = index === 0 ? [Buffer.from([0x40, 1, 0x11]), Buffer.from([0x42, 1, 0x22]), Buffer.from([0x44, 1, 0x33])] : [];
  const vcl = Buffer.from([index % 30 === 0 ? 38 : 2, 1, index & 255, (index * 13) & 255, 0x7a]);
  return lengthPrefixed(...sets, vcl);
}

export function makeSourceMp4(codec: 'h264' | 'hevc', sampleCount = 35): Buffer {
  const samples = Array.from({ length: sampleCount }, (_, index) => makeVideoSample(codec, index));
  const ftyp = box('ftyp', Buffer.from('isom\0\0\0\0isomiso6', 'binary'));
  const config = codec === 'h264' ? box('avcC', Buffer.from([1, 0x64, 0, 0x1f, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x1f, 1, 0, 3, 0x68, 0xee, 0x3c])) : (() => {
    const header = Buffer.alloc(22); header[0] = 1; header[21] = 0xff;
    const sets = [[32, [0x40, 1, 0x10]], [33, [0x42, 1, 0x20]], [34, [0x44, 1, 0x30]]].flatMap(([type, nal]) => {
      const payload = Buffer.from(nal as number[]); const size = Buffer.alloc(2); size.writeUInt16BE(payload.length);
      return [Buffer.from([0x80 | Number(type)]), Buffer.from([0, 1]), size, payload];
    });
    return box('hvcC', Buffer.concat([header, Buffer.from([3]), ...sets]));
  })();
  const entryBody = Buffer.alloc(78); entryBody.writeUInt16BE(codec === 'h264' ? 1280 : 1920, 24);
  entryBody.writeUInt16BE(codec === 'h264' ? 720 : 1080, 26);
  const entry = box(codec === 'h264' ? 'avc1' : 'hvc1', Buffer.concat([entryBody, config]));
  const stsd = fullBox('stsd', Buffer.concat([u32(1), entry]));
  const stts = fullBox('stts', Buffer.concat([u32(1), u32(sampleCount), u32(3000)]));
  const stsc = fullBox('stsc', Buffer.concat([u32(1), u32(1), u32(1), u32(1)]));
  const syncSamples = Array.from({ length: Math.ceil(sampleCount / 30) }, (_, index) => u32(1 + index * 30));
  const stss = fullBox('stss', Buffer.concat([u32(syncSamples.length), ...syncSamples]));
  const stsz = fullBox('stsz', Buffer.concat([u32(0), u32(sampleCount), ...samples.map(sample => u32(sample.length))]));
  const makeStco = (offsets: number[]) => fullBox('stco', Buffer.concat([u32(offsets.length), ...offsets.map(u32)]));
  const hdlr = fullBox('hdlr', Buffer.concat([u32(0), Buffer.from('vide'), Buffer.alloc(12), Buffer.from([0])]));
  const mdhd = fullBox('mdhd', Buffer.concat([Buffer.alloc(8), u32(90_000), u32(sampleCount * 3000), Buffer.alloc(4)]));
  const makeMoov = (offsets: number[]) => box('moov', box('trak', box('mdia', Buffer.concat([
    mdhd, hdlr, box('minf', box('stbl', Buffer.concat([stsd, stts, stsc, stsz, makeStco(offsets), stss]))),
  ]))));
  const moov = makeMoov(samples.map(() => 0)); const mediaStart = ftyp.length + moov.length + 8;
  let offset = mediaStart; const chunkOffsets: number[] = [];
  for (const sample of samples) { chunkOffsets.push(offset); offset += sample.length; }
  return Buffer.concat([ftyp, makeMoov(chunkOffsets), box('mdat', Buffer.concat(samples))]);
}
