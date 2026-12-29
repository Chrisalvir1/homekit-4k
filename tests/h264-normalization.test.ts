import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import type { CameraRecordingConfiguration } from '@homebridge/hap-nodejs';
import { inspectH264AudioRuntime, probeH264Audio } from '../src/h264/AudioRuntime.ts';
import { H264LiveRtpSession, liveArgs, type H264LiveProfile } from '../src/h264/LiveRtpSession.ts';
import { makeFmp4Init, makeFmp4Fragment } from './fmp4-fixture.ts';
import { H264RecordingSession, h264RecordingArgs, recordingStallLimitMs } from '../src/h264/H264RecordingSession.ts';
import { h264SenderReport } from '../src/h264/H264CameraStreamDelegate.ts';
import { AudioRecordingInspector } from '../src/audio/AudioRecordingInspector.ts';
import { Fmp4Inspector } from '../src/media/Fmp4Inspector.ts';
import { syntheticOpusOgg } from '../src/audio/SyntheticOpusOgg.ts';
import { parseAacRtp } from '../src/audio/AacRtpPacket.ts';
import { resolveH264VideoPlan } from '../src/h264/VideoProcessing.ts';

const binary = process.env.HOMEKIT4K_H264_FFMPEG;
const exec = promisify(execFile);
const profile: H264LiveProfile = { codec: 'OPUS', sampleRate: 24, packetTime: 20, bitrateKbps: 48, variableBitrate: true,
  videoSsrc: 0xf1234567, audioSsrc: 0xa1234567, videoPt: 99, audioPt: 110, mtu: 1200 };
const configuration = { mediaContainerConfiguration: { type: 0, fragmentLength: 1000 },
  videoCodec: { type: 0, resolution: [320, 180, 10] }, audioCodec: { type: 0, samplerate: 5, audioChannels: 1, bitrate: 96 } } as CameraRecordingConfiguration;

test('H264 profiles copy video, negotiate audio bitrate and never force an intermediate G711 input', () => {
  const args = liveArgs('rtsp://127.0.0.1/native', profile, 3000, 3002);
  assert.equal(args[args.indexOf('-c:v') + 1], 'copy');
  assert.equal(args[args.indexOf('-ar') + 1], '24000');
  assert.equal(args[args.indexOf('-b:a') + 1], '48k');
  assert.ok(!args.includes('pcma')); assert.ok(!args.includes('scale'));
  const recording = h264RecordingArgs('rtsp://127.0.0.1/native', true, 96, 1_000_000);
  assert.ok(recording.includes('aac_low')); assert.ok(recording.includes('48000'));
  assert.ok(!recording.includes('anullsrc')); assert.ok(!h264RecordingArgs('local', false, 96, 1000).includes('-map:a'));
});

test('the verified EZVIZ recovery input selects only RTSP video and preserves the negotiated AAC track', () => {
  const input = 'rtsp://192.168.0.10/Streaming/Channels/101';
  const args = h264RecordingArgs(input, true, 32, 4_000_000, undefined, undefined, undefined, true);
  assert.equal(args[args.indexOf('-allowed_media_types') + 1], 'video');
  assert.equal(args[args.indexOf('-c:v') + 1], 'copy');
  assert.ok(args.includes('1:a:0'));
  assert.ok(args.includes('anullsrc=r=48000:cl=mono'));
  assert.ok(args.includes('-shortest'));
  const muted = h264RecordingArgs(input, false, 32, 4_000_000, undefined, undefined, undefined, true);
  assert.ok(muted.includes('-an'));
  assert.ok(!muted.some(arg => arg.startsWith('anullsrc')));
});

test('H264 liveArgs always copies video and clamps MTU packet size to 1188', () => {
  const iphoneProfile: H264LiveProfile = { ...profile, mtu: 1378 };
  const args = liveArgs('rtsp://127.0.0.1/native', iphoneProfile, 3000, 3002);
  assert.equal(args[args.indexOf('-c:v') + 1], 'copy');
  assert.ok(!args.some(arg => arg === 'scale' || arg.startsWith('scale=') || arg.includes('libx264') || arg.includes('h264_videotoolbox')),
    'H.264 live path must never scale or invoke a video encoder');
  const videoDest = args[args.indexOf('-f') + 2]!;
  assert.ok(videoDest.includes('pkt_size=1188'), 'Must clamp pkt_size to 1188 bytes for MTU safety');
});

