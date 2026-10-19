import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioRecordingInspector } from '../src/audio/AudioRecordingInspector.ts';
import { isoBoxes } from '../src/audio/IsoBmff.ts';
import { parseAacRtp } from '../src/audio/AacRtpPacket.ts';
import { AacEldRtpTranscoder } from '../src/audio/AacEldRtpTranscoder.ts';

const ffmpeg = process.env.HK4K_FFMPEG;

async function run(binary: string, args: string[], maxOutputBytes = 1_000_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = []; let size = 0; let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxOutputBytes) { child.kill('SIGKILL'); reject(new Error('AAC-ELD probe output exceeded its bound')); return; }
      chunks.push(Buffer.from(chunk));
    });
    child.stderr?.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-4096); });
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`FFmpeg exited ${String(code)}: ${stderr}`)));
  });
}

test('Camera.UI FFmpeg can encode and decode 24 kHz mono AAC-ELD fragmented MP4 with continuous timing',
  { skip: ffmpeg ? false : 'Set HK4K_FFMPEG to the Camera.UI FFmpeg binary for the native encoder integration probe.' }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'homekit4k-aac-eld-'));
    const output = join(directory, 'eld.mp4');
    try {
      await run(ffmpeg!, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
        'sine=frequency=440:sample_rate=24000:duration=2', '-ac', '1', '-c:a', 'libfdk_aac',
        '-profile:a', 'aac_eld', '-frame_length', '480', '-b:a', '32k', '-movflags',
        'empty_moov+frag_every_frame+default_base_moof', '-f', 'mp4', output]);
      const file = await readFile(output); const boxes = isoBoxes(file); const moov = boxes.find(box => box.type === 'moov');
      assert.ok(moov, 'fragmented MP4 must contain moov');
      const track = AudioRecordingInspector.inspectInit(file.subarray(0, moov.end));
      assert.deepEqual(track.config, { objectType: 39, profile: 'AAC_ELD', sampleRate: 24000, channels: 1, samplesPerFrame: 480 });
      assert.equal(track.timescale, 24000);
      const fragments = boxes.flatMap((box, index) => {
        if (box.type !== 'moof') return [];
        const mdat = boxes[index + 1]; assert.equal(mdat?.type, 'mdat');
        return [AudioRecordingInspector.inspectFragment(file.subarray(box.start, mdat!.end), track)];
      });
      assert.ok(fragments.length >= 90, 'two seconds of ELD should contain approximately 94 frames');
      for (let index = 1; index < fragments.length; index++) {
        assert.equal(fragments[index - 1]!.endDecodeTime, fragments[index]!.decodeTime, 'AAC decode timestamps must be contiguous');
      }
      const durationMs = fragments.reduce((sum, fragment) => sum + fragment.durationMs, 0);
      assert.ok(durationMs >= 1_950 && durationMs <= 2_100, `unexpected AAC-ELD duration ${durationMs} ms`);
      const pcm = await run(ffmpeg!, ['-hide_banner', '-loglevel', 'error', '-i', output, '-f', 's16le',
        '-acodec', 'pcm_s16le', '-ar', '24000', '-ac', '1', 'pipe:1']);
      assert.ok(pcm.byteLength >= 90_000 && pcm.byteLength <= 110_000, `unexpected decoded PCM duration ${pcm.byteLength / 48} ms`);
      let crossings = 0;
      for (let offset = 2; offset < pcm.length; offset += 2) {
        if (pcm.readInt16LE(offset - 2) <= 0 && pcm.readInt16LE(offset) > 0) crossings++;
      }
      const measuredFrequency = crossings / (pcm.byteLength / 2 / 24_000);
      assert.ok(measuredFrequency >= 430 && measuredFrequency <= 450, `decoded tone drifted to ${measuredFrequency} Hz`);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

test('Camera.UI FFmpeg AAC-ELD RTP emits one 24 kHz/20 ms AU per packet with continuous clock and sequence',
  { skip: ffmpeg ? false : 'Set HK4K_FFMPEG to the Camera.UI FFmpeg binary for the native encoder integration probe.' }, async () => {
    const packets: Buffer[] = []; let failure: Error | undefined;
    const transcoder = new AacEldRtpTranscoder(ffmpeg!, packet => packets.push(Buffer.from(packet)), error => { failure = error; });
    try {
      await transcoder.start(0x12345678);
      for (let index = 0; index < 50; index++) transcoder.pushRtp(Buffer.alloc(160, 0xd5), 'PCMA');
    } finally { await transcoder.close(); }
    assert.ifError(failure);
    assert.ok(packets.length >= 48 && packets.length <= 52, `expected approximately 50 AUs, got ${packets.length}`);
    const headers = packets.map(packet => {
      assert.equal(packet[0]! >> 6, 2); assert.equal(packet[1]! & 0x7f, 96);
      assert.equal(packet.readUInt32BE(8), 0x12345678);
      const units = parseAacRtp(packet.subarray(12)); assert.equal(units.length, 1);
      return { sequence: packet.readUInt16BE(2), timestamp: packet.readUInt32BE(4) };
    });
    for (let index = 1; index < headers.length; index++) {
      assert.equal((headers[index]!.sequence - headers[index - 1]!.sequence) & 0xffff, 1);
      assert.equal((headers[index]!.timestamp - headers[index - 1]!.timestamp) >>> 0, 480,
        'each AAC-ELD access unit must advance exactly 20 ms at 24 kHz');
    }
  });
