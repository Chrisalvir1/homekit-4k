/** RFC 3640 MPEG4-GENERIC AAC-hbr, SizeLength=13, IndexLength=3. Fragmented AUs fail closed. */
export function parseAacRtp(payload: Uint8Array): Buffer[] {
  if (payload.length < 4) throw new Error('Truncated AAC RTP packet');
  const data = Buffer.from(payload), bits = data.readUInt16BE(0);
  if (!bits || bits % 16 || bits > 1024) throw new Error('Unsupported AAC AU header layout');
  const count = bits / 16; let offset = 2 + bits / 8;
  if (offset > data.length) throw new Error('Truncated AAC AU headers');
  const units: Buffer[] = [];
  for (let i = 0; i < count; i++) {
    const header = data.readUInt16BE(2 + i * 2), size = header >>> 3;
    if ((header & 7) !== 0 || !size || offset + size > data.length) throw new Error('Fragmented or indexed AAC AUs are not supported by the bounded inspector');
    units.push(data.subarray(offset, offset + size)); offset += size;
  }
  if (offset !== data.length) throw new Error('Unexpected AAC RTP payload bytes');
  return units;
}