test('Camera.UI FFmpeg downscales measured high-resolution H264 to 1080p while preserving AAC-LC recording audio',
  { skip: !binary, timeout: 60_000 }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'homekit4k-h264-1080p-'));
    let recording: H264RecordingSession | undefined;
    try {
      const runtime = await inspectH264AudioRuntime(binary);
      assert.ok(runtime.h264VideoEncoder, 'Camera.UI FFmpeg must expose a working H.264 encoder for high-resolution input');
      const input = join(directory, 'source-2304x1296.mp4');
      await exec(binary!, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=2304x1296:rate=15',
        '-f', 'lavfi', '-i', 'sine=frequency=997:sample_rate=48000', '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast',
        '-g', '15', '-bf', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '1', input]);
      const plan = resolveH264VideoPlan(2304, 1296, runtime.h264VideoEncoder);
      const config = { ...configuration, videoCodec: { ...configuration.videoCodec,
        resolution: [1920, 1080, 15], parameters: { bitRate: 1800 } } } as CameraRecordingConfiguration;
      recording = new H264RecordingSession({} as CameraDeviceSource, true, config, binary, input, () => undefined, plan);
      const abort = new AbortController();
      await recording.startStream({ fragDuration: 500_000 });
      const init = await recording.initSegment;
      const first = await recording.streamBoxes(abort.signal).next();
      assert.ok(first.value);
      const video = Fmp4Inspector.inspectInit(init);
      assert.equal(video.codec, 'h264'); assert.equal(video.width, 1920); assert.equal(video.height, 1080);
      const audio = AudioRecordingInspector.inspectInit(init);
      assert.equal(audio.config.profile, 'AAC_LC'); assert.equal(audio.config.sampleRate, 48000); assert.equal(audio.config.channels, 1);
    } finally {
      await recording?.stop();
      await rm(directory, { recursive: true, force: true });
    }
  });

test('H264 compound sender reports use common NTP/CNAME, Opus 48kHz and native video 90kHz', () => {
  const now = 1_700_000_000_123;
  const audio = h264SenderReport({ ssrc: 10, stats: { timestamp: 1000, at: now - 20, packets: 5, octets: 100 } }, 48000, 'same', now);
  const video = h264SenderReport({ ssrc: 11, stats: { timestamp: 1000, at: now - 20, packets: 6, octets: 200 } }, 90000, 'same', now);
  assert.equal(audio[1], 200); assert.equal(audio.readUInt32BE(16), 1960); assert.equal(video.readUInt32BE(16), 2800);
  assert.deepEqual(audio.subarray(8, 16), video.subarray(8, 16));
  assert.equal(audio[29], 202); assert.ok(audio.includes(Buffer.from('same'))); assert.equal(audio.readUInt32BE(20), 5);
});

