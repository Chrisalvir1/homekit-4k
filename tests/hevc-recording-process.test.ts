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
import { splitInitSegment, splitMediaSegment } from '@homebridge/hap-nodejs/dist/lib/camera/CMAFTracks.js';
import { buildMultivariantPlaylist } from '@homebridge/hap-nodejs/dist/lib/camera/CMAFIngest.js';
import { IdentifierCache } from '@homebridge/hap-nodejs/dist/lib/model/IdentifierCache.js';
import * as hap from '@homebridge/hap-nodejs';
import { HevcOpusCmafDelegate } from '../src/recording/HevcOpusCmafDelegate.ts';
import { makeSecureVideoController } from '../src/accessories/HapCameraAccessory.ts';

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
    // The HAP controller builds the manifest from muxed media, not delegate metadata.
    const tracks = splitInitSegment(init.value.data);
    assert.ok(init.value.data.includes(Buffer.from('Opus'))); assert.ok(init.value.data.includes(Buffer.from('dOps')));
    const fragment = await clip.next();
    if (fragment.done || fragment.value.type !== 'media') throw new Error('Expected media');
    assert.ok(fragment.value.duration! > 0);
    const parts = splitMediaSegment(fragment.value.data, tracks);
    assert.deepEqual(parts.map(part => part.track.kind).sort(), ['audio', 'video']);
    assert.ok(parts.every(part => part.samples > 0 && part.duration > 0));
    const manifest = buildMultivariantPlaylist(tracks, [parts]);
    assert.match(manifest, /CODECS="hvc1\.[^"]+,Opus"/u);
    assert.match(manifest, /:BANDWIDTH=[1-9]\d+,AVERAGE-BANDWIDTH=[1-9]\d+/u);
    abort.abort(); await clip.return(undefined);
  } finally { await delegate.close(); }
  assert.deepEqual(errors, []);
});

test('managed HEVC requests a GOP only on silent retry and preserves probing packets', {
  skip: process.platform === 'win32', timeout: 5000,
}, async () => {
  const temp = await temporary();
  const binary = join(temp.root, 'fake-ffmpeg');
  const routes: unknown[] = [];
  const source = { generateRTSPUrl(options: unknown) {
    routes.push(options);
    return 'rtsp://localhost/test';
  } } as unknown as CameraDeviceSource;
  const session = new AudioOnlyFmp4Session(source, 'hevc', true, binary);
  try {
    await writeFile(binary, `#!/usr/bin/env node
if (process.argv[process.argv.indexOf('-timeout') + 1] !== '15000000') process.exit(3);
if (!process.argv.includes('lavfi')) process.exit(1);
if (!process.argv.includes('-shortest')) process.exit(4);
if (process.argv.includes('+nobuffer+discardcorrupt')) process.exit(2);
process.stdout.write(Buffer.from('000000086d6f6f76', 'hex'));
setInterval(() => {}, 1000);
`, { mode: 0o700 });
    await session.startStream({ fragDuration: 2_000_000 });
    await session.initSegment;
    assert.deepEqual(routes, [
      { video: true, audio: true, backchannel: false, gop: false },
      { video: true, audio: false, backchannel: false, gop: true },
    ]);
  } finally { await session.stop(); await temp.close(); }
});

