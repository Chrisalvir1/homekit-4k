import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import { AudioOnlyFmp4Session, resolveCameraUiRtspAudioCodec } from '../src/recording/AudioOnlyFmp4Session.ts';
import { SourceBitstreamExtractor } from '../src/media/SourceBitstreamExtractor.ts';
import { Fmp4Inspector } from '../src/media/Fmp4Inspector.ts';
import { AudioRecordingInspector } from '../src/audio/AudioRecordingInspector.ts';
import { temporary } from './helpers.ts';
import { HevcOpusCmafDelegate } from '../src/recording/HevcOpusCmafDelegate.ts';
import { CameraUiHdsRecordingDelegate } from '../src/recording/CameraUiHdsRecordingDelegate.ts';
import type { CameraRecordingConfiguration } from '@homebridge/hap-nodejs';

test('Camera.UI probe codecs map only to RTSP audio routes the SDK supports', () => {
  assert.equal(resolveCameraUiRtspAudioCodec('AAC'), 'auto');
  assert.equal(resolveCameraUiRtspAudioCodec('MPEG-4 generic'), 'auto');
  assert.equal(resolveCameraUiRtspAudioCodec('Opus'), 'opus');
  assert.equal(resolveCameraUiRtspAudioCodec('PCMA'), 'pcma');
  assert.equal(resolveCameraUiRtspAudioCodec('PCMU'), undefined);
  assert.equal(resolveCameraUiRtspAudioCodec('unknown'), undefined);
});

for (const audioCodec of ['aac', 'opus'] as const) test(`real HEVC copy + ${audioCodec} audio-only recording retains VCL and decodes audio`, {
  skip: !process.env.HK4K_FFMPEG || !process.env.HK4K_RECORDING_FIXTURE, timeout: 30_000,
}, async () => {
  const binary = process.env.HK4K_FFMPEG!; const input = process.env.HK4K_RECORDING_FIXTURE!;
  const original = SourceBitstreamExtractor.extract('native-hevc-test', await readFile(input));
  const session = new AudioOnlyFmp4Session({} as CameraDeviceSource, 'hevc', true, binary, input, audioCodec);
  const temp = await temporary();
  try {
    await session.startStream({ fragDuration: 2_000_000 });
    const init = await session.initSegment; const track = Fmp4Inspector.inspectInit(init);
    assert.equal(track.codec, 'hevc'); assert.equal(track.width, original.width); assert.equal(track.height, original.height);
    if (audioCodec === 'aac') assert.equal(AudioRecordingInspector.inspectInit(init).config.profile, 'AAC_LC');
    else { assert.ok(init.includes(Buffer.from('Opus'))); assert.ok(init.includes(Buffer.from('dOps'))); }
    const fragments: Buffer[] = []; const digests: string[] = [];
    for await (const fragment of session.streamBoxes()) {
      const samples = Fmp4Inspector.inspectFragment(fragment, track);
      fragments.push(fragment); digests.push(...samples.accessUnitDigests);
      if (fragments.length >= 2) break;
    }
    assert.ok(digests.length >= 30);
    const source = original.accessUnits.map(unit => unit.digest);
    const offset = source.indexOf(digests[0]!); assert.ok(offset >= 0);
    assert.deepEqual(digests, source.slice(offset, offset + digests.length), 'Every emitted video AU retains the original compressed VCL');
    const output = join(temp.root, `${audioCodec}.mp4`); await writeFile(output, Buffer.concat([init, ...fragments]));
    await promisify(execFile)(binary, ['-hide_banner', '-loglevel', 'error', '-i', output, '-map', '0:a:0', '-f', 'null', '-'], { timeout: 10_000 });
  } finally { await session.stop(); await temp.close(); }
});

