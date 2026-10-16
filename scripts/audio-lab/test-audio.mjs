import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ffmpeg, audioRoot, run, pcm, makeFixtures, sha } from './fixtures.mjs';
import { AudioRtpInspector } from '../../dist/audio/AudioRtpInspector.js';
import { parseAudioRtp } from '../../dist/audio/RtpAudioPacket.js';
import { syntheticOpusOgg } from '../../dist/audio/SyntheticOpusOgg.js';
import { muxSyntheticAacRecording } from '../../dist/audio/AudioRecordingMuxer.js';
import { AudioRecordingInspector } from '../../dist/audio/AudioRecordingInspector.js';
import { isoBoxes } from '../../dist/audio/IsoBmff.js';
import { AudioSignalVerifier } from '../../dist/audio/AudioSignalVerifier.js';
import { AudioClockVerifier } from '../../dist/audio/AudioClockVerifier.js';
import { decodeG711 } from '../../dist/audio/G711.js';
const fixtureSet = makeFixtures(), runId = `HK4K-AUDIO-HARNESS-${randomUUID()}`, attempts = [];
const historyPath = 'docs/phase-4-harness.json';
const previous = existsSync(historyPath) ? JSON.parse(readFileSync(historyPath, 'utf8')) : undefined;
const history = previous ? previous.runs ?? [previous] : [];
function persist(current) { writeFileSync(historyPath, JSON.stringify({ schemaVersion: 1, runs: [...history, { ...current, fixtureManifest: fixtureSet.manifest }] }, null, 2) + '\n'); }
const scratch = join(audioRoot, `harness-${randomUUID()}`); mkdirSync(scratch, { recursive: true });
const samples = buffer => Int16Array.from({ length: buffer.length / 2 }, (_, i) => buffer.readInt16LE(i * 2));
const signal = new AudioSignalVerifier();
async function rtp(source, copy = false) {
  const socket = createSocket('udp4'); await new Promise((resolve, reject) => { socket.once('error', reject); socket.bind(0, '127.0.0.1', resolve); });
  const inspector = new AudioRtpInspector('OPUS', 48000, 1, 111), payloads = [];
  socket.on('message', buffer => { const packet = parseAudioRtp(buffer); inspector.push(packet); payloads.push(Buffer.from(packet.payload)); });
  let child;
  try {
    child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-re', '-i', source, '-vn', '-ac', '1', '-ar', '48000',
      '-c:a', copy ? 'copy' : 'libopus', ...copy ? [] : ['-frame_duration', '20', '-application', 'lowdelay', '-b:a', '24k'],
      '-payload_type', '111', '-f', 'rtp', `rtp://127.0.0.1:${socket.address().port}`], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = ''; child.stderr.on('data', b => { stderr = (stderr + b.toString()).slice(-2000); });
    await new Promise((resolve, reject) => { const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('RTP harness timeout')); }, 12000);
      child.once('error', reject); child.once('close', code => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(stderr)); }); });
    const result = inspector.snapshot(); assert.equal(result.clock.status, 'VERIFIED'); assert.ok(result.packetCount > 100);
    let sourceOutputIdentity;
    if (copy) {
      const sourceHashes = run(['-i', source, '-map', '0:a:0', '-c:a', 'copy', '-f', 'framehash', '-hash', 'sha256', '-'], 'Opus source packet digests').toString().split(/\r?\n/u).filter(line => line && !line.startsWith('#')).map(line => line.split(',')[5].trim());
      const outputHashes = payloads.map(p => sha(p));
      sourceOutputIdentity = { sourceDigest: sha(Buffer.from(sourceHashes.join(''))), outputDigest: sha(Buffer.from(outputHashes.join(''))), sourcePacketCount: sourceHashes.length, packetCount: outputHashes.length };
      // framehash appends side-data hashes after the sixth field; they are not packet payload hashes.
      assert.equal(sourceOutputIdentity.sourceDigest, sourceOutputIdentity.outputDigest, 'Opus copy must preserve compressed packets');
    }
    const file = join(scratch, `rtp-${randomUUID()}.ogg`); writeFileSync(file, syntheticOpusOgg(payloads));
    const decoded = pcm(file), ref = pcm(source); const analysis = signal.compare(samples(ref), samples(decoded), 8000);
    assert.equal(analysis.signalPreserved, true, JSON.stringify(analysis));
    assert.ok(Math.abs(decoded.length - ref.length) / 16000 < 0.2);
    return { ...result, sourceOutputIdentity, decodedSamples: decoded.length / 2, signal: analysis, classification: copy ? 'AUDIO_REPACKETIZATION' : 'AUDIO_TRANSCODING' };
  } finally { socket.close(); child?.kill('SIGTERM'); }
}
function recording(source) {
  const file = join(scratch, `recording-${randomUUID()}.mp4`);
  run(['-y', '-i', source, '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '32k',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '1000000', file], 'AAC recording');
  const adts = run(['-i', file, '-map', '0:a:0', '-c:a', 'copy', '-f', 'adts', '-'], 'extract actual AAC access units');
  const units = [];
  for (let offset = 0; offset < adts.length;) {
    assert.equal(adts[offset], 255); assert.equal((adts[offset + 2] >> 6) + 1, 2);
    assert.equal((adts[offset + 2] >> 2) & 15, 3);
    const size = ((adts[offset + 3] & 3) << 11) | adts[offset + 4] << 3 | adts[offset + 5] >> 5;
    const header = adts[offset + 1] & 1 ? 7 : 9;
    units.push(adts.subarray(offset + header, offset + size)); offset += size;
  }
  writeFileSync(file, muxSyntheticAacRecording(units, 48000, 1));
  const data = readFileSync(file), boxes = isoBoxes(data), start = boxes.find(b => b.type === 'moof').start;
  const init = AudioRecordingInspector.inspectInit(data.subarray(0, start)); let sampleCount = 0, durationMs = 0, previousEnd, gaps = 0;
  for (let i = 0; i < boxes.length; i++) if (boxes[i].type === 'moof') {
    const mdat = boxes.slice(i + 1).find(b => b.type === 'mdat'); const f = AudioRecordingInspector.inspectFragment(data.subarray(boxes[i].start, mdat.end), init);
    if (previousEnd !== undefined && previousEnd !== f.decodeTime) gaps++; previousEnd = f.endDecodeTime; sampleCount += f.count; durationMs += f.durationMs;
  }
  assert.equal(init.config.profile, 'AAC_LC'); assert.equal(init.config.channels, 1); assert.ok(sampleCount > 100); assert.equal(gaps, 0);
  const decoded = pcm(file), analysis = signal.compare(samples(pcm(source)), samples(decoded), 8000); assert.equal(analysis.signalPreserved, true, JSON.stringify(analysis));
  return { track: init, sampleCount, durationMs, continuityErrors: gaps, signal: analysis, classification: 'AUDIO_TRANSCODING' };
}
try {
  // Exhaustive G.711 decode agreement against the actual FFmpeg decoder, including signs and zero codes.
  for (const [codec, format] of [['PCMA', 'alaw'], ['PCMU', 'mulaw']]) {
    const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i)); const file = join(scratch, `${format}.raw`); writeFileSync(file, bytes);
    const decoded = run(['-f', format, '-ar', '8000', '-ac', '1', '-i', file, '-f', 's16le', '-'], 'G.711 reference decoding');
    assert.deepEqual([...decodeG711(bytes, codec)], [...samples(decoded)]);
  }
  for (const fixture of fixtureSet.entries.filter(f => ['PCMA', 'PCMU', 'OPUS'].includes(f.codec))) {
    for (const transport of fixture.codec === 'OPUS' ? ['RTP'] : ['RTP', 'FMP4']) {
      const attempt = { runId, attemptId: randomUUID(), sessionId: `HK4K-HARNESS-${randomUUID()}`, fixtureId: fixture.fixtureId,
        fixtureSha256: fixture.fixtureSha256, manifestSha256: fixtureSet.manifestSha256, inputAudioSequenceDigest: fixture.audioSequenceDigest,
        transport, inputCodec: fixture.codec, result: 'RUNNING' }; attempts.push(attempt);
      try { Object.assign(attempt, { evidence: transport === 'RTP' ? await rtp(join(audioRoot, fixture.filename), fixture.codec === 'OPUS') : recording(join(audioRoot, fixture.filename)), result: 'PASS' }); }
      catch (error) { Object.assign(attempt, { result: 'FAIL', error: error.message }); throw error; }
    }
  }
  const mismatched = new AudioClockVerifier().verify(Array.from({ length: 10 }, (_, i) => ({ sequenceNumber: i, timestamp: i * 160,
    payloadType: 111, ssrc: 1, packetDurationMs: 20, receivedAtMs: i * 20 })), 48000);
  assert.equal(mismatched.status, 'CLOCK_RATE_MISMATCH');
  persist({ schemaVersion: 1, runId, fixtureManifestSha256: fixtureSet.manifestSha256,
    evidence: 'HARNESS_REAL_SYNTHETIC_AUDIO_NOT_CAMERA_UI', attempts, controlledClockMismatch: mismatched, syntheticMediaRemoved: true });
  console.log(JSON.stringify({ runId, attempts: attempts.length, pass: attempts.filter(a => a.result === 'PASS').length, controlledClockMismatch: mismatched.status }));
} catch (error) {
  persist({ runId, attempts, result: 'FAIL' }); throw error;
} finally { rmSync(scratch, { recursive: true, force: true }); }
