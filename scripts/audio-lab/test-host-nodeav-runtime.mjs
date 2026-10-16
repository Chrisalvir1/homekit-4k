import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const root = process.cwd();
const cameraUiApp = process.argv[2];
const runtimeLabel = process.argv[3] ?? 'unspecified-runtime';
const targetSampleRate = Number(process.argv[4] ?? 48_000);
if (!cameraUiApp || !cameraUiApp.endsWith('.app')) {
  throw new Error('Usage: test-host-nodeav-runtime.mjs <verified-camera.ui.app-path> [runtime-label] [Opus-encoder-sample-rate]');
}
if (![8_000, 12_000, 16_000, 24_000, 48_000].includes(targetSampleRate)) throw new Error('Unsupported synthetic Opus encoder sample rate');

const nodeModules = join(resolve(cameraUiApp), 'Contents', 'Resources', 'app', 'node_modules');
const appPackage = JSON.parse(readFileSync(join(nodeModules, 'node-av', 'package.json'), 'utf8'));
const nodeAvPath = join(nodeModules, 'node-av', 'dist', 'api', 'rtp-stream.js');
const RtpModule = await import(pathToFileURL(nodeAvPath).href);
const { AudioRtpInspector } = await import(pathToFileURL(join(root, 'dist', 'audio', 'AudioRtpInspector.js')).href);
const { syntheticOpusOgg } = await import(pathToFileURL(join(root, 'dist', 'audio', 'SyntheticOpusOgg.js')).href);
const { AudioSignalVerifier } = await import(pathToFileURL(join(root, 'dist', 'audio', 'AudioSignalVerifier.js')).href);

const audioRoot = join(root, '.lab-artifacts', 'audio');
const manifestBytes = readFileSync(join(root, 'docs', 'audio-fixtures-manifest.json'));
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const fixture = manifest.fixtures.find(entry => entry.fixtureId === 'pcma-8k-mono');
if (!fixture) throw new Error('Required synthetic PCMA fixture is missing from its manifest');
const fixturePath = join(audioRoot, fixture.filename);
const fixtureBytes = readFileSync(fixturePath);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
if (sha256(fixtureBytes) !== fixture.fixtureSha256) throw new Error('Synthetic source fixture SHA-256 mismatch');

const runId = `HK4K-NODEAV-${randomUUID()}`;
const attemptId = randomUUID();
const sessionId = `HK4K-NODEAV-SESSION-${randomUUID()}`;
const outputPath = join(audioRoot, 'captures', `host-runtime-${attemptId}.ogg`);
const evidencePath = join(audioRoot, 'captures', `host-runtime-${attemptId}.json`);
mkdirSync(join(audioRoot, 'captures'), { recursive: true, mode: 0o700 });

const ffmpegPath = join(nodeModules, 'node-av', 'binary', 'ffmpeg');
const inspector = new AudioRtpInspector('OPUS', 48_000, 1, 111);
const payloads = [];
let closeError;
let closeResolve;
const closed = new Promise(resolveClose => { closeResolve = resolveClose; });
const started = performance.now();
const stream = RtpModule.RTPStream.create(fixturePath, {
  supportedVideoCodecs: [27],
  supportedAudioCodecs: ['libopus'],
  video: { dumpExtra: true },
  audio: { sampleRate: targetSampleRate, channels: 1, payloadType: 111,
    encoderOptions: { frame_duration: 20, b: '24000', application: 'lowdelay' } },
  onAudioPacket: packet => {
    const receivedAtMs = performance.now();
    inspector.push(packet, receivedAtMs);
    payloads.push(Buffer.from(packet.payload));
  },
  onVideoPacket: () => {},
  onClose: error => { closeError = error?.message; closeResolve(); },
});