test('HAP SecureVideoController.deserialize restores HEVC CMAF recording with real FFmpeg without toggling Home settings or spawning duplicate processes', {
  skip: !process.env.HK4K_FFMPEG || !process.env.HK4K_RECORDING_FIXTURE, timeout: 30_000,
}, async () => {
  const source = {} as CameraDeviceSource;
  const errors: string[] = [];
  let spawnedSessions = 0;
  const delegate = new HevcOpusCmafDelegate(
    source,
    (stage, error) => errors.push(`${stage}:${error.message}`),
    audio => {
      spawnedSessions++;
      return new AudioOnlyFmp4Session(source, 'hevc', audio, process.env.HK4K_FFMPEG, process.env.HK4K_RECORDING_FIXTURE, 'opus');
    },
  );
  const sensorUuid = hap.uuid.generate('v085-ffmpeg-restore-sensor');
  const buildGraph = (cmaf?: HevcOpusCmafDelegate) => {
    const controller = makeSecureVideoController(hap, {
      sensorUuid,
      width: 1280,
      height: 720,
      twoWayAudio: false,
      tiers: [{ identifier: 1, quality: 2, targetAverageBitrate: 1500, peakBitrate: 2000, width: 1280, height: 720, frameRate: 20 }],
      webrtc: {
        async handleSolicitOffer() { return { sdpOffer: '' }; },
        async handleProvideAnswer() {},
        async handleReoffer() { return { sdpAnswer: '' }; },
        async handleUpdateSession() {},
        async handleEndSession() {},
      },
      rtp: {
        async prepareStream() { throw new Error('unused'); },
        async startStream() {},
        async stopStream() {},
      },
      recordingDelegate: {
        updateRecordingActive() {},
        updateRecordingConfiguration() {},
        async *handleRecordingStreamRequest() {},
        closeRecordingStream() {},
      },
      recordingResolutions: [[1280, 720, 20]],
      snapshot: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      ...(cmaf ? { ingest: { delegate: cmaf, encrypt: false } } : {}),
    });
    const accessory = new hap.Accessory('HEVC Restore Camera', hap.uuid.generate('v085-ffmpeg-restore-acc'));
    accessory.configureController(controller);
    return { controller, accessory };
  };

  // Initial pairing configures Active=true, RecordingAudioActive=true and serializes state.
  const idCache = new IdentifierCache('AA:BB:CC:DD:EE:05');
  const noopCmaf = new HevcOpusCmafDelegate(source, () => undefined, () => ({
    initSegment: new Promise<Buffer>(() => {}),
    async startStream() {},
    async *streamBoxes() {},
    async stop() {},
  }));
  const first = buildGraph(noopCmaf);
  (first.accessory as unknown as { _assignIDs: (cache: unknown) => void })._assignIDs(idCache);
  await first.controller.recordingManagementService!.getCharacteristic(hap.Characteristic.Active).handleSetRequest(true);
  await first.controller.recordingManagementService!.getCharacteristic(hap.Characteristic.RecordingAudioActive).handleSetRequest(true);
  const persisted = first.controller.serialize()!;
  const beforeIids = first.accessory.services.map(s => `${s.UUID}:${s.iid}:${s.characteristics.map(c => c.iid).join(',')}`);
  await noopCmaf.close();
  first.accessory.removeController(first.controller);

  // Restarted runtime restores persisted state WITHOUT any Home app toggle.
  const restarted = buildGraph(delegate);
  (restarted.accessory as unknown as { _assignIDs: (cache: unknown) => void })._assignIDs(idCache);
  const abort = new AbortController();
  try {
    restarted.controller.deserialize(persisted);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(spawnedSessions, 1, 'deserialize must spawn exactly one FFmpeg producer (no video-only then audio+video double spawn)');
    const afterIids = restarted.accessory.services.map(s => `${s.UUID}:${s.iid}:${s.characteristics.map(c => c.iid).join(',')}`);
    assert.deepEqual(afterIids, beforeIids, 'HAP service and characteristic IIDs must remain completely unchanged');

    const clip = delegate.streamClip({ cmafSessionId: 1n, command: { sessionId: 1n, command: 1 }, signal: abort.signal });
    const init = await clip.next();
    assert.equal(init.value?.type, 'init');
    const media = await clip.next();
    assert.equal(media.value?.type, 'media');
    assert.ok((media.value?.duration ?? 0) > 0);
    assert.equal(spawnedSessions, 1, 'streamClip must reuse the restored producer without spawning another FFmpeg process');
    abort.abort();
    await clip.return(undefined);
  } finally {
    await delegate.close();
    restarted.accessory.removeController(restarted.controller);
  }
  assert.deepEqual(errors, []);
});

test('renewed ONVIF input falls back to managed video without exposing its path or credentials', {
  skip: process.platform === 'win32', timeout: 5000,
}, async () => {
  const temp = await temporary();
  const binary = join(temp.root, 'fake-ffmpeg');
  const stages: string[] = [];
  let calls = 0;
  const source = { generateRTSPUrl: () => 'rtsp://localhost/managed' } as unknown as CameraDeviceSource;
  const session = new AudioOnlyFmp4Session(source, 'hevc', false, binary, async () => {
    calls++;
    return 'rtsp://user:secret@192.168.1.20/private-ticket';
  }, 'opus', (stage, details) => stages.push(stage + JSON.stringify(details)));
  try {
    await writeFile(binary, `#!/usr/bin/env node
const input = process.argv[process.argv.indexOf('-i') + 1];
if (input.includes('private-ticket')) { console.error(input); process.exit(1); }
if (input !== 'rtsp://localhost/managed') process.exit(2);
process.stdout.write(Buffer.from('000000086d6f6f76', 'hex'));
setInterval(() => {}, 1000);
`, { mode: 0o700 });
    await session.startStream({ fragDuration: 2_000_000 });
    await session.initSegment;
    assert.equal(calls, 1);
    assert.ok(stages.some(stage => stage.startsWith('direct-rtsp-fallback')));
    assert.doesNotMatch(stages.join(' '), /secret|private-ticket/);
  } finally { await session.stop(); await temp.close(); }
});

test('HEVC Go2RTC fallback and preferGop retry request gop=true and keep initial keyframe packets', {
  skip: process.platform === 'win32', timeout: 5000,
}, async () => {
  const temp = await temporary();
  const binary = join(temp.root, 'fake-ffmpeg');
  const routes: unknown[] = [];
  const source = { generateRTSPUrl(options: unknown) {
    routes.push(options);
    return 'rtsp://localhost/managed';
  } } as unknown as CameraDeviceSource;
  await writeFile(binary, `#!/usr/bin/env node
const input = process.argv[process.argv.indexOf('-i') + 1];
if (input.includes('direct')) process.exit(1);
if (process.argv.includes('+nobuffer+discardcorrupt')) process.exit(2);
process.stdout.write(Buffer.from('000000086d6f6f76', 'hex'));
setInterval(() => {}, 1000);
`, { mode: 0o700 });

  const fallback = new AudioOnlyFmp4Session(source, 'hevc', true, binary, 'rtsp://192.168.1.20/direct', 'opus');
  const retryGop = new AudioOnlyFmp4Session(source, 'hevc', true, binary, undefined, 'opus', undefined, 'auto', undefined, undefined, true);
  try {
    await fallback.startStream({ fragDuration: 2_000_000 });
    await fallback.initSegment;
    assert.deepEqual(routes, [{ video: true, audio: true, backchannel: false, gop: true }]);

    routes.length = 0;
    await retryGop.startStream({ fragDuration: 2_000_000 });
    await retryGop.initSegment;
    assert.deepEqual(routes, [{ video: true, audio: true, backchannel: false, gop: true }]);
  } finally {
    await fallback.stop();
    await retryGop.stop();
    await temp.close();
  }
});
