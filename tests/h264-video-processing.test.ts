import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveH264VideoPlan } from '../src/h264/VideoProcessing.ts';
import { h264RecordingArgs } from '../src/h264/H264RecordingSession.ts';
import { liveArgs, type H264LiveProfile } from '../src/h264/LiveRtpSession.ts';

test('H264 source at or below 1080p remains passthrough at its measured dimensions', () => {
  assert.deepEqual(resolveH264VideoPlan(1920, 1080), {
    mode: 'passthrough', sourceWidth: 1920, sourceHeight: 1080, outputWidth: 1920, outputHeight: 1080,
  });
  assert.deepEqual(resolveH264VideoPlan(1280, 720), {
    mode: 'passthrough', sourceWidth: 1280, sourceHeight: 720, outputWidth: 1280, outputHeight: 720,
  });
});

test('H264 source above 1080p is capped at 1080p and requires a verified encoder', () => {
  assert.throws(() => resolveH264VideoPlan(2304, 1296), /no verified H\.264 video encoder/i);
  assert.deepEqual(resolveH264VideoPlan(2304, 1296, 'h264_videotoolbox'), {
    mode: 'transcode-1080p', sourceWidth: 2304, sourceHeight: 1296, outputWidth: 1920, outputHeight: 1080,
    encoder: 'h264_videotoolbox',
  });
});

test('H264 live and HKSV args scale video only for high-resolution sources, keeping negotiated audio conversion', () => {
  const plan = resolveH264VideoPlan(2304, 1296, 'h264_videotoolbox');
  const profile: H264LiveProfile = { codec: 'OPUS', sampleRate: 24, packetTime: 20, bitrateKbps: 48, variableBitrate: true,
    videoSsrc: 1, audioSsrc: 2, videoPt: 99, audioPt: 110, mtu: 1200, videoPlan: plan, videoBitrateKbps: 1800, videoFps: 30 };
  const live = liveArgs('rtsp://127.0.0.1/source', profile, 20000, 20002);
  assert.equal(live[live.indexOf('-c:v') + 1], 'h264_videotoolbox');
  assert.ok(live.includes('scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black,format=yuv420p'));
  assert.equal(live[live.indexOf('-c:a') + 1], 'libopus');
  const recording = h264RecordingArgs('rtsp://127.0.0.1/source', true, 96, 1_000_000, plan, 1800, 30);
  assert.equal(recording[recording.indexOf('-c:v') + 1], 'h264_videotoolbox');
  assert.equal(recording[recording.indexOf('-c:a') + 1], 'aac');

  const native = liveArgs('rtsp://127.0.0.1/source', { ...profile, videoPlan: resolveH264VideoPlan(1920, 1080) }, 20000, 20002);
  assert.equal(native[native.indexOf('-c:v') + 1], 'copy');
  const nativeRecording = h264RecordingArgs('rtsp://127.0.0.1/source', true, 96, 1_000_000, resolveH264VideoPlan(1920, 1080));
  assert.equal(nativeRecording[nativeRecording.indexOf('-c:v') + 1], 'copy');
});
