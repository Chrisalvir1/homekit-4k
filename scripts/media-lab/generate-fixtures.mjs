import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(scriptDir, '../..');
const fixturesDir = resolve(root, '.lab-fixtures');
const manifestPath = resolve(root, 'docs/fixtures-manifest.json');
const ffmpeg = process.env.HK4K_FFMPEG ?? 'ffmpeg';
const ffprobe = process.env.HK4K_FFPROBE ?? 'ffprobe';
const generatorVersion = 'homekit4k-fixture-generator/1.1.0';
const durationSeconds = 5;
const fixtures = [
  { fixtureId: 'h264-720p', codec: 'H264', width: 1280, height: 720, fps: 30, profile: 'High', level: '3.1', encoder: 'h264_videotoolbox', fallbackEncoder: 'libx264' },
  { fixtureId: 'h264-1080p', codec: 'H264', width: 1920, height: 1080, fps: 30, profile: 'High', level: '4.0', encoder: 'h264_videotoolbox', fallbackEncoder: 'libx264' },
  { fixtureId: 'h264-2k', codec: 'H264', width: 2560, height: 1440, fps: 30, profile: 'High', level: '5.1', encoder: 'h264_videotoolbox', fallbackEncoder: 'libx264' },
  { fixtureId: 'hevc-1080p', codec: 'HEVC', width: 1920, height: 1080, fps: 30, profile: 'Main', level: '4.0', encoder: 'hevc_videotoolbox', fallbackEncoder: 'libx265' },
  { fixtureId: 'hevc-2k', codec: 'HEVC', width: 2560, height: 1440, fps: 30, profile: 'Main', level: '5.0', encoder: 'hevc_videotoolbox', fallbackEncoder: 'libx265' },
  { fixtureId: 'hevc-4k', codec: 'HEVC', width: 3840, height: 2160, fps: 24, profile: 'Main', level: '5.1', encoder: 'hevc_videotoolbox', fallbackEncoder: 'libx265' },
];

function run(command, args, label) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status}): ${result.stderr.slice(-3000)}`);
  return `${result.stdout}${result.stderr}`;
}

await mkdir(fixturesDir, { recursive: true });
const versionOutput = run(ffmpeg, ['-version'], 'ffmpeg version check');
const version = versionOutput.split('\n')[0].trim();
const encoders = run(ffmpeg, ['-hide_banner', '-encoders'], 'ffmpeg encoder inventory');
const ffprobeVersion = run(ffprobe, ['-version'], 'ffprobe version check').split('\n')[0].trim();
const generatedAt = new Date().toISOString();
const entries = [];

for (const fixture of fixtures) {
  const encoder = encoders.includes(fixture.encoder) ? fixture.encoder : fixture.fallbackEncoder;
  if (!encoders.includes(encoder)) throw new Error(`Neither ${fixture.encoder} nor ${fixture.fallbackEncoder} is available`);
  const filename = `${fixture.fixtureId}.mp4`;
  const outputPath = resolve(fixturesDir, filename);
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi',
    '-i', `testsrc2=size=${fixture.width}x${fixture.height}:rate=${fixture.fps}`,
    '-t', String(durationSeconds), '-an', '-c:v', encoder,
    '-pix_fmt', 'yuv420p', '-profile:v', fixture.profile.toLowerCase(), '-level:v', fixture.level,
    '-r', String(fixture.fps), '-g', String(fixture.fps), '-b:v', fixture.codec === 'H264' ? '6000k' : '5000k',
  ];
  if (encoder === 'libx264') args.push('-preset', 'ultrafast', '-tune', 'zerolatency', '-x264-params', 'scenecut=0');
  if (encoder === 'libx265') args.push('-preset', 'ultrafast', '-x265-params', `level-idc=${fixture.level.replace('.', '')}:repeat-headers=1:log-level=error`);
  args.push('-movflags', '+faststart', outputPath);
  run(ffmpeg, args, `generate ${fixture.fixtureId}`);
  const data = await readFile(outputPath);
  const probeText = run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
    'stream=codec_name,codec_long_name,profile,level,width,height,pix_fmt,r_frame_rate,avg_frame_rate,bit_rate,extradata_size:format=duration,format_name',
    '-of', 'json', outputPath], `ffprobe ${fixture.fixtureId}`);
  const parsed = JSON.parse(probeText);
  const stream = parsed.streams?.[0];
  const probed = { ...stream, ...parsed.format };
  if (stream?.width !== fixture.width || stream?.height !== fixture.height || stream?.codec_name !== (fixture.codec === 'H264' ? 'h264' : 'hevc')) {
    throw new Error(`ffprobe ground truth mismatch for ${fixture.fixtureId}: ${JSON.stringify(probed)}`);
  }
  entries.push({
    ...fixture,
    container: 'mp4',
    filename,
    durationSeconds,
    pixelFormat: 'yuv420p',
    audio: false,
    sha256: createHash('sha256').update(data).digest('hex'),
    sizeBytes: data.byteLength,
    encoder,
    ffprobeVersion,
    encoderVersion: version,
    generatorVersion,
    generatedAt,
    ffprobeGroundTruth: probed,
    verified: true,
    verificationNote: 'ffprobe verified codec, dimensions and the media container; Camera.UI probe and real media pipeline validation pending.',
  });
}

await writeFile(manifestPath, `${JSON.stringify({ schemaVersion: 1, generatorVersion, ffmpegExecutable: basename(ffmpeg), ffmpegVersion: version, generatedAt, fixtures: entries }, null, 2)}\n`);
process.stdout.write(`Generated ${entries.length} synthetic video-only fixtures in ${fixturesDir}\nManifest: ${manifestPath}\n`);
