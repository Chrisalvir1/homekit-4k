function box(type: string, body: Buffer): Buffer {
  const result = Buffer.alloc(8 + body.length); result.writeUInt32BE(result.length, 0); result.write(type, 4, 4, 'ascii'); body.copy(result, 8); return result;
}
function fullBox(type: string, flags: number, body: Buffer, version = 0): Buffer {
  const header = Buffer.alloc(4); header[0] = version; header.writeUIntBE(flags, 1, 3); return box(type, Buffer.concat([header, body]));
}
export function makeFmp4Init(codec: 'h264' | 'hevc' = 'h264'): Buffer {
  const ftyp = box('ftyp', Buffer.from('isom\0\0\0\0isomiso6', 'binary'));
  const tkhd = fullBox('tkhd', 7, Buffer.concat([Buffer.alloc(8), Buffer.from([0, 0, 0, 1]), Buffer.alloc(12)]));
  const mdhd = fullBox('mdhd', 0, Buffer.concat([Buffer.alloc(8), Buffer.from([0, 0, 3, 0]), Buffer.alloc(8)]));
  const hdlr = fullBox('hdlr', 0, Buffer.concat([Buffer.alloc(4), Buffer.from('vide'), Buffer.alloc(12)]));
  const avcC = box('avcC', Buffer.from([1, 0x64, 0, 0x1f, 0xff, 0xe1, 0, 2, 0x67, 0x64, 1, 0, 1, 0x68]));
  const visualEntry = Buffer.alloc(78); visualEntry.writeUInt16BE(1920, 24); visualEntry.writeUInt16BE(1080, 26);
  const hvcc = Buffer.alloc(22); hvcc[0] = 1; hvcc[21] = 3;
  const sampleEntry = codec === 'hevc' ? box('hvc1', Buffer.concat([visualEntry, box('hvcC', hvcc)]))
    : box('avc1', Buffer.concat([visualEntry, avcC]));
  const stsd = fullBox('stsd', 0, Buffer.concat([Buffer.from([0, 0, 0, 1]), sampleEntry]));
  const trak = box('trak', Buffer.concat([tkhd, box('mdia', Buffer.concat([mdhd, hdlr, box('minf', box('stbl', stsd))]))]));
  const trex = fullBox('trex', 0, Buffer.concat([Buffer.from([0, 0, 0, 1]), Buffer.from([0, 0, 0, 1]), Buffer.from([0, 0, 0, 1]), Buffer.from([0, 0, 0, 4]), Buffer.alloc(4)]));
  return Buffer.concat([ftyp, box('moov', Buffer.concat([trak, box('mvex', trex)]))]);
}
export function makeFmp4Fragment(samples: Buffer[]): Buffer {
  const data = Buffer.concat(samples); const sampleEntries = Buffer.concat(samples.flatMap((sample, index) => [
    Buffer.from([0, 0, 0, 1]), Buffer.from([0, 0, 0, sample.length]),
    Buffer.from(isH264SyncSample(sample, index) ? [0, 0, 0, 0] : [0, 1, 0, 0]),
  ]));
  const tfhd = fullBox('tfhd', 0x020000, Buffer.from([0, 0, 0, 1]));
  const tfdt = fullBox('tfdt', 0, Buffer.from([0, 0, 0, 10]));
  const makeTrun = (offset: number) => fullBox('trun', 0x000701, Buffer.concat([Buffer.from([0, 0, 0, samples.length]), Buffer.from([(offset >>> 24) & 255, (offset >>> 16) & 255, (offset >>> 8) & 255, offset & 255]), sampleEntries]));
  let moof = box('moof', box('traf', Buffer.concat([tfhd, tfdt, makeTrun(0)])));
  moof = box('moof', box('traf', Buffer.concat([tfhd, tfdt, makeTrun(moof.length + 8)])));
  return Buffer.concat([moof, box('mdat', data)]);
}
function isH264SyncSample(sample: Buffer, index: number): boolean {
  let offset = 0;
  while (offset + 4 <= sample.length) {
    const size = sample.readUInt32BE(offset); offset += 4;
    if (!size || offset + size > sample.length) return index === 0;
    if ((sample[offset]! & 0x1f) === 5) return true;
    offset += size;
  }
  return index === 0;
}
