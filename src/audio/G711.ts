/** ITU G.711 byte decoding. RTP PCMA/PCMU have one 8-bit sample per channel. */
export function decodeALaw(byte: number): number {
  const a = (byte & 255) ^ 0x55; let value = (a & 15) << 4; const segment = (a & 112) >> 4;
  value += segment === 0 ? 8 : 264;
  if (segment > 1) value <<= segment - 1;
  return a & 128 ? value : -value;
}
export function decodeMuLaw(byte: number): number {
  const u = (~byte) & 255; const value = (((u & 15) << 3) + 132) << ((u & 112) >> 4);
  return u & 128 ? 132 - value : value - 132;
}
export function decodeG711(payload: Uint8Array, codec: 'PCMA' | 'PCMU'): Int16Array {
  return Int16Array.from(payload, codec === 'PCMA' ? decodeALaw : decodeMuLaw);
}
