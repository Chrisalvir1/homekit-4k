import { createHash } from 'node:crypto';
import { normalizeAccessUnit, splitLengthPrefixedNals } from './AccessUnitDigest.ts';

export interface Fmp4InitSummary {
  trackId: number;
  codec: 'h264' | 'hevc';
  sampleEntry: string;
  width: number;
  height: number;
  timescale: number;
  configurationDigest: string;
  nalLengthSize: number;
  trexDefaultSampleDuration?: number;
  trexDefaultSampleSize?: number;
  trexDefaultSampleFlags?: number;
}
export interface Fmp4SampleSummary { count: number; bytes: number; accessUnitDigest: string; accessUnitDigests: string[];
  keyframeIndices: number[]; nalTypes: number[][]; decodeTime?: number; durations: number[] }
interface Box { type: string; start: number; size: number; headerSize: number; bodyStart: number; end: number }

function boxes(data: Buffer, start = 0, end = data.length): Box[] {
  const result: Box[] = [];
  for (let offset = start; offset < end;) {
    if (end - offset < 8) throw new Error('Truncated ISO BMFF box header');
    const size32 = data.readUInt32BE(offset); const type = data.toString('ascii', offset + 4, offset + 8);
    let size = size32; let headerSize = 8;
    if (size32 === 1) {
      if (end - offset < 16) throw new Error('Truncated ISO BMFF largesize header');
      const large = data.readBigUInt64BE(offset + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('ISO BMFF box exceeds safe parser bounds');
      size = Number(large); headerSize = 16;
    } else if (size32 === 0) size = end - offset;
    if (size < headerSize || offset + size > end) throw new Error(`Invalid ISO BMFF ${type} box size`);
    result.push({ type, start: offset, size, headerSize, bodyStart: offset + headerSize, end: offset + size });
    offset += size;
  }
  return result;
}
function child(data: Buffer, parent: Box, type: string, from = parent.bodyStart): Box | undefined {
  return boxes(data, from, parent.end).find(box => box.type === type);
}
function fullFlags(data: Buffer, box: Box): { version: number; flags: number; cursor: number } {
  if (box.end - box.bodyStart < 4) throw new Error(`Truncated ${box.type} full-box header`);
  return { version: data[box.bodyStart]!, flags: data.readUIntBE(box.bodyStart + 1, 3), cursor: box.bodyStart + 4 };
}

export class Fmp4Inspector {
  static inspectInit(data: Buffer): Fmp4InitSummary {
    const top = boxes(data); const moov = top.find(box => box.type === 'moov');
    if (!top.some(box => box.type === 'ftyp') || !moov) throw new Error('FMP4 init segment must contain ftyp and moov');
    let selected: { trak: Box; mdia: Box; hdlr: Box; stsd: Box } | undefined;
    for (const trak of childBoxes(data, moov, 'trak')) {
      const mdia = child(data, trak, 'mdia'); if (!mdia) continue;
      const hdlr = child(data, mdia, 'hdlr'); const minf = child(data, mdia, 'minf');
      const stbl = minf && child(data, minf, 'stbl'); const stsd = stbl && child(data, stbl, 'stsd');
      if (!hdlr || !stsd || hdlr.end - hdlr.bodyStart < 12) continue;
      if (data.toString('ascii', hdlr.bodyStart + 8, hdlr.bodyStart + 12) === 'vide') { selected = { trak, mdia, hdlr, stsd }; break; }
    }
    if (!selected) throw new Error('FMP4 init segment has no video track');
    const stsdFlags = fullFlags(data, selected.stsd); const count = data.readUInt32BE(stsdFlags.cursor);
    if (!count) throw new Error('FMP4 video stsd has no sample entry');
    const entryStart = stsdFlags.cursor + 4; const entry = boxes(data, entryStart, selected.stsd.end)[0];
    if (!entry) throw new Error('Truncated FMP4 video sample entry');
    const codec = entry.type === 'avc1' || entry.type === 'avc3' ? 'h264' : entry.type === 'hvc1' || entry.type === 'hev1' ? 'hevc' : undefined;
    if (!codec) throw new Error(`Unsupported FMP4 video sample entry ${entry.type}`);
    const childStart = entry.bodyStart + 78;
    if (entry.end - entry.bodyStart < 28) throw new Error('Truncated FMP4 visual sample entry dimensions');
    const width = data.readUInt16BE(entry.bodyStart + 24); const height = data.readUInt16BE(entry.bodyStart + 26);
    if (!width || !height) throw new Error('FMP4 video sample entry has invalid dimensions');
    const config = boxes(data, childStart, entry.end).find(box => box.type === (codec === 'h264' ? 'avcC' : 'hvcC'));
    if (!config) throw new Error(`FMP4 ${codec} sample entry is missing codec configuration`);
    const mdhd = child(data, selected.mdia, 'mdhd'); if (!mdhd) throw new Error('FMP4 video track is missing mdhd');
    const mdhdHeader = fullFlags(data, mdhd);
    const timescaleOffset = mdhdHeader.cursor + (mdhdHeader.version === 1 ? 16 : 8);
    if (timescaleOffset + 4 > mdhd.end) throw new Error('Truncated FMP4 mdhd timescale');
    const timescale = data.readUInt32BE(timescaleOffset); if (!timescale) throw new Error('Invalid FMP4 video timescale');
    const tkhd = child(data, selected.trak, 'tkhd'); if (!tkhd) throw new Error('FMP4 video track is missing tkhd');
    const tkhdHeader = fullFlags(data, tkhd); const trackIdOffset = tkhdHeader.cursor + (tkhdHeader.version === 1 ? 16 : 8);
    if (trackIdOffset + 4 > tkhd.end) throw new Error('Truncated FMP4 tkhd track ID');
    const trackId = data.readUInt32BE(trackIdOffset);
    const lengthOffset = codec === 'h264' ? config.bodyStart + 4 : config.bodyStart + 21;
    if (lengthOffset >= config.end) throw new Error(`Truncated FMP4 ${codec} codec configuration`);
    const nalLengthSize = (data[lengthOffset]! & 0x03) + 1;
    if (nalLengthSize === 3) throw new Error('Reserved three-byte NAL length prefix is unsupported');
    let trexDefaultSampleDuration: number | undefined; let trexDefaultSampleSize: number | undefined; let trexDefaultSampleFlags: number | undefined;
    const mvex = child(data, moov, 'mvex');
    if (mvex) for (const trex of childBoxes(data, mvex, 'trex')) {
      const h = fullFlags(data, trex); if (trex.end - h.cursor < 20) throw new Error('Truncated FMP4 trex');
      if (data.readUInt32BE(h.cursor) === trackId) { trexDefaultSampleDuration = data.readUInt32BE(h.cursor + 8); trexDefaultSampleSize = data.readUInt32BE(h.cursor + 12); trexDefaultSampleFlags = data.readUInt32BE(h.cursor + 16); }
    }
    return { trackId, codec, sampleEntry: entry.type, width, height, timescale,
      configurationDigest: createHash('sha256').update(data.subarray(config.bodyStart, config.end)).digest('hex'), nalLengthSize,
      trexDefaultSampleDuration, trexDefaultSampleSize, trexDefaultSampleFlags };
  }

  static inspectFragment(data: Buffer, init: Fmp4InitSummary): Fmp4SampleSummary {
    const top = boxes(data); const moof = top.find(box => box.type === 'moof'); const mdat = top.find(box => box.type === 'mdat');
    if (!moof || !mdat) throw new Error('FMP4 media fragment must contain moof and mdat');
    let count = 0; let bytes = 0; let decodeTime: number | undefined; const durations: number[] = []; const accessUnitDigests: string[] = [];
    const keyframeIndices: number[] = []; const nalTypes: number[][] = [];
    const aggregate = createHash('sha256');
    for (const traf of childBoxes(data, moof, 'traf')) {
      const tfhd = child(data, traf, 'tfhd'); if (!tfhd) continue;
      const h = fullFlags(data, tfhd); if (tfhd.end - h.cursor < 4) throw new Error('Truncated FMP4 tfhd track ID');
      const trackId = data.readUInt32BE(h.cursor); if (trackId !== init.trackId) continue;
      let cursor = h.cursor + 4; let baseDataOffset: number | undefined;
      if (h.flags & 0x000001) { if (cursor + 8 > tfhd.end) throw new Error('Truncated FMP4 tfhd base offset'); const n = data.readBigUInt64BE(cursor); if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Unsafe FMP4 base offset'); baseDataOffset = Number(n); cursor += 8; }
      if (h.flags & 0x000002) cursor += 4;
      let defaultDuration = init.trexDefaultSampleDuration ?? 0; let defaultSize = init.trexDefaultSampleSize ?? 0;
      let defaultFlags = init.trexDefaultSampleFlags;
      if (h.flags & 0x000008) { defaultDuration = data.readUInt32BE(cursor); cursor += 4; }
      if (h.flags & 0x000010) { defaultSize = data.readUInt32BE(cursor); cursor += 4; }
      if (h.flags & 0x000020) { defaultFlags = data.readUInt32BE(cursor); cursor += 4; }
      const tfdt = child(data, traf, 'tfdt');
      if (tfdt) { const d = fullFlags(data, tfdt); decodeTime ??= d.version === 1 ? Number(data.readBigUInt64BE(d.cursor)) : data.readUInt32BE(d.cursor); }
      let sampleDataOffset: number | undefined;
      for (const trun of childBoxes(data, traf, 'trun')) {
        const th = fullFlags(data, trun); if (trun.end - th.cursor < 4) throw new Error('Truncated FMP4 trun sample count');
        const sampleCount = data.readUInt32BE(th.cursor); let p = th.cursor + 4; let runDataOffset: number | undefined;
        if (th.flags & 0x000001) { runDataOffset = data.readInt32BE(p); p += 4; }
        let firstSampleFlags: number | undefined;
        if (th.flags & 0x000004) { firstSampleFlags = data.readUInt32BE(p); p += 4; }
        if (runDataOffset !== undefined) {
          const base = baseDataOffset ?? moof.start; sampleDataOffset = base + runDataOffset;
        } else sampleDataOffset ??= mdat.bodyStart;
        let sampleOffset = sampleDataOffset;
        for (let i = 0; i < sampleCount; i++) {
          let duration = defaultDuration; let size = defaultSize; let sampleFlags = defaultFlags;
          if (th.flags & 0x000100) { duration = data.readUInt32BE(p); p += 4; }
          if (th.flags & 0x000200) { size = data.readUInt32BE(p); p += 4; }
          if (th.flags & 0x000400) { sampleFlags = data.readUInt32BE(p); p += 4; }
          else if (i === 0 && firstSampleFlags !== undefined) sampleFlags = firstSampleFlags;
          if (th.flags & 0x000800) p += 4;
          if (sampleOffset + size > mdat.end || sampleOffset < mdat.bodyStart) throw new Error('FMP4 trun sample points outside mdat payload');
          const sample = data.subarray(sampleOffset, sampleOffset + size);
          const normalized = normalizeAccessUnit(init.codec, splitLengthPrefixedNals(sample, init.nalLengthSize));
          if (!normalized.hasVcl) throw new Error('FMP4 sample contains no VCL NAL units');
          aggregate.update(normalized.digest); accessUnitDigests.push(normalized.digest); nalTypes.push(normalized.nalTypes);
          if (normalized.keyframe || (sampleFlags !== undefined && (sampleFlags & 0x00010000) === 0)) keyframeIndices.push(count);
          sampleOffset += size; bytes += size; count++; durations.push(duration);
        }
        sampleDataOffset = sampleOffset;
      }
    }
    if (!count) throw new Error('FMP4 fragment contains no samples for its declared video track');
    return { count, bytes, accessUnitDigest: aggregate.digest('hex'), accessUnitDigests, keyframeIndices, nalTypes, decodeTime, durations };
  }
}

function childBoxes(data: Buffer, parent: Box, type: string): Box[] {
  return boxes(data, parent.bodyStart, parent.end).filter(box => box.type === type);
}