test('real FFmpeg normalizes seven input codecs to Opus RTP and AAC-LC fMP4 without video reencoding', { skip: !binary, timeout: 180_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'homekit4k-h264-'));
  try {
    const runtime = await inspectH264AudioRuntime(binary);
    for (const [encoder, rate] of [['aac', 16000], ['pcm_alaw', 8000], ['pcm_mulaw', 8000], ['pcm_s16le', 44100],
      ['libmp3lame', 44100], ['libopus', 48000], ['g726', 8000]] as const) {
      await t.test(encoder, { timeout: 24000 }, async () => {
        const input = join(directory, `${encoder}.${encoder === 'g726' ? 'mkv' : 'nut'}`);
        await exec(binary!, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10',
          '-f', 'lavfi', '-i', `sine=frequency=997:sample_rate=${rate}`, '-t', '7', '-c:v', 'libx264', '-preset', 'ultrafast',
          '-g', '10', '-bf', '0', '-flags:v', '+global_header', '-c:a', encoder, '-ac', encoder === 'pcm_s16le' ? '2' : '1',
          ...(encoder === 'g726' ? ['-b:a', '32k'] : []), '-f', encoder === 'g726' ? 'matroska' : 'nut', input]);
        const observed = await probeH264Audio(input, runtime.binary);
        assert.equal(observed.sampleRate, rate); assert.equal(observed.channels, encoder === 'pcm_s16le' ? 2 : 1);
        let resolveReady!: () => void; let rejectReady!: (error: Error) => void;
        const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
        const timestamps: number[] = []; const opus: Buffer[] = []; let video = false;
        const session = new H264LiveRtpSession(runtime, input, profile,
          () => { video = true; if (timestamps.length >= 20) resolveReady(); }, packet => {
            assert.equal(packet[1]! & 127, 110); assert.equal(packet.readUInt32BE(8), profile.audioSsrc);
            opus.push(Buffer.from(packet.subarray(12))); timestamps.push(packet.readUInt32BE(4)); if (video && timestamps.length >= 20) resolveReady();
          }, rejectReady);
        const timer = setTimeout(() => rejectReady(new Error('No H264 Opus RTP output')), 8000);
        try { await session.start(); await ready; } finally { clearTimeout(timer); await session.close(); await session.close(); }
        assert.equal((timestamps[1]! - timestamps[0]!) >>> 0, 960);
        assert.equal((timestamps[2]! - timestamps[1]!) >>> 0, 960);
        const ogg = join(directory, `${encoder}-live.ogg`); await writeFile(ogg, syntheticOpusOgg(opus));
        const livePcm = (await exec(binary!, ['-hide_banner', '-loglevel', 'error', '-i', ogg, '-ar', '48000', '-f', 'f32le', '-c:a', 'pcm_f32le', '-'], { encoding: 'buffer', maxBuffer: 2 * 1024 * 1024 })).stdout;
        let liveCrosses = 0; let liveEnergy = 0;
        for (let i = 7200; i + 1 < livePcm.length / 4; i++) { const a = livePcm.readFloatLE(i * 4), b = livePcm.readFloatLE((i + 1) * 4); if (a <= 0 && b > 0) liveCrosses++; liveEnergy += a * a; }
        const liveSeconds = (livePcm.length / 4 - 7201) / 48000;
        assert.ok(liveEnergy > 0.001); assert.ok(Math.abs(liveCrosses / liveSeconds - 997) < 20, `Opus live pitch must be preserved: ${liveCrosses / liveSeconds}Hz`);
        assert.ok(Math.abs(livePcm.length / 4 / 48000 - opus.length * 0.02) < 0.025, 'Opus decoded duration must match RTP duration');
        const recording = new H264RecordingSession({} as CameraDeviceSource, true, configuration, binary, input);
        const abort = new AbortController();
        const failTimer = setTimeout(() => { abort.abort(); void recording.stop(); }, 8000);
        try {
          await recording.startStream({ fragDuration: 1_000_000 });
          const init = await recording.initSegment;
          const stream = recording.streamBoxes(abort.signal); const first = await stream.next(); assert.ok(first.value);
          const second = await stream.next(); assert.ok(second.value);
          const audio = AudioRecordingInspector.inspectInit(init), native = Fmp4Inspector.inspectInit(init);
          assert.equal(native.codec, 'h264'); assert.equal(native.width, 320); assert.equal(native.height, 180);
          assert.equal(audio.config.profile, 'AAC_LC'); assert.equal(audio.config.sampleRate, 48000); assert.equal(audio.config.channels, 1);
          const a = AudioRecordingInspector.inspectFragment(first.value, audio), b = AudioRecordingInspector.inspectFragment(second.value, audio);
          assert.equal(a.endDecodeTime, b.decodeTime); assert.ok(a.count > 0 && b.count > 0);
          const v = Fmp4Inspector.inspectFragment(first.value, native), w = Fmp4Inspector.inspectFragment(second.value, native);
          assert.ok(Math.abs((a.durationMs + b.durationMs) - (v.count + w.count) * 100) < 150);
          const output = join(directory, `${encoder}-normalized.mp4`); await writeFile(output, Buffer.concat([init, first.value, second.value]));
          const decoded = await exec(binary!, ['-hide_banner', '-loglevel', 'error', '-i', output, '-map', '0:a:0', '-f', 'f32le', '-c:a', 'pcm_f32le', '-'], { encoding: 'buffer', maxBuffer: 2 * 1024 * 1024 });
          const samples = decoded.stdout; let crosses = 0; let energy = 0; const start = 4800;
          for (let i = start; i + 1 < samples.length / 4; i++) { const current = samples.readFloatLE(i * 4), next = samples.readFloatLE((i + 1) * 4);
            if (current <= 0 && next > 0) crosses++; energy += current * current; }
          const seconds = (samples.length / 4 - start - 1) / 48000;
          assert.ok(energy > 0.01, 'AAC must contain real signal'); assert.ok(Math.abs(crosses / seconds - 997) < 15, 'AAC pitch must be preserved');
          const reference = join(directory, `${encoder}-reference.mp4`);
          await exec(binary!, ['-hide_banner', '-loglevel', 'error', '-i', input, '-map', '0:v:0', '-c:v', 'copy', '-an', reference]);
          const digest = async (file: string) => (await exec(binary!, ['-hide_banner', '-loglevel', 'error', '-i', file, '-map', '0:v:0', '-c:v', 'copy',
            '-frames:v', String(v.count + w.count), '-f', 'hash', '-hash', 'sha256', '-'])).stdout.trim();
          assert.equal(await digest(reference), await digest(output), 'Compressed H264 packets must remain identical');
        } finally { clearTimeout(failTimer); abort.abort(); await recording.stop(); await recording.stop(); }
      });
    }
    if (runtime.aacEld) await t.test('AAC-ELD fallback encodes actual 24kHz/20ms access units', async () => {
      const input = join(directory, 'pcm_alaw.nut');
      let resolve!: () => void; let reject!: (error: Error) => void; const ready = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
      const times: number[] = [];
      const session = new H264LiveRtpSession(runtime, input, { ...profile, codec: 'AAC_ELD', variableBitrate: false }, () => undefined,
        packet => { assert.equal(parseAacRtp(packet.subarray(12)).length, 1); times.push(packet.readUInt32BE(4)); if (times.length >= 3) resolve(); }, reject);
      const timer = setTimeout(() => reject(new Error('No AAC-ELD output')), 8000);
      try { await session.start(); await ready; assert.equal((times[1]! - times[0]!) >>> 0, 480); }
      finally { clearTimeout(timer); await session.close(); }
    });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('HKSV retries a 640x360 Ring-style input at its negotiated 1280x720 resolution', {
  skip: !binary, timeout: 30_000,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'homekit4k-ring-hksv-'));
  const input = join(directory, 'camera.mp4');
  const config = { ...configuration, videoCodec: { ...configuration.videoCodec,
    resolution: [1280, 720, 10] } } as CameraRecordingConfiguration;
  const plan = resolveH264VideoPlan(1280, 720);
  const recovery = { normalize: false };
  const session = () => new H264RecordingSession({} as CameraDeviceSource, true, config, binary, input,
    () => undefined, plan, recovery);
  try {
    await exec(binary!, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=10',
      '-f', 'lavfi', '-i', 'sine=frequency=997:sample_rate=48000', '-t', '3',
      '-c:v', 'libx264', '-g', '10', '-c:a', 'aac', input]);
    const first = session();
    try {
      await first.startStream({ fragDuration: 500_000 });
      await assert.rejects(first.initSegment, /640x360 do not match selected 1280x720/);
    } finally { await first.stop(); }
    assert.equal(recovery.normalize, true);

    const retry = session();
    try {
      await retry.startStream({ fragDuration: 500_000 });
      const init = await retry.initSegment;
      const video = Fmp4Inspector.inspectInit(init);
      const audio = AudioRecordingInspector.inspectInit(init);
      assert.deepEqual([video.codec, video.width, video.height], ['h264', 1280, 720]);
      assert.equal(audio.config.profile, 'AAC_LC');
      assert.equal(audio.config.sampleRate, 48_000);
      assert.ok((await retry.streamBoxes().next()).value);
    } finally { await retry.stop(); }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('normalized Ring recording decodes full-frame across a midstream resolution change', {
  skip: !binary, timeout: 30_000,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'homekit4k-ring-dynamic-'));
  const input = join(directory, 'changing.h264');
  const config = { ...configuration, videoCodec: { ...configuration.videoCodec,
    resolution: [1920, 1080, 10] } } as CameraRecordingConfiguration;
  const plan = resolveH264VideoPlan(1920, 1080);
  const session = new H264RecordingSession({} as CameraDeviceSource, false, config, binary, input,
    () => undefined, plan, { normalize: true });
  try {
    const parts = [];
    for (const [color, size] of [['red', '1920x1080'], ['blue', '640x360']]) {
      const part = join(directory, color + '.h264');
      await exec(binary!, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=${color}:s=${size}:r=10`,
        '-t', '4', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '10', '-bf', '0', '-f', 'h264', part]);
      parts.push(await readFile(part));
    }
    await writeFile(input, Buffer.concat(parts));
    await session.startStream({ fragDuration: 500_000 });
    const init = await session.initSegment;
    const summary = Fmp4Inspector.inspectInit(init);
    assert.deepEqual([summary.width, summary.height], [1920, 1080]);
    const fragments: Buffer[] = [];
    for await (const fragment of session.streamBoxes()) {
      fragments.push(fragment);
      if (fragments.length === 3) break;
    }
    const output = join(directory, 'recording.mp4');
    await writeFile(output, Buffer.concat([init, ...fragments]));
    await session.stop();
    // Sample the lower-right corner, where the misplaced 640x360 picture leaves green.
    const { stdout: pixels } = await exec(binary!, ['-hide_banner', '-loglevel', 'error', '-xerror',
      '-i', output, '-vf', 'crop=2:2:iw-4:ih-4,format=rgb24', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
    const colors = new Set<string>();
    for (let i = 0; i < pixels.length; i += 12) {
      const [r, g, b] = pixels.subarray(i, i + 3);
      if (r! > 180 && g! < 30 && b! < 30) colors.add('red');
      else if (b! > 180 && r! < 30 && g! < 30) colors.add('blue');
      else assert.fail(`Unexpected lower-right pixel ${r},${g},${b}`);
    }
    assert.deepEqual(colors, new Set(['red', 'blue']));
  } finally {
    await session.stop();
    await rm(directory, { recursive: true, force: true });
  }
});

test('Ring watchdog preserves startup and long GOP margins and leaves other cameras unchanged', () => {
  assert.equal(recordingStallLimitMs(true, true, 4000, 707000), 12000);
  assert.equal(recordingStallLimitMs(true, true, 4000, 750000), 25000);
  assert.equal(recordingStallLimitMs(false, true, 4000, 707000), 30000);
  assert.equal(recordingStallLimitMs(true, false, 4000, 707000), 30000);
  assert.equal(recordingStallLimitMs(false, true, 4000), 30000);
  assert.equal(recordingStallLimitMs(true, false, 4000), 30000);
  assert.equal(recordingStallLimitMs(true, true, 4000), 25000);
  assert.equal(recordingStallLimitMs(true, true, 1000), 25000);
  assert.equal(recordingStallLimitMs(true, true, 10000), 30000);
});

test('an established Ring recording wakes the collector after stdout stalls', {
  skip: process.platform === 'win32', timeout: 10000,
}, async context => {
  const dir = await mkdtemp(join(tmpdir(), 'h264-ring-stall-'));
  const stub = join(dir, 'ffmpeg');
  const media = Buffer.concat([makeFmp4Init(), makeFmp4Fragment([Buffer.from([0, 0, 0, 2, 0x65, 0x88])])]);
  await writeFile(stub, `#!/usr/bin/env node
if (process.argv.includes('-encoders')) console.log('libopus aac');
else {
  process.stdout.write(Buffer.from('${media.toString('base64')}', 'base64'));
  setInterval(() => {}, 1000);
}
`, { mode: 0o700 });
  const stages: string[] = [];
  const session = new H264RecordingSession({} as CameraDeviceSource, false, configuration, stub, 'test',
    stage => stages.push(stage), undefined, undefined, true);
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] });
  try {
    await session.startStream({ fragDuration: 4_000_000 });
    await session.initSegment;
    const stream = session.streamBoxes();
    assert.ok((await stream.next()).value);
    context.mock.timers.tick(25_000);
    assert.ok(!stages.includes('h264-producer-stall'));
    const pending = stream.next();
    context.mock.timers.tick(1000);
    await assert.rejects(pending, /produced no media/);
    assert.equal(stages.filter(s => s === 'h264-producer-stall').length, 1);
  } finally { context.mock.timers.reset(); await session.stop(); await rm(dir, { recursive: true, force: true }); }
});

test('an early H264 source exit retries the alternate GOP route exactly once', {
  skip: process.platform === 'win32', timeout: 10000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'h264-early-close-'));
  const stub = join(dir, 'ffmpeg');
  const state = { normalize: false, retryWithoutGop: true };
  const routes: boolean[] = [];
  const source = { generateRTSPUrl: () => 'rtsp://localhost/test' } as unknown as CameraDeviceSource;
  const session = new H264RecordingSession(source, false, configuration, stub, undefined,
    (stage, details) => { if (stage === 'h264-retry-route') routes.push(Boolean(details.gop)); }, undefined, state);
  try {
    await writeFile(stub, `#!/usr/bin/env node
if (process.argv.includes('-encoders')) console.log('libopus aac');
else process.exit(1);
`, { mode: 0o700 });
    await session.startStream({ fragDuration: 4_000_000 });
    await assert.rejects(session.initSegment, /FFmpeg exited/);
    assert.deepEqual(routes, [true]);
    assert.equal(state.retryWithoutGop, false);
  } finally { await session.stop(); await rm(dir, { recursive: true, force: true }); }
});