test('HKSV3 CMAF delegate produces a native HEVC/Opus init and timed media through its upload contract', {
  skip: !process.env.HK4K_FFMPEG || !process.env.HK4K_RECORDING_FIXTURE, timeout: 30_000,
}, async () => {
  const source = {} as CameraDeviceSource; const errors: string[] = [];
  const delegate = new HevcOpusCmafDelegate(source, (stage, error) => errors.push(`${stage}:${error.message}`),
    audio => new AudioOnlyFmp4Session(source, 'hevc', audio, process.env.HK4K_FFMPEG, process.env.HK4K_RECORDING_FIXTURE, 'opus'));
  const abort = new AbortController();
  try {
    delegate.updateRecordingActive(true, true);
    const clip = delegate.streamClip({ cmafSessionId: 1n, command: { sessionId: 1n, command: 1 }, signal: abort.signal });
    const init = await clip.next(); assert.equal(init.value?.type, 'init');
    if (init.value?.type !== 'init') throw new Error('Expected init');
    assert.match(init.value.media?.codecs ?? '', /^hvc1\..+,opus$/u);
    assert.ok(init.value.media!.bitrate > 1); assert.ok(init.value.data.includes(Buffer.from('Opus')));
    assert.ok(init.value.data.includes(Buffer.from('dOps')));
    const fragment = await clip.next(); assert.equal(fragment.value?.type, 'media'); assert.ok(fragment.value!.duration! > 0);
    abort.abort(); await clip.return(undefined);
  } finally { await delegate.close(); }
  assert.deepEqual(errors, []);
});

test('a real FFmpeg input-open failure is retried as input failure rather than replaced with silent audio', {
  skip: !process.env.HK4K_FFMPEG, timeout: 10_000,
}, async () => {
  const stages: string[] = [];
  const temp = await temporary();
  const session = new AudioOnlyFmp4Session({} as CameraDeviceSource, 'hevc', true, process.env.HK4K_FFMPEG,
    join(temp.root, 'camera-not-ready.mp4'), 'aac', stage => stages.push(stage));
  try {
    await session.startStream({ fragDuration: 2_000_000 });
    await assert.rejects(session.initSegment, /Recording FFmpeg ended/);
    assert.equal(stages.filter(stage => stage === 'ffmpeg-started').length, 1);
    assert.equal(stages.includes('audio-input-fallback'), false);
  } finally { await session.stop(); await temp.close(); }
});


test('HEVC recording automatically recovers from a real FFmpeg open failure and delivers video fragments', {
  skip: !process.env.HK4K_FFMPEG || !process.env.HK4K_RECORDING_FIXTURE, timeout: 15_000,
}, async () => {
  const temp = await temporary(); let recovered = false; let attempts = 0;
  let ready!: () => void;
  const started = new Promise<void>(resolve => { ready = resolve; });
  const recorder = new CameraUiHdsRecordingDelegate({} as CameraDeviceSource, () => undefined, 8000, 8, {
    videoCodec: 'hevc',
    resolveInputOverride: async () => recovered ? process.env.HK4K_RECORDING_FIXTURE : join(temp.root, 'camera-offline.mp4'),
    onFailure: () => { recovered = true; },
    sessionFactory: (audio, input) => {
      attempts++;
      return new AudioOnlyFmp4Session({} as CameraDeviceSource, 'hevc', audio, process.env.HK4K_FFMPEG, input);
    },
  }, stage => { if (stage === 'hds-source-ready') ready(); });
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    recorder.updateRecordingConfiguration({ prebufferLength: 4000,
      mediaContainerConfiguration: { type: 0, fragmentLength: 2000 },
      videoCodec: { type: 0 }, audioCodec: { type: 0 },
    } as CameraRecordingConfiguration);
    recorder.updateRecordingActive(true);
    await Promise.race([started, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('recording did not recover')), 10_000);
    })]);
    assert.equal(attempts, 2);
    const stream = recorder.handleRecordingStreamRequest(1, abort.signal);
    const initial = await stream.next(); assert.ok(initial.value?.data.includes(Buffer.from('hvc1')));
    const fragment = await stream.next(); assert.ok(fragment.value?.data.length);
    abort.abort(); await stream.return(undefined);
  } finally { if (timer) clearTimeout(timer); abort.abort(); await recorder.close(); await temp.close(); }
});
