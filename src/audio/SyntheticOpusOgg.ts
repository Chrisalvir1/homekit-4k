import { inspectOpusPacket } from './OpusPacket.ts';
function crc(data: Buffer): number { let value = 0; for (const byte of data) { value = (value ^ byte << 24) >>> 0; for (let b = 0; b < 8; b++) value = ((value << 1) ^ (value & 0x80000000 ? 0x04c11db7 : 0)) >>> 0; } return value; }
/** Temporary synthetic laboratory decode transport. Never used by diagnostic export. */
export function syntheticOpusOgg(packets: readonly Buffer[], channels = 1): Buffer {
  if (channels !== 1 || !packets.length || packets.length > 1024 || packets.reduce((s, p) => s + p.length, 0) > 2_000_000) throw new Error('Synthetic Opus capture bound exceeded');
  const head = Buffer.alloc(19); head.write('OpusHead'); head[8] = 1; head[9] = channels; head.writeUInt32LE(48000, 12);
  const tags = Buffer.alloc(16); tags.write('OpusTags'); tags.writeUInt32LE(0, 8); tags.writeUInt32LE(0, 12);
  let sequence = 0, granule = 0; const pages: Buffer[] = [];
  const page = (payload: Buffer, flags: number, position: number) => {
    const lace = [...Array(Math.floor(payload.length / 255)).fill(255), payload.length % 255];
    const header = Buffer.alloc(27 + lace.length); header.write('OggS'); header[5] = flags;
    header.writeBigUInt64LE(BigInt(position), 6); header.writeUInt32LE(0x484b344b, 14); header.writeUInt32LE(sequence++, 18); header[26] = lace.length;
    Buffer.from(lace).copy(header, 27); const bytes = Buffer.concat([header, payload]); bytes.writeUInt32LE(crc(bytes), 22); pages.push(bytes);
  };
  page(head, 2, 0); page(tags, 0, 0);
  packets.forEach((p, i) => { granule += Math.round(inspectOpusPacket(p).durationMs * 48); page(p, i === packets.length - 1 ? 4 : 0, granule); });
  return Buffer.concat(pages);
}
