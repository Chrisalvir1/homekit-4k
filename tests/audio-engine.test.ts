import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeALaw, decodeMuLaw } from '../src/audio/G711.ts';
import { inspectOpusPacket } from '../src/audio/OpusPacket.ts';
import { AudioClockVerifier } from '../src/audio/AudioClockVerifier.ts';
import { AudioCapabilityResolver } from '../src/audio/AudioCapabilityResolver.ts';
import { AudioPolicy } from '../src/media/AudioPolicy.ts';
import { AudioSourceInspector } from '../src/audio/AudioSourceInspector.ts';
import { AudioRtpInspector } from '../src/audio/AudioRtpInspector.ts';
import { inspectAudioSpecificConfig } from '../src/audio/AacConfiguration.ts';
import { parseAudioRtp } from '../src/audio/RtpAudioPacket.ts';
import { AudioSignalVerifier } from '../src/audio/AudioSignalVerifier.ts';
import type { AudioPacketObservation, AudioSourceInspection } from '../src/audio/AudioTypes.ts';
const source: AudioSourceInspection = { sourceId: 'synthetic', codec: 'PCMA', sampleRate: 8000, channels: 1, provenance: 'OBSERVED', warnings: [] };
function packets(duration = 20, clock = 48000, count = 10): AudioPacketObservation[] {
  return Array.from({ length: count }, (_, i) => ({ sequenceNumber: (65532 + i) & 65535,
    timestamp: (0xffffff00 + i * duration * clock / 1000) >>> 0, payloadType: 111, ssrc: 1, packetDurationMs: duration, receivedAtMs: i * duration }));
}
test('G.711 decodes signed extrema and zero codewords without treating bytes as linear PCM', () => {
  assert.equal(decodeALaw(0xd5), 8); assert.equal(decodeALaw(0x55), -8); assert.equal(decodeALaw(0xaa), 32256);
  assert.equal(decodeMuLaw(0xff), 0); assert.equal(decodeMuLaw(0x7f), 0); assert.equal(decodeMuLaw(0), -32124);
});
test('Opus TOC derives packet duration for SILK/hybrid/CELT and multi-frame packets', () => {
  for (const [toc, duration] of [[0, 10], [8, 20], [16, 40], [24, 60], [96, 10], [104, 20], [128, 2.5], [152, 20]]) {
    assert.equal(inspectOpusPacket(Uint8Array.from([toc!, 1])).durationMs, duration);
  }
  assert.equal(inspectOpusPacket(Uint8Array.from([153, 1, 2])).durationMs, 40);
  assert.equal(inspectOpusPacket(Uint8Array.from([155, 3, 1, 2, 3])).durationMs, 60);
  assert.throws(() => inspectOpusPacket(new Uint8Array()));
  assert.throws(() => inspectOpusPacket(Uint8Array.from([27, 3]))); // 180ms invalid
  assert.throws(() => inspectOpusPacket(Uint8Array.from([153, 1]))); // unequal CBR frames
});
test('RTP clock verifier derives 960/1920/2880 ticks, wraps counters, detects the 8k→48k scaling bug', () => {
  const verifier = new AudioClockVerifier();
  for (const duration of [20, 40, 60]) {
    const result = verifier.verify(packets(duration), 48000); assert.equal(result.status, 'VERIFIED');
    assert.equal(result.verificationScope, 'RTP_TIMESTAMP_CONTINUITY_ONLY');
    assert.equal(result.observedTimestampDelta, duration * 48 * 9); assert.equal(result.durationDriftMs, 0);
  }
  const wrong = verifier.verify(packets(20, 8000), 48000); assert.equal(wrong.status, 'CLOCK_RATE_MISMATCH'); assert.equal(wrong.timestampErrors, 9);
  assert.equal(wrong.timestampAnomalies.length, 9); assert.equal(wrong.timestampAnomalies[0]?.expectedDeltaTicks, 960);
  assert.equal(wrong.timestampAnomalies[0]?.observedDeltaTicks, 160); assert.equal(wrong.timestampAnomaliesTruncated, false);
  const gap = packets(); gap[4]!.sequenceNumber++; assert.notEqual(verifier.verify(gap, 48000).status, 'VERIFIED');
  assert.equal(verifier.verify([], 48000).status, 'UNKNOWN_NOT_VERIFIED');
  assert.throws(() => verifier.verify(packets(), 0));
  const malformed = packets(); malformed[0]!.packetDurationMs = NaN; assert.throws(() => verifier.verify(malformed, 48000));
});
test('HKSV3 live and recording audio both require Opus and preserve the video decision boundary', () => {
  const capabilities = new AudioCapabilityResolver(), policy = new AudioPolicy();
  const live = policy.live(source, capabilities.laboratoryTarget('WEBRTC_AUDIO')!);
  assert.equal(live.allowed, true); assert.equal(live.resample, true); assert.equal(live.encode, true);
  assert.equal(live.output.rtpClockRate, 48000); assert.equal(live.video, 'KEEP_EXISTING_VIDEO_POLICY');
  const recording = policy.recording(source, capabilities.laboratoryTarget('HKSV_RECORDING_AUDIO')!);
  assert.equal(recording.allowed, true); assert.equal(recording.output.codec, 'OPUS');
  assert.equal(recording.output.sampleRate, 48000); assert.equal(recording.output.rtpClockRate, undefined);
  assert.equal(policy.live(source, recording.output).allowed, false);
  assert.equal(policy.recording(source, live.output).allowed, false);
  assert.equal(policy.live({ ...source, codec: 'UNKNOWN' }, live.output).allowed, false);
  assert.equal(policy.live(source, { ...live.output, rtpClockRate: 8000 }).allowed, false);
  assert.equal(capabilities.laboratoryTarget('CLASSIC_CAMERA_AUDIO'), undefined);
  const opus = policy.live({ ...source, codec: 'OPUS', sampleRate: undefined, rtpClockRate: 48000 }, live.output);
  assert.equal(opus.plannedProcessing, 'COPY_CANDIDATE'); assert.equal(opus.encode, false); // never verified by metadata
});
test('probe inspector does not equate the Opus RTP clock with the capture sample rate or retain SDP', () => {
  const result = new AudioSourceInspector().inspect('source', { audio: [{ codec: 'OPUS', ffmpegCodec: 'opus', direction: 'recvonly',
    properties: { sampleRate: 48000, channels: 1, payloadType: 111 } }] } as never)[0]!;
  assert.equal(result.sampleRate, undefined); assert.equal(result.rtpClockRate, 48000); assert.ok(result.warnings.length);
  assert.equal(new AudioSourceInspector().inspect('empty', undefined)[0]!.codec, 'UNKNOWN');
});
test('RTP inspector detects missing audio, invalid payload type and preserves UNKNOWN without source comparison', () => {
  const inspect = new AudioRtpInspector('OPUS', 48000, 1, 111); assert.equal(inspect.snapshot().classification, 'AUDIO_MISSING');
  const p = packets(); for (const x of p) inspect.push({ header: x, payload: Buffer.from([152, 1]) }, x.receivedAtMs);
  assert.equal(inspect.snapshot().clock.status, 'VERIFIED'); assert.equal(inspect.snapshot().classification, 'UNKNOWN_NOT_VERIFIED');
  inspect.push({ header: { ...p.at(-1)!, sequenceNumber: 6, payloadType: 112 }, payload: new Uint8Array() });
  assert.equal(inspect.snapshot().malformedPackets, 1); assert.equal(inspect.snapshot().unexpectedPayloadTypes, 1);
});
test('AAC AudioSpecificConfig distinguishes LC/ELD and rejects unsupported/ambiguous configurations', () => {
  assert.deepEqual(inspectAudioSpecificConfig(Uint8Array.from([0x11, 0x88])), { objectType: 2, profile: 'AAC_LC', sampleRate: 48000, channels: 1, samplesPerFrame: 1024 });
  assert.deepEqual(inspectAudioSpecificConfig(Uint8Array.from([0xf8, 0xec, 0x20, 0x00])), { objectType: 39, profile: 'AAC_ELD', sampleRate: 24000, channels: 1, samplesPerFrame: 512 });
  assert.throws(() => inspectAudioSpecificConfig(Uint8Array.from([0xff])));
  assert.throws(() => inspectAudioSpecificConfig(Uint8Array.from([0x29, 0x88]))); // SBR is not LC
});
test('RTP parser respects CSRC, extension, padding, and fails on truncated headers', () => {
  const p = Buffer.alloc(15); p[0] = 128; p[1] = 111; p.writeUInt16BE(123, 2); p.writeUInt32BE(960, 4); p[12] = 152;
  assert.equal(parseAudioRtp(p).header.timestamp, 960); assert.equal(parseAudioRtp(p).payload.length, 3);
  p[0] = 144; assert.throws(() => parseAudioRtp(p));
  assert.throws(() => parseAudioRtp(Buffer.alloc(8)));
});
test('signal verifier rejects double-pitch audio despite a syntactically valid PCM signal', () => {
  const ref = Int16Array.from({ length: 32000 }, (_, i) => Math.round(8000 * Math.sin(2 * Math.PI * 440 * i / 8000)));
  const wrong = Int16Array.from(ref, (_, i) => Math.round(8000 * Math.sin(2 * Math.PI * 880 * i / 8000)));
  const verifier = new AudioSignalVerifier(); assert.ok(Math.abs(verifier.toneHz(ref, 8000) - 440) < 1);
  assert.equal(verifier.compare(ref, wrong, 8000).signalPreserved, false);
});
