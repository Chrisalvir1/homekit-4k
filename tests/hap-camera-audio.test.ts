import assert from 'node:assert/strict';
import { createSocket, type Socket } from 'node:dgram';
import { test } from 'node:test';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import type { PrepareStreamRequest, PrepareStreamResponse, StreamingRequest } from '@homebridge/hap-nodejs';
import { HapCameraStreamDelegate } from '../src/accessories/HapCameraAccessory.ts';
import type { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';

class Events<T> {
  private readonly listeners = new Set<(value: T) => void>();
  subscribe(listener: (value: T) => void) { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; }
  emit(value: T) { for (const listener of this.listeners) listener(value); }
  get size() { return this.listeners.size; }
}

async function udpReceiver(): Promise<{ socket: Socket; port: number; next(): Promise<Buffer> }> {
  const socket = createSocket('udp4');
  await new Promise<void>(resolve => socket.bind(0, '127.0.0.1', resolve));
  const address = socket.address();
  return { socket, port: address.port, next: () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off('message', onMessage); reject(new Error('Timed out waiting for protected HomeKit audio RTP')); }, 1_000);
    const onMessage = (message: Buffer) => { clearTimeout(timer); resolve(message); };
    socket.once('message', onMessage);
  }) };
}

function rtpPacket(payload: Buffer): RtpPacket {
  const packet = {
    header: { payloadType: 96, marker: true, sequenceNumber: 42, timestamp: 16_000, ssrc: 0x12345678 }, payload,
    clone() { return rtpPacket(Buffer.from(payload)); },
    serialize() {
      const bytes = Buffer.alloc(12 + this.payload.length); bytes[0] = 0x80;
      bytes[1] = (this.header.marker ? 0x80 : 0) | this.header.payloadType;
      bytes.writeUInt16BE(this.header.sequenceNumber, 2); bytes.writeUInt32BE(this.header.timestamp, 4);
      bytes.writeUInt32BE(this.header.ssrc, 8); this.payload.copy(bytes, 12); return bytes;
    },
  };
  return packet as unknown as RtpPacket;
}

test('HAP live camera negotiates mono PCMA 8 kHz, requests Camera.UI audio and forwards it over SRTP', async () => {
  const videoOut = await udpReceiver(); const audioOut = await udpReceiver();
  const videoEvents = new Events<RtpPacket>(); const audioEvents = new Events<RtpPacket>(); const errors = new Events<Error>();
  let generatedUrlOptions: unknown; let startOptions: unknown;
  const input = { onVideoRtp: videoEvents, onAudioRtp: audioEvents, onError: errors,
    startStream: async (options: unknown) => { startOptions = options; }, stop: async () => undefined } as unknown as RtpSession;
  const source = { generateRTSPUrl: (options: unknown) => { generatedUrlOptions = options; return 'rtsp://127.0.0.1/lab'; },
    createRtpSession: () => input } as unknown as CameraDeviceSource;
  const host = {} as CameraUiAdapter;
  const inspection = { sourceId: 'synthetic', codec: { value: 'H264', provenance: 'PROBED' },
    width: { value: 1920, provenance: 'PROBED' }, height: { value: 1080, provenance: 'PROBED' },
    fps: { value: 30, provenance: 'PROBED' } } as never;
  const delegate = new HapCameraStreamDelegate(host, 'lab-camera', { source, inspection });
  const options = delegate.options();
  assert.deepEqual(options.audio?.codecs, [{ type: 'PCMA', audioChannels: 1, bitrate: 0, samplerate: 8 }]);

  const prepareRequest = { sessionID: 'audio-test-session', sourceAddress: '127.0.0.1', targetAddress: '127.0.0.1',
    addressVersion: 'ipv4', video: { port: videoOut.port, srtpCryptoSuite: 0, srtp_key: Buffer.alloc(16, 1), srtp_salt: Buffer.alloc(14, 2) },
    audio: { port: audioOut.port, srtpCryptoSuite: 0, srtp_key: Buffer.alloc(16, 3), srtp_salt: Buffer.alloc(14, 4) } } as unknown as PrepareStreamRequest;
  const prepared = await new Promise<PrepareStreamResponse>((resolve, reject) =>
    delegate.prepareStream(prepareRequest, (error, response) => error ? reject(error) : resolve(response!)));
  assert.ok(prepared.audio && 'port' in prepared.audio && prepared.audio.port > 0);

  const startRequest = { sessionID: 'audio-test-session', type: 'start',
    video: { codec: 0, profile: 0, level: 0, packetizationMode: 0, width: 1920, height: 1080, fps: 30,
      pt: 99, ssrc: 9, max_bit_rate: 4_000, rtcp_interval: 0, mtu: 1200 },
    audio: { codec: 'PCMA', channel: 1, bit_rate: 0, sample_rate: 8, packet_time: 20, pt: 110,
      ssrc: 10, max_bit_rate: 64, rtcp_interval: 0, comfort_pt: 13, comfortNoiseEnabled: false } } as unknown as StreamingRequest;
  await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(startRequest, error => error ? reject(error) : resolve()));
  assert.deepEqual(generatedUrlOptions, { video: true, audio: true, backchannel: false, gop: true });
  const configured = startOptions as { video: Record<string, unknown>; audio: Record<string, unknown> };
  assert.deepEqual({ ...configured.video, ssrc: undefined }, { codec: 'h264', mtu: 1200, payloadType: 99, ssrc: undefined });
  assert.deepEqual({ ...configured.audio, ssrc: undefined }, { codec: 'pcma', mtu: 1200, payloadType: 110,
    ssrc: undefined, sampleRate: 8_000, channels: 1, frameDuration: 20 });
  assert.equal(typeof configured.audio.ssrc, 'number'); assert.notEqual(configured.audio.ssrc, 0);

  const incoming = audioOut.next(); audioEvents.emit(rtpPacket(Buffer.from([0xd5, 0x55, 0x00])));
  const protectedPacket = await incoming;
  assert.equal(protectedPacket[1]! & 0x7f, 110); assert.equal(protectedPacket.length, 12 + 3 + 10);
  assert.equal(audioEvents.size, 1);
  await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(
    { sessionID: 'audio-test-session', type: 'stop' } as unknown as StreamingRequest, error => error ? reject(error) : resolve()));
  assert.equal(audioEvents.size, 0);
  await delegate.close(); videoOut.socket.close(); audioOut.socket.close();
});
