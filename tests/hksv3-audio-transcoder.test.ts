import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { G711_PCM_SAMPLE_RATE, G711_SILENCE_FRAME_BYTES, OPUS_PACKET_DURATION_MS, OPUS_RTP_SAMPLE_RATE, OpusRtpTranscoder, decodeG711RtpPayload, resolveCameraUiFfmpegPath } from '../src/hksv3/OpusRtpTranscoder.ts';
import { AudioRtpInspector } from '../src/audio/AudioRtpInspector.ts';
import { syntheticOpusOgg } from '../src/audio/SyntheticOpusOgg.ts';
import { AudioSignalVerifier } from '../src/audio/AudioSignalVerifier.ts';

test('PCMA pipe and Opus RTP output use their mandated independent clock rates', () => {
  assert.equal(G711_PCM_SAMPLE_RATE, 8_000);
  assert.equal(OPUS_RTP_SAMPLE_RATE, 48_000);
  assert.equal(OPUS_PACKET_DURATION_MS, 20);
  assert.equal(G711_SILENCE_FRAME_BYTES, 320, '20 ms × 8 kHz × 16-bit mono');
});

test('G.711 RTP decoder converts A-law and μ-law codewords to linear PCM16LE', () => {
  assert.deepEqual(decodeG711RtpPayload(Buffer.from([0xd5, 0x55]), 'PCMA'), Buffer.from([8, 0, 0xf8, 0xff]));
  assert.deepEqual(decodeG711RtpPayload(Buffer.from([0xff, 0x7f]), 'PCMU'), Buffer.from([0, 0, 0, 0]));
  assert.throws(() => decodeG711RtpPayload(Buffer.alloc(0), 'PCMA'), /payload length/u);
  assert.throws(() => decodeG711RtpPayload(Buffer.alloc(4097), 'PCMU'), /payload length/u);
});

test('G.711 RTP decoder preserves polarity and a meaningful amplitude range', () => {
  const alaw = decodeG711RtpPayload(Buffer.from([0x80, 0x00]), 'PCMA');
  const mulaw = decodeG711RtpPayload(Buffer.from([0x80, 0x00]), 'PCMU');
  assert.ok(alaw.readInt16LE(0) > 0); assert.ok(alaw.readInt16LE(2) < 0);
  assert.ok(mulaw.readInt16LE(0) > 0); assert.ok(mulaw.readInt16LE(2) < 0);
  assert.ok(Math.abs(alaw.readInt16LE(0)) > 1000);
  assert.ok(Math.abs(mulaw.readInt16LE(0)) > 1000);
});

test('FFmpeg resolver uses an executable system fallback or fails explicitly when the app path is unavailable', async () => {
  let binary: string;
  try { binary = await resolveCameraUiFfmpegPath({ resourcesPath: '/definitely-not-camera-ui', executablePath: '/missing/app' }); }
  catch (error) { assert.match(String(error), /bundled FFmpeg was not found/u); return; }
  await access(binary, constants.X_OK);
  assert.match(binary, /ffmpeg(?:\.exe)?$/u);
});

function encodeALaw(sample: number): number {
  let value = sample;
  let mask: number;
  if (value >= 0) mask = 0xd5;
  else { mask = 0x55; value = -value - 1; }
  value = Math.min(value, 32767);
  let segment = 0;
  for (let boundary = value >> 8; boundary > 1 && segment < 7; boundary >>= 1) segment++;
  const quantization = segment === 0 ? value >> 4 : (value >> (segment + 3)) & 0x0f;
  return ((segment << 4) | quantization) ^ mask;
}

test('bundled Camera.UI FFmpeg transcodes synthetic PCMA RTP into timed Opus RTP with preserved tone', async t => {
  let ffmpeg: string;
  try { ffmpeg = process.env.HK4K_FFMPEG
    ? await resolveCameraUiFfmpegPath({ explicitPath: process.env.HK4K_FFMPEG })
    : await resolveCameraUiFfmpegPath(); }
  catch { t.skip('Camera.UI bundled FFmpeg is unavailable on this host'); return; }
  const errors: Error[] = [], packets: Buffer[] = [];
  const inspector = new AudioRtpInspector('OPUS', 48_000, 1, 111);
  const ssrc = 0x1234abcd;
  const transcoder = new OpusRtpTranscoder(ffmpeg, packet => {
    packets.push(Buffer.from(packet));
    inspector.push({ payload: packet.subarray(12), header: { sequenceNumber: packet.readUInt16BE(2), timestamp: packet.readUInt32BE(4),
      ssrc: packet.readUInt32BE(8), payloadType: packet[1]! & 0x7f } });
  }, error => errors.push(error));
  await transcoder.start(ssrc);
  const reference: number[] = [];
  try {
    for (let frame = 0; frame < 200; frame++) {
      const payload = Buffer.alloc(160);
      for (let sample = 0; sample < 160; sample++) {
        const n = frame * 160 + sample;
        const time = n / 8000;
        const hz = time < 1 ? 440 : time < 2 ? 600 : time < 3 ? 880 : 660;
        const pcm = Math.round(9000 * Math.sin(2 * Math.PI * hz * time));
        payload[sample] = encodeALaw(pcm);
        reference.push(decodeG711RtpPayload(payload.subarray(sample, sample + 1), 'PCMA').readInt16LE(0));
      }
      transcoder.pushRtp(payload, 'PCMA');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  } finally { await transcoder.close(); }
  assert.deepEqual(errors, []);
  assert.ok(packets.length >= 180, `expected about 200 Opus packets, received ${packets.length}`);
  assert.ok(packets.every(packet => (packet[1]! & 0x7f) === 111));
  assert.ok(packets.every(packet => packet.readUInt32BE(8) === ssrc));
  assert.ok(packets.every(packet => packet.length > 12 && packet.length <= 1200));
  const clock = inspector.snapshot().clock;
  assert.equal(clock.status, 'VERIFIED'); assert.equal(clock.sequenceGaps, 0);
  assert.equal(clock.timestampErrors, 0); assert.equal(clock.observedTimestampDelta, 960 * (packets.length - 1));
  assert.ok(Math.abs(clock.payloadDurationMs - 4000) <= 100, `unexpected Opus duration ${clock.payloadDurationMs} ms`);
  const ogg = syntheticOpusOgg(packets.map(packet => packet.subarray(12)));
  const decoded = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'],
    { input: ogg, maxBuffer: 2_000_000 });
  assert.equal(decoded.status, 0, decoded.stderr.toString());
  const output = Int16Array.from({ length: decoded.stdout.length / 2 }, (_, index) => decoded.stdout.readInt16LE(index * 2));
  const signal = new AudioSignalVerifier().compare(Int16Array.from(reference), output, 8000);
  assert.equal(signal.signalPreserved, true, JSON.stringify(signal));
});