let outputBytes;
let decodedBytes;
let errorMessage;
try {
  await stream.start();
  const completedInTime = await Promise.race([
    closed.then(() => true),
    new Promise(resolveTimeout => setTimeout(() => resolveTimeout(false), 8_000)),
  ]);
  if (!completedInTime) throw new Error('Synthetic Node-AV file stream did not close within 8 seconds');
  if (closeError) throw new Error(`Node-AV stream closed with error: ${closeError}`);
  outputBytes = syntheticOpusOgg(payloads);
  writeFileSync(outputPath, outputBytes, { mode: 0o600 });
  const decoded = spawnSync(ffmpegPath, ['-v', 'error', '-i', outputPath, '-f', 's16le', '-acodec', 'pcm_s16le', '-ac', '1', '-ar', '8000', '-'],
    { encoding: null, maxBuffer: 16 * 1024 * 1024 });
  if (decoded.status !== 0) throw new Error(`Synthetic Opus decode failed: ${decoded.stderr.toString('utf8').slice(-300)}`);
  decodedBytes = decoded.stdout;
} catch (error) {
  errorMessage = error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500);
} finally {
  try { await stream.stop(); } catch (error) { errorMessage ??= `Cleanup failed: ${String(error).slice(0, 300)}`; }
}

const reference = spawnSync(ffmpegPath, ['-v', 'error', '-i', fixturePath, '-vn', '-f', 's16le', '-acodec', 'pcm_s16le', '-ac', '1', '-ar', '8000', '-'],
  { encoding: null, maxBuffer: 16 * 1024 * 1024 });
if (reference.status !== 0) throw new Error(`Synthetic reference decode failed: ${reference.stderr.toString('utf8').slice(-300)}`);
let signal;
if (decodedBytes) {
  const toSamples = bytes => Int16Array.from({ length: Math.floor(bytes.length / 2) }, (_, index) => bytes.readInt16LE(index * 2));
  signal = new AudioSignalVerifier().compare(toSamples(reference.stdout), toSamples(decodedBytes), 8000);
}
const clock = inspector.snapshot().clock;
const evidence = {
  schemaVersion: 1,
  runId,
  attemptId,
  sessionId,
  captureKind: 'NODE_AV_NATIVE_RUNTIME_CONTROL_NOT_CAMERA_UI_PLUGIN',
  runtimeLabel,
  runtime: { node: process.version, electron: process.versions.electron ?? null, platform: process.platform, arch: process.arch,
    nodeAv: appPackage.version },
  fixture: { fixtureId: fixture.fixtureId, codec: fixture.codec, sampleRate: fixture.sampleRate, channels: fixture.channels,
    fixtureSha256: fixture.fixtureSha256, manifestSha256: sha256(manifestBytes), sourceSequenceDigest: fixture.audioSequenceDigest },
  target: { codec: 'OPUS', encoderSampleRate: targetSampleRate, clockRate: 48_000, channels: 1, packetDurationMs: 20, payloadType: 111 },
  result: errorMessage ? 'FAIL' : signal?.signalPreserved ? 'PASS' : 'FAIL',
  outputAudioSequenceDigest: inspector.snapshot().payloadDigest,
  outputArtifactSha256: outputBytes ? sha256(outputBytes) : undefined,
  decodedSamples: decodedBytes ? decodedBytes.length / 2 : 0,
  decodedDurationMs: decodedBytes ? decodedBytes.length / 16 : 0,
  signal,
  clock,
  packetCount: payloads.length,
  wallCaptureMs: performance.now() - started,
  artifact: outputBytes ? `captures/${basename(outputPath)}` : undefined,
  error: errorMessage,
  limits: ['Synthetic local file fixture only.', 'No Camera.UI plugin lifecycle, real camera, accessory, or HomeKit transport is exercised.'],
};
writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n', { mode: 0o600 });
console.log(JSON.stringify({ runId, attemptId, sessionId, runtime: evidence.runtime, fixtureSha256: fixture.fixtureSha256,
  sourceSequenceDigest: fixture.audioSequenceDigest, result: evidence.result, outputAudioSequenceDigest: evidence.outputAudioSequenceDigest,
  outputArtifactSha256: evidence.outputArtifactSha256, clockStatus: clock.status,
  signalPreserved: signal?.signalPreserved, correlation: signal?.normalizedCorrelation, frequencies: signal?.frequencies,
  evidencePath, error: errorMessage }));
