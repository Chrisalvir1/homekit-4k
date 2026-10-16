/** TOC duration inspection, RFC 6716 §3.1. Does not claim to decode/authenticate audio. */
export function inspectOpusPacket(payload: Uint8Array): { durationMs: number; frames: number; stereo: boolean } {
  if (payload.length < 1 || payload.length > 65535) throw new Error('Invalid Opus packet size');
  const toc = payload[0]!; const config = toc >> 3;
  const frameMs = config >= 16 ? 2.5 * 2 ** (config & 3) : config >= 12 ? 10 * 2 ** (config & 1) : [10, 20, 40, 60][config & 3]!;
  const code = toc & 3;
  const frames = code === 0 ? 1 : code === 3 ? (payload[1] ?? 0) & 63 : 2;
  if (!frames || frames > 48 || frames * frameMs > 120 || (code === 3 && payload.length < 2)) throw new Error('Invalid Opus frame count');
  if (code === 1 && (payload.length - 1) % 2 !== 0) throw new Error('Invalid Opus CBR packet');
  return { durationMs: frames * frameMs, frames, stereo: !!(toc & 4) };
}
