export function parseAudioRtp(data: Buffer) {
  if (data.length < 12 || data[0]! >> 6 !== 2) throw new Error('Invalid RTP v2 packet');
  let offset = 12 + (data[0]! & 15) * 4; if (offset > data.length) throw new Error('Truncated RTP CSRC');
  if (data[0]! & 16) { if (offset + 4 > data.length) throw new Error('Truncated RTP extension'); offset += 4 + data.readUInt16BE(offset + 2) * 4; }
  const padding = data[0]! & 32 ? data.at(-1)! : 0;
  if ((data[0]! & 32 && !padding) || offset >= data.length - padding) throw new Error('Invalid RTP payload/padding');
  return { header: { sequenceNumber: data.readUInt16BE(2), timestamp: data.readUInt32BE(4), payloadType: data[1]! & 127, ssrc: data.readUInt32BE(8) }, payload: data.subarray(offset, data.length - padding) };
}
