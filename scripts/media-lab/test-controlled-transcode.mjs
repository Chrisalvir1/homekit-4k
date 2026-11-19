import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { NativePassthroughVerifier } from '../../dist/media/NativePassthroughVerifier.js';

const ffmpeg = process.env.HK4K_FFMPEG ?? 'ffmpeg';
const root = resolve('.lab-artifacts');
await mkdir(root, { recursive: true });
const scratch = await mkdtemp(join(root, 'controlled-transcode-'));

function run(args, label) {
  const result = spawnSync(ffmpeg, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.error) throw new Error(`${label}: cannot run ${ffmpeg}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status}): ${result.stderr.slice(-2500)}`);
  return result.stdout;
}

const encoderInventory = spawnSync(ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8' });
if (encoderInventory.error || encoderInventory.status !== 0) {
  throw new Error(`cannot inspect ${ffmpeg} encoders: ${encoderInventory.error?.message ?? encoderInventory.stderr.slice(-1200)}`);
}
const availableEncoders = `${encoderInventory.stdout}${encoderInventory.stderr}`;
const encoder = availableEncoders.includes('h264_videotoolbox') ? 'h264_videotoolbox'
  : availableEncoders.includes('libx264') ? 'libx264' : undefined;
if (!encoder) throw new Error(`${ffmpeg} must provide h264_videotoolbox or libx264 for the controlled H.264 transcode test`);
const softwareEncoderOptions = encoder === 'libx264'
  ? ['-preset', 'ultrafast', '-tune', 'zerolatency', '-x264-params', 'scenecut=0'] : [];

function frameHashes(file) {
  const text = run(['-hide_banner', '-v', 'error', '-i', file, '-map', '0:v:0', '-c:v', 'copy',
    '-f', 'framehash', '-hash', 'sha256', '-'], `inspect packet hashes for ${file}`);
  const digests = [];
  for (const line of text.split(/\r?\n/u)) {
    if (!line || line.startsWith('#')) continue;
    const digest = line.split(',').at(-1)?.trim();
    if (!digest || !/^[a-f0-9]{64}$/iu.test(digest)) throw new Error('Unexpected FFmpeg framehash output');
    digests.push(digest.toLowerCase());
  }
  if (!digests.length) throw new Error(`No video packet hashes produced for ${file}`);
  return digests;
}

const sequenceDigest = items => createHash('sha256').update(items.join('')).digest('hex');
try {
  // This is an explicit test-only re-encode: a known 1080p source is decoded,
  // resized and encoded again as 720p H.264. It never participates in plugin routing.
  const input = join(scratch, 'input-h264-1080p.mp4');
  const output = join(scratch, 'output-h264-720p-transcoded.mp4');
  run(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30',
    '-t', '3', '-an', '-c:v', encoder, ...softwareEncoderOptions, '-pix_fmt', 'yuv420p', '-profile:v', 'high',
    '-level:v', '4.0', '-r', '30', '-g', '30', '-b:v', '6000k', input], 'generate H.264 1080p source');
  run(['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-map', '0:v:0', '-vf', 'scale=1280:720:flags=bicubic',
    '-an', '-c:v', encoder, ...softwareEncoderOptions, '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level:v', '3.1',
    '-r', '30', '-g', '30', '-b:v', '2500k', output], 'controlled H.264 1080p-to-720p transcode');
  const inputPackets = frameHashes(input); const outputPackets = frameHashes(output);
  const sourceCounts = new Map();
  for (const digest of inputPackets) sourceCounts.set(digest, (sourceCounts.get(digest) ?? 0) + 1);
  let matchedPackets = 0;
  for (const digest of outputPackets) {
    const count = sourceCounts.get(digest) ?? 0;
    if (count > 0) { matchedPackets++; sourceCounts.set(digest, count - 1); }
  }
  if (sequenceDigest(inputPackets) === sequenceDigest(outputPackets) || matchedPackets === outputPackets.length) {
    throw new Error('Controlled transcode unexpectedly preserved all compressed access units');
  }
  const now = new Date().toISOString(); const sessionId = `HK4K-CONTROLLED-TRANSCODE-${Date.now()}`;
  const result = new NativePassthroughVerifier().verify([
    { sessionId, observedAt: now, kind: 'PROCESSING_TRACE', operation: 'ENCODER' },
    { sessionId, observedAt: now, kind: 'BITSTREAM_COMPARISON', normalization: ['CONTAINER', 'ANNEX_B_LENGTH_PREFIX'],
      inputAccessUnitDigest: sequenceDigest(inputPackets), outputAccessUnitDigest: sequenceDigest(outputPackets),
      matchedAccessUnits: matchedPackets },
  ], sessionId);
  if (result.mode !== 'VIDEO_TRANSCODING') throw new Error(`Expected VIDEO_TRANSCODING, received ${result.mode}`);
  process.stdout.write(`${JSON.stringify({ kind: 'HARNESS_CONTROLLED_TRANSCODE', ffmpeg, source: 'H.264 1920x1080 30fps',
    output: 'H.264 1280x720 30fps', encoder, inputPackets: inputPackets.length, outputPackets: outputPackets.length,
    matchedPackets, inputSequenceDigest: sequenceDigest(inputPackets), outputSequenceDigest: sequenceDigest(outputPackets),
    classification: result.mode, trace: 'ENCODER', mediaFilesRemoved: true }, null, 2)}\n`);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
