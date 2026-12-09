import { createHash } from 'node:crypto';
import { inspectAudioSpecificConfig } from './AacConfiguration.ts';
import { isoBoxes, isoChild, isoChildren, fullBox, need } from './IsoBmff.ts';
import type { IsoBox } from './IsoBmff.ts';
export interface AudioTrackInfo {
  trackId: number; timescale: number; sampleEntry: 'mp4a'; audioSpecificConfig: string;
  config: ReturnType<typeof inspectAudioSpecificConfig>; defaultDuration: number; defaultSize: number;
}
function decoderSpecificInfo(data: Buffer, box: IsoBox): Buffer {
  const descriptor = (position: number, end: number) => {
    if (position + 2 > end) throw new Error('Truncated ES descriptor'); const tag = data[position++]!;
    let length = 0, terminated = false;
    for (let i = 0; i < 4; i++) { if (position >= end) throw new Error('Truncated ES length'); const byte = data[position++]!; length = length * 128 + (byte & 127); if (!(byte & 128)) { terminated = true; break; } }
    if (!terminated || position + length > end) throw new Error('Invalid ES descriptor length');
    return { tag, start: position, end: position + length };
  };
  const es = descriptor(box.body + 4, box.end); if (es.tag !== 3 || es.start + 3 > es.end) throw new Error('Missing ES descriptor');
  let p = es.start + 3; const flags = data[es.start + 2]!;
  if (flags & 128) p += 2;
  if (flags & 64) { if (p >= es.end) throw new Error('Truncated ES URL'); p += 1 + data[p]!; }
  if (flags & 32) p += 2;
  const decoder = descriptor(p, es.end); if (decoder.tag !== 4 || decoder.start + 13 > decoder.end) throw new Error('Missing decoder config');
  const specific = descriptor(decoder.start + 13, decoder.end); if (specific.tag !== 5) throw new Error('Missing AudioSpecificConfig');
  return data.subarray(specific.start, specific.end);
}
export class AudioRecordingInspector {
  static inspectInit(data: Buffer): AudioTrackInfo {
    const moov = isoBoxes(data).find(b => b.type === 'moov'); if (!moov) throw new Error('Missing moov');
    for (const trak of isoChildren(data, moov, 'trak')) {
      const mdia = isoChild(data, trak, 'mdia'), handler = isoChild(data, mdia, 'hdlr');
      need(handler, handler.body + 8, 4); if (data.toString('ascii', handler.body + 8, handler.body + 12) !== 'soun') continue;
      const tkhd = isoChild(data, trak, 'tkhd'), tk = fullBox(data, tkhd); const idAt = tk.cursor + (tk.version === 1 ? 16 : 8); need(tkhd, idAt, 4); const trackId = data.readUInt32BE(idAt);
      const mdhd = isoChild(data, mdia, 'mdhd'), md = fullBox(data, mdhd); const scaleAt = md.cursor + (md.version === 1 ? 16 : 8); need(mdhd, scaleAt, 4); const timescale = data.readUInt32BE(scaleAt); if (!timescale) throw new Error('Invalid audio timescale');
      const stbl = isoChild(data, isoChild(data, mdia, 'minf'), 'stbl'), stsd = isoChild(data, stbl, 'stsd');
      need(stsd, stsd.body, 8); const entry = isoBoxes(data, stsd.body + 8, stsd.end)[0];
      if (!entry || entry.type !== 'mp4a') throw new Error('Unsupported audio sample entry');
      need(entry, entry.body, 28); if (data.readUInt16BE(entry.body + 8) !== 0) throw new Error('Unsupported audio sample entry version');
      const esds = isoBoxes(data, entry.body + 28, entry.end).find(b => b.type === 'esds'); if (!esds) throw new Error('Missing audio esds');
      const asc = decoderSpecificInfo(data, esds); const config = inspectAudioSpecificConfig(asc);
      let defaultDuration = 0, defaultSize = 0;
      const mvex = isoChildren(data, moov, 'mvex')[0];
      if (mvex) for (const trex of isoChildren(data, mvex, 'trex')) { need(trex, trex.body + 4, 20); if (data.readUInt32BE(trex.body + 4) === trackId) { defaultDuration = data.readUInt32BE(trex.body + 12); defaultSize = data.readUInt32BE(trex.body + 16); } }
      return { trackId, timescale, sampleEntry: 'mp4a', audioSpecificConfig: asc.toString('hex'), config, defaultDuration, defaultSize };
    }
    throw new Error('AUDIO_MISSING: no audio track');
  }
  static inspectFragment(data: Buffer, init: Pick<AudioTrackInfo, 'trackId' | 'timescale' | 'defaultDuration' | 'defaultSize'>) {
    const top = isoBoxes(data), moof = top.find(b => b.type === 'moof'), mdats = top.filter(b => b.type === 'mdat');
    if (!moof || !mdats.length) throw new Error('Missing media fragment boxes');
    const digest = createHash('sha256'); let count = 0, bytes = 0, duration = 0, decodeTime: number | undefined;
    for (const traf of isoChildren(data, moof, 'traf')) {
      const tfhd = isoChild(data, traf, 'tfhd'), h = fullBox(data, tfhd); need(tfhd, h.cursor, 4);
      if (data.readUInt32BE(h.cursor) !== init.trackId) continue;
      let p = h.cursor + 4, base = moof.start, sampleDuration = init.defaultDuration, size = init.defaultSize;
      if (h.flags & 1) { need(tfhd, p, 8); const n = data.readBigUInt64BE(p); if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Unsafe audio data offset'); base = Number(n); p += 8; }
      if (h.flags & 2) p += 4;
      if (h.flags & 8) { need(tfhd, p, 4); sampleDuration = data.readUInt32BE(p); p += 4; }
      if (h.flags & 16) { need(tfhd, p, 4); size = data.readUInt32BE(p); p += 4; }
      if (h.flags & 32) { need(tfhd, p, 4); p += 4; }
      const dt = isoChild(data, traf, 'tfdt'), d = fullBox(data, dt); need(dt, d.cursor, d.version === 1 ? 8 : 4);
      const time = d.version === 1 ? Number(data.readBigUInt64BE(d.cursor)) : data.readUInt32BE(d.cursor); if (!Number.isSafeInteger(time)) throw new Error('Unsafe audio decode time'); decodeTime = time;
      let offset: number | undefined;
      for (const trun of isoChildren(data, traf, 'trun')) {
        const t = fullBox(data, trun); need(trun, t.cursor, 4); const n = data.readUInt32BE(t.cursor); if (n > 4096) throw new Error('Excessive audio samples'); let cursor = t.cursor + 4;
        if (t.flags & 1) { need(trun, cursor, 4); offset = base + data.readInt32BE(cursor); cursor += 4; }
        if (t.flags & 4) { need(trun, cursor, 4); cursor += 4; }
        if (offset === undefined) throw new Error('Unspecified audio data offset');
        for (let i = 0; i < n; i++) {
          let sd = sampleDuration, ss = size;
          if (t.flags & 256) { need(trun, cursor, 4); sd = data.readUInt32BE(cursor); cursor += 4; }
          if (t.flags & 512) { need(trun, cursor, 4); ss = data.readUInt32BE(cursor); cursor += 4; }
          if (t.flags & 1024) { need(trun, cursor, 4); cursor += 4; }
          if (t.flags & 2048) { need(trun, cursor, 4); cursor += 4; }
          if (!sd || !ss || !mdats.some(b => offset! >= b.body && offset! + ss <= b.end)) throw new Error('Invalid or missing audio sample');
          digest.update(data.subarray(offset, offset + ss)); offset += ss; count++; bytes += ss; duration += sd;
        }
      }
    }
    if (!count || decodeTime === undefined) throw new Error('AUDIO_MISSING: no samples in audio track');
    return { count, bytes, decodeTime, endDecodeTime: decodeTime + duration, durationTicks: duration,
      durationMs: duration / init.timescale * 1000, sampleDigest: digest.digest('hex') };
  }
}
