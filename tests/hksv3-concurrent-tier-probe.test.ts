import test from 'node:test';
import assert from 'node:assert/strict';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import { captureConcurrentHevcTiers } from '../src/hksv3/ConcurrentTierProbe.ts';

class Events<T> {
  private readonly listeners = new Set<(value: T) => void>();
  subscribe(listener: (value: T) => void) { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; }
  emit(value: T) { for (const listener of this.listeners) listener(value); }
}

function source(sourceId: string, shouldEmit = true) {
  const video = new Events<RtpPacket>(), audio = new Events<RtpPacket>(), errors = new Events<Error>();
  let seq = 0, timer: ReturnType<typeof setInterval> | undefined, stopCount = 0;
  let options: unknown;
  const emit = () => video.emit({ header: { sequenceNumber: seq, timestamp: seq * 3000, marker: true },
    payload: Buffer.from([19 << 1, 1, 0x80, seq++ & 0xff]) } as unknown as RtpPacket);
  const session = { onVideoRtp: video, onAudioRtp: audio, onError: errors,
    startStream: async (value: unknown) => { options = value; if (shouldEmit) { emit(); timer = setInterval(emit, 80); } },
    stop: async () => { stopCount++; if (timer) clearInterval(timer); } } as unknown as RtpSession;
  const cameraSource = { generateRTSPUrl: () => `rtsp://127.0.0.1/${sourceId}`, createRtpSession: () => session } as unknown as CameraDeviceSource;
  return { sourceId, source: cameraSource, get options() { return options; }, get stopCount() { return stopCount; } };
}

test('concurrent probe requires three overlapping SDK HEVC RTP sessions and cleans all sources', async () => {
  const inputs = [source('high'), source('medium'), source('low')];
  const result = await captureConcurrentHevcTiers(inputs, 500);
  assert.equal(result.result, 'PASS');
  assert.equal(result.sessions.length, 3);
  assert.ok(result.overlappingPacketWindowMs >= 200);
  assert.ok(result.sessions.every(item => item.status === 'PASS' && item.accessUnitCount > 0));
  assert.ok(inputs.every(item => item.stopCount === 1));
  assert.ok(inputs.every(item => JSON.stringify(item.options).includes('mtu')));
  assert.ok(inputs.every(item => !JSON.stringify(item.options).includes('codec')));
});

test('concurrent probe fails closed when a tier has no HEVC packets and still cleans up', async () => {
  const inputs = [source('high'), source('medium', false), source('low')];
  const result = await captureConcurrentHevcTiers(inputs, 500);
  assert.equal(result.result, 'FAIL');
  assert.equal(result.sessions.find(item => item.sourceId === 'medium')?.status, 'FAIL');
  assert.ok(inputs.every(item => item.stopCount === 1));
});

