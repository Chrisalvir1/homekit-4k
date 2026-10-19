import assert from 'node:assert/strict';
import test from 'node:test';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import type { CameraRecordingConfiguration } from '@homebridge/hap-nodejs';
import { CameraUiHdsRecordingDelegate } from '../src/recording/CameraUiHdsRecordingDelegate.ts';

const configuration = { prebufferLength: 4_000, eventTriggerTypes: [1], mediaContainerConfiguration: { type: 0, fragmentLength: 4_000 },
  videoCodec: { type: 0, parameters: { profile: 1, level: 2, bitRate: 2000, iFrameInterval: 4000 }, resolution: [1920, 1080, 30] },
  audioCodec: { type: 0, audioChannels: 1, bitrateMode: 0, bitrate: 32, samplerate: 5 } } as unknown as CameraRecordingConfiguration;

function fakeSource() {
  let stopped = 0; let startedOptions: unknown;
  const source = { createFmp4Session: () => ({
    initSegment: Promise.resolve(Buffer.from('....avc1....mp4a....')),
    async startStream(options: unknown) { startedOptions = options; },
    async *streamBoxes(signal?: AbortSignal) {
      yield Buffer.from('moof+mdat-1');
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
    },
    async stop() { stopped++; },
  }) };
  return { source: source as unknown as CameraDeviceSource, stopped: () => stopped, options: () => startedOptions };
}

test('HDS recording delegate starts Camera.UI FMP4, sends init then buffered fragments and cleans up', async () => {
  const fake = fakeSource(); const errors: string[] = [];
  const recorder = new CameraUiHdsRecordingDelegate(fake.source, stage => errors.push(stage));
  recorder.updateRecordingConfiguration(configuration); recorder.updateRecordingActive(true);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(fake.options(), { boxMode: true, fragDuration: 4_000_000,
    supportedVideoCodecs: ['h264'], supportedAudioCodecs: ['aac'] });
  const abort = new AbortController();
  const stream = recorder.handleRecordingStreamRequest(9, abort.signal);
  const init = await stream.next(); assert.equal(init.value?.data.toString(), '....avc1....mp4a....');
  const fragment = await stream.next(); assert.equal(fragment.value?.data.toString(), 'moof+mdat-1');
  abort.abort(); await stream.next();
  await recorder.close(); await recorder.close();
  assert.equal(fake.stopped(), 1); assert.deepEqual(errors, []);
});

test('HDS recording fails closed for non-H264 or non-AAC-LC selections', async () => {
  const video = fakeSource(); const recorder = new CameraUiHdsRecordingDelegate(video.source);
  recorder.updateRecordingConfiguration({ ...configuration, videoCodec: { ...configuration.videoCodec, type: 1 } } as unknown as CameraRecordingConfiguration);
  recorder.updateRecordingActive(true);
  await assert.rejects(async () => recorder.handleRecordingStreamRequest(1).next(), /Unsupported HAP/);
  await recorder.close(); assert.equal(video.stopped(), 0);

  const audio = fakeSource(); const audioRecorder = new CameraUiHdsRecordingDelegate(audio.source);
  audioRecorder.updateRecordingConfiguration({ ...configuration, audioCodec: { ...configuration.audioCodec, type: 1 } } as unknown as CameraRecordingConfiguration);
  audioRecorder.updateRecordingActive(true);
  await assert.rejects(async () => audioRecorder.handleRecordingStreamRequest(2).next(), /AAC-LC/);
  await audioRecorder.close(); assert.equal(audio.stopped(), 0);
});
