export interface IsoBox { type: string; start: number; body: number; end: number }
export function isoBoxes(data: Buffer, start = 0, end = data.length): IsoBox[] {
  if (data.length > 32 * 1024 * 1024 || start < 0 || end > data.length) throw new Error('ISO BMFF bounds exceeded');
  const result: IsoBox[] = []; let offset = start;
  while (offset < end) {
    if (offset + 8 > end || result.length >= 4096) throw new Error('Truncated or excessive ISO boxes');
    let size = data.readUInt32BE(offset), header = 8;
    if (size === 1) { if (offset + 16 > end) throw new Error('Truncated large ISO box'); const n = data.readBigUInt64BE(offset + 8); if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Unsafe ISO box'); size = Number(n); header = 16; }
    if (size === 0) size = end - offset;
    if (size < header || offset + size > end) throw new Error('Invalid ISO box size');
    result.push({ type: data.toString('ascii', offset + 4, offset + 8), start: offset, body: offset + header, end: offset + size }); offset += size;
  }
  return result;
}
export const isoChildren = (data: Buffer, parent: IsoBox, type: string): IsoBox[] => isoBoxes(data, parent.body, parent.end).filter(b => b.type === type);
export function isoChild(data: Buffer, parent: IsoBox, type: string): IsoBox { const b = isoChildren(data, parent, type)[0]; if (!b) throw new Error(`Missing ISO ${type}`); return b; }
export function need(box: IsoBox, position: number, bytes: number): void { if (position < box.body || position + bytes > box.end) throw new Error(`Truncated ISO ${box.type}`); }
export function fullBox(data: Buffer, box: IsoBox) { need(box, box.body, 4); return { version: data[box.body]!, flags: data.readUIntBE(box.body + 1, 3), cursor: box.body + 4 }; }
