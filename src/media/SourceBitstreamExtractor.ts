import { createHash } from 'node:crypto';
import { normalizeAccessUnit, splitLengthPrefixedNals, type ElementaryVideoCodec } from './AccessUnitDigest.ts';

interface Box { type: string; start: number; body: number; end: number }
export interface SourceAccessUnit {
  index: number; ptsTicks: number; dtsTicks: number; durationTicks: number; keyframe: boolean; nalTypes: number[]; digest: string;
}
export interface SourceBitstream {
  fixtureId: string; codec: ElementaryVideoCodec; width: number; height: number; timescale: number;
  fps: number; sourceAuCount: number; sourceSequenceDigest: string; keyframeIndices: number[];
  parameterSetTypes: number[]; parameterSetDigests: string[]; accessUnits: SourceAccessUnit[];
}
const MAX_FILE_BYTES = 256 * 1024 * 1024;
const MAX_SAMPLES = 20_000;

function parseBoxes(data: Buffer, start = 0, end = data.length): Box[] {
  const result: Box[] = [];
  for (let offset = start; offset < end;) {
    if (end - offset < 8) throw new Error('Truncated ISO BMFF box header');
    const size32 = data.readUInt32BE(offset); const type = data.toString('ascii', offset + 4, offset + 8);
    let size = size32; let header = 8;
    if (size32 === 1) {
      if (end - offset < 16) throw new Error('Truncated ISO BMFF largesize header');
      const large = data.readBigUInt64BE(offset + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('ISO BMFF box exceeds safe bounds');
      size = Number(large); header = 16;
    } else if (size32 === 0) size = end - offset;
    if (size < header || offset + size > end) throw new Error(`Invalid ISO BMFF ${type} box size`);
    result.push({ type, start: offset, body: offset + header, end: offset + size }); offset += size;
  }
  return result;
}
function children(data: Buffer, parent: Box, type: string, start = parent.body): Box[] {
  return parseBoxes(data, start, parent.end).filter(box => box.type === type);
}
function child(data: Buffer, parent: Box, type: string): Box | undefined { return children(data, parent, type)[0]; }
function need(box: Box | undefined, type: string): Box { if (!box) throw new Error(`MP4 source is missing ${type}`); return box; }
function fullCursor(data: Buffer, box: Box): { version: number; cursor: number } {
  if (box.end - box.body < 4) throw new Error(`Truncated ${box.type} full-box header`);
  return { version: data[box.body]!, cursor: box.body + 4 };
}
function entries(data: Buffer, box: Box, width: number): number[][] {
  const { cursor } = fullCursor(data, box); if (cursor + 4 > box.end) throw new Error(`Truncated ${box.type} entry count`);
  const count = data.readUInt32BE(cursor); let offset = cursor + 4;
  if (count > MAX_SAMPLES) throw new Error(`MP4 ${box.type} entry count exceeds bounds`);
  const rows: number[][] = [];
  for (let i = 0; i < count; i++) {
    if (offset + width > box.end) throw new Error(`Truncated ${box.type} entries`);
    const row: number[] = []; for (let j = 0; j < width; j++) { row.push(data.readUInt32BE(offset)); offset += 4; }
    rows.push(row);
  }
  return rows;
}
function timeTable(data: Buffer, box: Box | undefined, sampleCount: number, signedValue: boolean): number[] {
  if (!box) return Array(sampleCount).fill(0) as number[];
  const { version, cursor } = fullCursor(data, box);
  if (cursor + 4 > box.end) throw new Error(`Truncated ${box.type} entry count`);
  const count = data.readUInt32BE(cursor); let offset = cursor + 4; const values: number[] = [];
  if (count > MAX_SAMPLES) throw new Error(`MP4 ${box.type} entry count exceeds bounds`);
  for (let i = 0; i < count; i++) {
    if (offset + 8 > box.end) throw new Error(`Truncated ${box.type} entries`);
    const run = data.readUInt32BE(offset); const raw = data.readUInt32BE(offset + 4); offset += 8;
    if (run > sampleCount || values.length + run > sampleCount) throw new Error(`Invalid MP4 ${box.type} run length`);
    const value = signedValue && version === 1 ? raw | 0 : raw;
    for (let j = 0; j < run; j++) values.push(value);
  }
  if (values.length !== sampleCount) throw new Error(`MP4 ${box.type} count does not match stsz samples`);
  return values;
}
function sampleSizes(data: Buffer, stsz: Box): number[] {
  const { cursor } = fullCursor(data, stsz); if (cursor + 8 > stsz.end) throw new Error('Truncated MP4 stsz');
  const constantSize = data.readUInt32BE(cursor); const count = data.readUInt32BE(cursor + 4);
  if (!count || count > MAX_SAMPLES) throw new Error('Invalid or excessive MP4 sample count');
  if (constantSize) return Array(count).fill(constantSize) as number[];
  let offset = cursor + 8; const sizes: number[] = [];
  for (let i = 0; i < count; i++) { if (offset + 4 > stsz.end) throw new Error('Truncated MP4 stsz sample sizes'); sizes.push(data.readUInt32BE(offset)); offset += 4; }
  return sizes;
}
function chunkOffsets(data: Buffer, stco?: Box, co64?: Box): number[] {
  const box = stco ?? co64; if (!box) throw new Error('MP4 video track has no chunk offsets');
  const { cursor } = fullCursor(data, box); if (cursor + 4 > box.end) throw new Error(`Truncated MP4 ${box.type}`);
  const count = data.readUInt32BE(cursor); let offset = cursor + 4;
  if (!count || count > MAX_SAMPLES) throw new Error('Invalid or excessive MP4 chunk count');
  const result: number[] = [];
  for (let i = 0; i < count; i++) {
    const width = box.type === 'co64' ? 8 : 4;
    if (offset + width > box.end) throw new Error(`Truncated MP4 ${box.type} entries`);
    const value = width === 8 ? data.readBigUInt64BE(offset) : BigInt(data.readUInt32BE(offset));
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('MP4 chunk offset exceeds safe bounds');
    result.push(Number(value)); offset += width;
  }
  return result;
}
function locateSamples(data: Buffer, offsets: number[], sizes: number[], stsc: Box): number[] {
  const runs = entries(data, stsc, 3);
  if (!runs.length || runs[0]![0] !== 1) throw new Error('Invalid MP4 stsc chunk map');
  for (let i = 1; i < runs.length; i++) if (runs[i]![0]! <= runs[i - 1]![0]!) throw new Error('Unordered MP4 stsc chunk map');
  const result: number[] = []; let sample = 0; let runIndex = 0;
  for (let chunk = 1; chunk <= offsets.length; chunk++) {
    while (runIndex + 1 < runs.length && runs[runIndex + 1]![0]! <= chunk) runIndex++;
    const [firstChunk, perChunk, descriptionIndex] = runs[runIndex]!;
    if (!firstChunk || !perChunk || descriptionIndex !== 1) throw new Error('Unsupported MP4 stsc sample description');
    let position = offsets[chunk - 1]!;
    for (let j = 0; j < perChunk; j++) {
      if (sample >= sizes.length) throw new Error('MP4 stsc references too many samples');
      if (position + sizes[sample]! > data.length) throw new Error('MP4 sample exceeds file bounds');
      result.push(position); position += sizes[sample++]!;
    }
  }
  if (sample !== sizes.length) throw new Error('MP4 stsc chunk map omits samples');
  return result;
}
function aggregate(digests: readonly string[]): string { return createHash('sha256').update(digests.join('')).digest('hex'); }
function readParameterSets(data: Buffer, config: Box, codec: ElementaryVideoCodec): Buffer[] {
  const result: Buffer[] = []; let offset: number;
  const readSizedNal = () => {
    if (offset + 2 > config.end) throw new Error('Truncated codec parameter-set length');
    const size = data.readUInt16BE(offset); offset += 2;
    if (!size || offset + size > config.end) throw new Error('Codec parameter set exceeds configuration bounds');
    const nal = data.subarray(offset, offset + size); offset += size; result.push(nal);
  };
  if (codec === 'h264') {
    if (config.body + 6 > config.end) throw new Error('Truncated avcC parameter-set header');
    let spsCount = data[config.body + 5]! & 0x1f; offset = config.body + 6;
    if (spsCount > 31) throw new Error('Invalid avcC SPS count');
    while (spsCount-- > 0) readSizedNal();
    if (offset >= config.end) throw new Error('Truncated avcC PPS count');
    let ppsCount = data[offset++]!;
    if (ppsCount > 255) throw new Error('Invalid avcC PPS count');
    while (ppsCount-- > 0) readSizedNal();
  } else {
    if (config.body + 23 > config.end) throw new Error('Truncated hvcC parameter-set header');
    const arrayCount = data[config.body + 22]!; offset = config.body + 23;
    for (let i = 0; i < arrayCount; i++) {
      if (offset + 3 > config.end) throw new Error('Truncated hvcC parameter-set array');
      offset++; const nalCount = data.readUInt16BE(offset); offset += 2;
      if (nalCount > MAX_SAMPLES) throw new Error('Excessive hvcC parameter-set count');
      for (let j = 0; j < nalCount; j++) readSizedNal();
    }
  }
  return result;
}

export class SourceBitstreamExtractor {
  static extract(fixtureId: string, data: Buffer, fpsHint?: number): SourceBitstream {
    if (!fixtureId.trim() || data.length < 64 || data.length > MAX_FILE_BYTES) throw new RangeError('Source fixture is empty or exceeds parser bounds');
    const top = parseBoxes(data); const moov = need(top.find(box => box.type === 'moov'), 'moov');
    let chosen: { mdia: Box; stbl: Box; entry: Box; config: Box; codec: ElementaryVideoCodec; nalLengthSize: number } | undefined;
    for (const trak of children(data, moov, 'trak')) {
      const mdia = child(data, trak, 'mdia'); if (!mdia) continue;
      const hdlr = child(data, mdia, 'hdlr'); const minf = child(data, mdia, 'minf'); const stbl = minf && child(data, minf, 'stbl');
      const stsd = stbl && child(data, stbl, 'stsd');
      if (!hdlr || !stsd || hdlr.end - hdlr.body < 12 || data.toString('ascii', hdlr.body + 8, hdlr.body + 12) !== 'vide') continue;
      const { cursor } = fullCursor(data, stsd); if (cursor + 4 > stsd.end) throw new Error('Truncated MP4 stsd');
      if (data.readUInt32BE(cursor) !== 1) throw new Error('MP4 video track must use one sample entry');
      const entry = parseBoxes(data, cursor + 4, stsd.end)[0]; if (!entry) throw new Error('MP4 video stsd has no sample entry');
      const codec: ElementaryVideoCodec | undefined = ['avc1', 'avc3'].includes(entry.type) ? 'h264' : ['hvc1', 'hev1'].includes(entry.type) ? 'hevc' : undefined;
      if (!codec) throw new Error(`Unsupported MP4 source codec entry ${entry.type}`);
      const configType = codec === 'h264' ? 'avcC' : 'hvcC';
      const config = parseBoxes(data, entry.body + 78, entry.end).find(box => box.type === configType);
      if (!config) throw new Error(`MP4 source is missing ${configType}`);
      const lengthByteOffset = codec === 'h264' ? config.body + 4 : config.body + 21;
      if (lengthByteOffset >= config.end) throw new Error(`Truncated MP4 ${configType}`);
      const nalLengthSize = (data[lengthByteOffset]! & 0x03) + 1;
      if (nalLengthSize === 3) throw new Error('Reserved three-byte NAL length prefix is unsupported');
      chosen = { mdia, stbl: need(stbl, 'stbl'), entry, config, codec, nalLengthSize }; break;
    }
    if (!chosen) throw new Error('MP4 fixture contains no supported H.264 or HEVC video track');
    const { mdia, stbl, entry, config, codec, nalLengthSize } = chosen;
    const mdhd = need(child(data, mdia, 'mdhd'), 'mdhd'); const mdhdHeader = fullCursor(data, mdhd);
    const timescaleOffset = mdhdHeader.cursor + (mdhdHeader.version === 1 ? 16 : 8);
    if (timescaleOffset + 4 > mdhd.end) throw new Error('Truncated MP4 mdhd timescale');
    const timescale = data.readUInt32BE(timescaleOffset); if (!timescale) throw new Error('Invalid MP4 timescale');
    const width = data.readUInt16BE(entry.body + 24); const height = data.readUInt16BE(entry.body + 26);
    const sizes = sampleSizes(data, need(child(data, stbl, 'stsz'), 'stsz'));
    const offsets = chunkOffsets(data, child(data, stbl, 'stco'), child(data, stbl, 'co64'));
    const positions = locateSamples(data, offsets, sizes, need(child(data, stbl, 'stsc'), 'stsc'));
    const stts = timeTable(data, child(data, stbl, 'stts'), sizes.length, false);
    const ctts = timeTable(data, child(data, stbl, 'ctts'), sizes.length, true);
    const stss = child(data, stbl, 'stss'); const syncSamples = stss
      ? new Set(entries(data, stss, 1).map(row => row[0]! - 1)) : undefined;
    const units: SourceAccessUnit[] = []; let dts = 0;
    for (let i = 0; i < sizes.length; i++) {
      const offset = positions[i]!; const sample = data.subarray(offset, offset + sizes[i]!);
      const nals = splitLengthPrefixedNals(sample, nalLengthSize); const normalized = normalizeAccessUnit(codec, nals);
      if (normalized.hasVcl) units.push({ index: units.length, ptsTicks: dts + ctts[i]!, dtsTicks: dts,
        durationTicks: stts[i]!, keyframe: syncSamples ? syncSamples.has(i) : normalized.keyframe,
        nalTypes: normalized.nalTypes, digest: normalized.digest });
      dts += stts[i]!;
    }
    if (!units.length || !width || !height) throw new Error('MP4 fixture has no bounded VCL video samples or dimensions');
    const keyframeIndices = units.filter(unit => unit.keyframe).map(unit => unit.index);
    const parameterSets = readParameterSets(data, config, codec);
    const durations = stts.filter(Boolean); const measuredFps = fpsHint ?? (durations.length ? timescale / durations.reduce((sum, value) => sum + value, 0) * durations.length : 0);
    return { fixtureId, codec, width, height, timescale, fps: measuredFps, sourceAuCount: units.length,
      sourceSequenceDigest: aggregate(units.map(unit => unit.digest)), keyframeIndices,
      parameterSetTypes: parameterSets.map(nal => codec === 'h264' ? nal[0]! & 0x1f : (nal[0]! >> 1) & 0x3f),
      parameterSetDigests: parameterSets.map(nal => createHash('sha256').update(nal).digest('hex')), accessUnits: units };
  }
}
