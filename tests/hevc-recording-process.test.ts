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

test('pilot recording invokes FFmpeg with native hvc1 copy and mono Opus', { skip: process.platform === 'win32' }, async () => {
  const temp = await temporary();
  const binary = join(temp.root, 'probe');
  await writeFile(binary, '#!/bin/sh\nprintf "%s\\n" "$@" > "$0.args"\n', { mode: 0o755 });
  const session = new AudioOnlyFmp4Session({} as CameraDeviceSource, 'hevc', true, binary, 'fixture.mp4', 'opus');
  try {
    await session.startStream({});
    await assert.rejects(session.initSegment);
    const args = (await readFile(binary + '.args', 'utf8')).trimEnd().split('\n');
    assert.deepEqual(args.slice(args.indexOf('-c:v'), args.indexOf('-c:v') + 4), ['-c:v', 'copy', '-tag:v', 'hvc1']);
    assert.equal(args[args.indexOf('-c:a') + 1], 'libopus');
    assert.equal(args[args.indexOf('-ac') + 1], '1');
  } finally { await session.stop(); await temp.close(); }
});

test('audio enabled with an empty Opus track emits a coherent video-only CMAF clip', {
  skip: !process.env.HK4K_FFMPEG || !process.env.HK4K_RECORDING_FIXTURE, timeout: 30_000,
}, async () => {
  const { isoBoxes, isoChild, isoChildren } = await import('../src/audio/IsoBmff.ts');
  const source = {} as CameraDeviceSource;
  const session = new AudioOnlyFmp4Session(source, 'hevc', true, process.env.HK4K_FFMPEG, process.env.HK4K_RECORDING_FIXTURE, 'opus');
  const delegate = new HevcOpusCmafDelegate(source, () => {}, () => ({
    initSegment: session.initSegment, startStream: options => session.startStream(options), stop: () => session.stop(),
    async *streamBoxes(signal) {
      for await (const fragment of session.streamBoxes(signal)) {
        const moof = isoBoxes(fragment).find(box => box.type === 'moof')!;
        const audio = isoChildren(fragment, moof, 'traf').find(box =>
          fragment.readUInt32BE(isoChild(fragment, box, 'tfhd').body + 4) === 2)!;
        for (const run of isoChildren(fragment, audio, 'trun')) fragment.writeUInt32BE(0, run.body + 4);
        yield fragment;
      }
    },
  }));
  try {
    delegate.updateRecordingActive(true, true);
    const clip = delegate.streamClip({ cmafSessionId: 1n, command: { sessionId: 1n, command: 1 }, signal: new AbortController().signal });
    const init = (await clip.next()).value!;
    assert.equal(init.type, 'init');
    assert.doesNotMatch(init.media!.codecs, /opus/i);
    const moov = isoBoxes(init.data).find(box => box.type === 'moov')!;
    assert.equal(isoChildren(init.data, moov, 'trak').length, 1);
    assert.equal(isoChildren(init.data, isoChild(init.data, moov, 'mvex'), 'trex').length, 1);
    const fragment = (await clip.next()).value!.data;
    const moof = isoBoxes(fragment).find(box => box.type === 'moof')!;
    assert.equal(isoChildren(fragment, moof, 'traf').length, 1);
    assert.ok(Fmp4Inspector.inspectFragment(fragment, Fmp4Inspector.inspectInit(init.data)).accessUnitDigests.length);
    await clip.return(undefined);
  } finally { await delegate.close(); }
});
