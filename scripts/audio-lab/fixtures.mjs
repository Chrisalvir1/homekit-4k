import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
export const ffmpeg = process.env.HK4K_FFMPEG ?? 'ffmpeg';
export const audioRoot = resolve('.lab-artifacts/audio');
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export function run(args, label) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...args], { encoding: null, maxBuffer: 32 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`${label}: ${r.error?.message ?? r.stderr.toString().slice(-1800)}`);
  return r.stdout;
}
export function pcm(file, rate = 8000) { return run(['-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-c:a', 'pcm_s16le', '-f', 's16le', '-'], 'decode synthetic signal'); }
export function makeFixtures() {
  mkdirSync(audioRoot, { recursive: true });
  if (existsSync('docs/audio-fixtures-manifest.json')) {
    const bytes = readFileSync('docs/audio-fixtures-manifest.json'); const manifest = JSON.parse(bytes);
    for (const entry of manifest.fixtures) {
      if (sha(readFileSync(join(audioRoot, entry.filename))) !== entry.fixtureSha256 || sha(pcm(join(audioRoot, entry.filename), entry.sampleRate)) !== entry.audioSequenceDigest) throw new Error('Retained audio fixture does not match canonical manifest; refusing regeneration.');
    }
    return { manifest, manifestSha256: sha(bytes), entries: manifest.fixtures };
  }
  const raw = Buffer.alloc(48000 * 4 * 2);
  for (let i = 0; i < 48000 * 4; i++) {
    const t = i / 48000;
    // Tone 440, linear chirp 350→1200, tone 880, tone 660. Short deterministic markers.
    const phase = t < 1 ? 440 * t : t < 2 ? 350 * (t - 1) + 425 * (t - 1) ** 2 : t < 3 ? 880 * (t - 2) : 660 * (t - 3);
    const envelope = Math.min(1, (t % 1) * 100, (1 - t % 1) * 100);
    const marker = t > 3.5 && t < 3.51 ? Math.sin(2 * Math.PI * 1500 * t) * 2000 : 0;
    raw.writeInt16LE(Math.round(9000 * envelope * Math.sin(2 * Math.PI * phase) + marker), i * 2);
  }
  const reference = join(audioRoot, 'reference.s16le'); writeFileSync(reference, raw, { mode: 0o600 });
  const specs = [
    ['pcma-8k-mono', 'PCMA', 8000, 'pcm_alaw', 'wav'], ['pcmu-8k-mono', 'PCMU', 8000, 'pcm_mulaw', 'wav'],
    ['aac-48k-mono', 'AAC', 48000, 'aac', 'm4a'], ['opus-48k-mono', 'OPUS', 48000, 'libopus', 'ogg'],
    ['pcm-8k-mono', 'PCM', 8000, 'pcm_s16le', 'wav'], ['pcm-16k-mono', 'PCM', 16000, 'pcm_s16le', 'wav'], ['pcm-48k-mono', 'PCM', 48000, 'pcm_s16le', 'wav'],
  ];
  const entries = [];
  const ffmpegVersion = spawnSync(ffmpeg, ['-version'], { encoding: 'utf8' }).stdout.split('\n')[0];
  for (const [fixtureId, codec, sampleRate, encoder, extension] of specs) {
    const filename = `${fixtureId}.${extension}`, file = join(audioRoot, filename);
    const args = ['-y', '-f', 's16le', '-ar', '48000', '-ac', '1', '-i', reference, '-map_metadata', '-1', '-ar', String(sampleRate), '-ac', '1', '-c:a', encoder];
    if (codec === 'OPUS') args.push('-frame_duration', '20', '-application', 'lowdelay', '-b:a', '24k');
    if (codec === 'AAC') args.push('-profile:a', 'aac_low', '-b:a', '32k');
    run([...args, file], 'encode fixture');
    const decoded = pcm(file, sampleRate);
    entries.push({ fixtureId, filename, codec, sampleRate, channels: 1, durationMs: decoded.length / 2 / sampleRate * 1000,
      sampleCount: decoded.length / 2, fixtureSha256: sha(readFileSync(file)), audioSequenceDigest: sha(decoded),
      generatorVersion: 'homekit4k-synthetic-audio/1.0.0', signal: '440Hz / chirp350-1200Hz / 880Hz / 660Hz+markers', ffmpegVersion });
  }
  const manifest = { schemaVersion: 1, signalDurationMs: 4000, referencePcmSha256: sha(raw), fixtures: entries };
  const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync('docs/audio-fixtures-manifest.json', bytes); writeFileSync(join(audioRoot, 'manifest.json'), bytes, { mode: 0o600 });
  return { manifest, manifestSha256: sha(bytes), entries };
}
