import { createHash } from 'node:crypto';

export type ElementaryVideoCodec = 'h264' | 'hevc';
export interface NormalizedAccessUnit {
  digest: string;
  nalTypes: number[];
  hasVcl: boolean;
  keyframe: boolean;
}

/** Hashes only ordered VCL NAL bytes; AUD, SEI, and parameter-set placement are packaging metadata. */
export function normalizeAccessUnit(codec: ElementaryVideoCodec, nals: readonly Buffer[]): NormalizedAccessUnit {
  const vcl: Buffer[] = []; const nalTypes: number[] = []; let hasVcl = false; let keyframe = false;
  for (const nal of nals) {
    if (!nal.length) continue;
    const type = codec === 'h264' ? nal[0]! & 0x1f : (nal[0]! >> 1) & 0x3f;
    nalTypes.push(type);
    if (codec === 'h264') {
      if (type >= 1 && type <= 5) { hasVcl = true; vcl.push(nal); }
      if (type === 5) keyframe = true;
    } else {
      if (type <= 31) { hasVcl = true; vcl.push(nal); }
      if (type >= 16 && type <= 23) keyframe = true; // IRAP
    }
  }
  const hash = createHash('sha256');
  for (const nal of vcl) { const length = Buffer.alloc(4); length.writeUInt32BE(nal.length); hash.update(length); hash.update(nal); }
  return { digest: hash.digest('hex'), nalTypes, hasVcl, keyframe };
}

export function splitLengthPrefixedNals(data: Buffer, lengthSize: number, maxNals = 4096): Buffer[] {
  if (![1, 2, 4].includes(lengthSize)) throw new Error('Invalid NAL length-prefix size');
  const nals: Buffer[] = []; let offset = 0;
  while (offset < data.length) {
    if (offset + lengthSize > data.length) throw new Error('Truncated NAL length prefix');
    let size = 0; for (let i = 0; i < lengthSize; i++) size = size * 256 + data[offset + i]!;
    offset += lengthSize;
    if (!size || offset + size > data.length) throw new Error('NAL length exceeds sample bounds');
    nals.push(data.subarray(offset, offset + size)); offset += size;
    if (nals.length > maxNals) throw new Error('Sample contains too many NAL units');
  }
  return nals;
}
