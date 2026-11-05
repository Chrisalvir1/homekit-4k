import assert from 'node:assert/strict';
import { createSocket, type Socket } from 'node:dgram';
import { test } from 'node:test';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import type { PrepareStreamRequest, PrepareStreamResponse, StreamingRequest } from '@homebridge/hap-nodejs';
import { HapCameraStreamDelegate } from '../src/accessories/HapCameraAccessory.ts';
import { SrtpContext } from '../src/hap/SrtpContext.ts';
import type { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
import type { OpusRtpTranscoderPort } from '../src/hksv3/OpusRtpTranscoder.ts';
import type { AacEldRtpTranscoderPort } from '../src/audio/AacEldRtpTranscoder.ts';

class Events<T> {
  private readonly listeners = new Set<(value: T) => void>();
  subscribe(listener: (value: T) => void) { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; }
  emit(value: T) { for (const listener of this.listeners) listener(value); }
  get size() { return this.listeners.size; }
}

test('HAP exposes talkback only when Camera.UI explicitly reports a usable backchannel', () => {
  const inspection = { sourceId: 'source', codec: { value: 'H264', provenance: 'PROBED' }, width: { value: 1920, provenance: 'PROBED' },
    height: { value: 1080, provenance: 'PROBED' }, fps: { value: 30, provenance: 'PROBED' } } as never;
  const source = { backchannelAudioCodec: 'PCMA', backchannelDisabled: false } as unknown as CameraDeviceSource;
  const available = new HapCameraStreamDelegate({} as CameraUiAdapter, 'camera', { source, inspection });
  assert.equal(available.options().audio?.twoWayAudio, true);
  const disabledSource = { backchannelAudioCodec: 'PCMA', backchannelDisabled: true } as unknown as CameraDeviceSource;
  const disabled = new HapCameraStreamDelegate({} as CameraUiAdapter, 'camera', { source: disabledSource, inspection });
  assert.equal(disabled.options().audio?.twoWayAudio, false);
  const unknown = new HapCameraStreamDelegate({} as CameraUiAdapter, 'camera', { source: {} as CameraDeviceSource, inspection });
  assert.equal(unknown.options().audio?.twoWayAudio, false);
});

test('HAP microphone SRTP is authenticated and forwarded to Camera.UI only for a declared backchannel', async () => {
  const video = await udpReceiver();
  const rtpInput = { onVideoRtp: new Events<RtpPacket>(), onAudioRtp: new Events<RtpPacket>(), onError: new Events<Error>(), onEnded: new Events<void>(),
    hasBackchannel: true, startStream: async () => undefined, startBackchannel: async () => undefined,
    sendAudioPacket: async (packet: Buffer) => { forwarded = Buffer.from(packet); }, stop: async () => undefined } as unknown as RtpSession;
  const source = { backchannelAudioCodec: 'PCMA', backchannelDisabled: false,
    generateRTSPUrl: (options: unknown) => { urlOptions = options; return 'rtsp://127.0.0.1/talk'; }, createRtpSession: () => rtpInput } as unknown as CameraDeviceSource;
  const inspection = { sourceId: 'source', codec: { value: 'H264', provenance: 'PROBED' }, width: { value: 1920, provenance: 'PROBED' },
    height: { value: 1080, provenance: 'PROBED' }, fps: { value: 30, provenance: 'PROBED' } } as never;
  const audioKey = Buffer.alloc(16, 0x33); const audioSalt = Buffer.alloc(14, 0x44);
  let forwarded: Buffer | undefined; let urlOptions: unknown; let transcoderPacket: (packet: Buffer) => void = () => undefined;
  const transcoder: OpusRtpTranscoderPort = { start: async () => undefined, pushRtp: () => undefined, close: async () => undefined };
  const delegate = new HapCameraStreamDelegate({} as CameraUiAdapter, 'camera', { source, inspection }, () => undefined,
    (_codec, onPacket) => { transcoderPacket = onPacket; return transcoder; });
  const request = { sessionID: 'talkback', targetAddress: '127.0.0.1', addressVersion: 'ipv4',
    video: { port: video.port, srtpCryptoSuite: 0, srtp_key: Buffer.alloc(16), srtp_salt: Buffer.alloc(14) },
    audio: { port: video.port, srtpCryptoSuite: 0, srtp_key: audioKey, srtp_salt: audioSalt } } as unknown as PrepareStreamRequest;
  await new Promise<PrepareStreamResponse>((resolve, reject) => delegate.prepareStream(request, (error, result) => error ? reject(error) : resolve(result!)));
  await new Promise<void>((resolve, reject) => delegate.handleStreamRequest({ sessionID: 'talkback', type: 'start',
    video: { width: 1920, height: 1080, fps: 30, pt: 99, mtu: 1200 },
    audio: { codec: 'OPUS', channel: 1, sample_rate: 24, packet_time: 20, pt: 111, ssrc: 7 } } as unknown as StreamingRequest,
  error => error ? reject(error) : resolve()));
  assert.deepEqual(urlOptions, { video: true, audio: 'pcma', backchannel: true, gop: true });
  assert.equal(typeof transcoderPacket, 'function');
  const session = delegate.running.get('talkback')!;
  const clear = Buffer.alloc(16); clear[0] = 0x80; clear[1] = 111; clear.writeUInt16BE(1, 2); clear.writeUInt32BE(960, 4);
  clear.writeUInt32BE(0x12345678, 8); clear.write('talk', 12);
  const encrypted = new SrtpContext(audioKey, audioSalt).protect(clear);
  const sender = createSocket('udp4');
  await new Promise<void>((resolve, reject) => sender.send(encrypted, session.audio.port, '127.0.0.1', error => error ? reject(error) : resolve()));
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('HomeKit microphone packet did not reach Camera.UI')), 1_000);
    const poll = () => forwarded ? (clearTimeout(timer), resolve()) : setTimeout(poll, 5);
    poll();
  });
  assert.deepEqual(forwarded, clear);
  await delegate.stopSession('talkback'); sender.close(); video.socket.close();
});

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

test('HAP live camera negotiates Opus, transcodes Camera.UI PCMA input, and protects the negotiated payload over SRTP', async () => {
  const videoOut = await udpReceiver(); const audioOut = await udpReceiver();
  const videoEvents = new Events<RtpPacket>(); const audioEvents = new Events<RtpPacket>(); const errors = new Events<Error>(); const ended = new Events<void>();
  let generatedUrlOptions: unknown; let startOptions: unknown; let pushedAudio: Buffer | undefined; let closed = false;
  const input = { onVideoRtp: videoEvents, onAudioRtp: audioEvents, onError: errors, onEnded: ended,
    startStream: async (options: unknown) => { startOptions = options; }, stop: async () => undefined } as unknown as RtpSession;
  const source = { generateRTSPUrl: (options: unknown) => { generatedUrlOptions = options; return 'rtsp://127.0.0.1/lab'; },
    createRtpSession: () => input } as unknown as CameraDeviceSource;
  const host = {} as CameraUiAdapter;
  const inspection = { sourceId: 'synthetic', codec: { value: 'H264', provenance: 'PROBED' },
    width: { value: 1920, provenance: 'PROBED' }, height: { value: 1080, provenance: 'PROBED' },
    fps: { value: 30, provenance: 'PROBED' } } as never;
  const transcoder: OpusRtpTranscoderPort = { start: async () => undefined,
    pushRtp: payload => { pushedAudio = Buffer.from(payload); const output = Buffer.alloc(16); output[0] = 0x80; output[1] = 111; output.writeUInt32BE(99, 8); output.write('opus', 12); onPacket(output); },
    close: async () => { closed = true; } };
  let onPacket: (packet: Buffer) => void = () => undefined;
  const delegate = new HapCameraStreamDelegate(host, 'lab-camera', { source, inspection },
    () => undefined,
    (codec, packet, _error) => { assert.equal(codec, 'OPUS'); onPacket = packet; return transcoder; });
  const options = delegate.options();
  assert.deepEqual(options.audio?.codecs, [
    { type: 'AAC-eld', audioChannels: 1, bitrate: 0, samplerate: [16, 24] },
    { type: 'OPUS', audioChannels: 1, bitrate: 0, samplerate: [16, 24] },
  ]);

  const prepareRequest = { sessionID: 'audio-test-session', sourceAddress: '127.0.0.1', targetAddress: '127.0.0.1',
    addressVersion: 'ipv4', video: { port: videoOut.port, srtpCryptoSuite: 0, srtp_key: Buffer.alloc(16, 1), srtp_salt: Buffer.alloc(14, 2) },
    audio: { port: audioOut.port, srtpCryptoSuite: 0, srtp_key: Buffer.alloc(16, 3), srtp_salt: Buffer.alloc(14, 4) } } as unknown as PrepareStreamRequest;
  const prepared = await new Promise<PrepareStreamResponse>((resolve, reject) =>
    delegate.prepareStream(prepareRequest, (error, response) => error ? reject(error) : resolve(response!)));
  assert.ok(prepared.audio && 'port' in prepared.audio && prepared.audio.port > 0);

  const startRequest = { sessionID: 'audio-test-session', type: 'start',
    video: { codec: 0, profile: 0, level: 0, packetizationMode: 0, width: 1920, height: 1080, fps: 30,
      pt: 99, ssrc: 9, max_bit_rate: 4_000, rtcp_interval: 0, mtu: 1200 },
    audio: { codec: 'OPUS', channel: 1, bit_rate: 0, sample_rate: 24, packet_time: 20, pt: 110,
      ssrc: 10, max_bit_rate: 64, rtcp_interval: 0, comfort_pt: 13, comfortNoiseEnabled: false } } as unknown as StreamingRequest;
  await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(startRequest, error => error ? reject(error) : resolve()));
  assert.deepEqual(generatedUrlOptions, { video: true, audio: 'pcma', backchannel: false, gop: true });
  const configured = startOptions as { video: Record<string, unknown>; audio: Record<string, unknown> };
  assert.deepEqual({ ...configured.video, ssrc: undefined }, { mtu: 1200, payloadType: 99, ssrc: undefined });
  assert.deepEqual({ ...configured.audio, ssrc: undefined }, { codec: 'pcma', mtu: 1200, payloadType: 8,
    ssrc: undefined, sampleRate: 8_000, channels: 1, frameDuration: 20 });
  assert.equal(configured.audio.ssrc, 0, 'input payload is consumed by the transcoder, not forwarded to HomeKit');

  const incoming = audioOut.next(); audioEvents.emit(rtpPacket(Buffer.from([0xd5, 0x55, 0x00])));
  const protectedPacket = await incoming;
  assert.equal(pushedAudio?.toString('hex'), 'd55500');
  assert.equal(protectedPacket[1]! & 0x7f, 110); assert.equal(protectedPacket.length, 12 + 4 + 10);
  assert.equal(audioEvents.size, 1);
  await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(
    { sessionID: 'audio-test-session', type: 'stop' } as unknown as StreamingRequest, error => error ? reject(error) : resolve()));
  assert.equal(audioEvents.size, 0); assert.equal(closed, true);
  await delegate.close(); videoOut.socket.close(); audioOut.socket.close();
});

test('HAP live AAC-ELD negotiation selects the 24 kHz encoder and carries one AU through SRTP', async () => {
  const audioOut = await udpReceiver();
  const videoEvents = new Events<RtpPacket>(); const audioEvents = new Events<RtpPacket>();
  let onPacket: (packet: Buffer) => void = () => undefined; let selected: string | undefined; let closed = false;
  const input = { onVideoRtp: videoEvents, onAudioRtp: audioEvents, onError: new Events<Error>(), onEnded: new Events<void>(),
    startStream: async () => undefined, stop: async () => undefined } as unknown as RtpSession;
  const source = { generateRTSPUrl: () => 'rtsp://127.0.0.1/lab', createRtpSession: () => input } as unknown as CameraDeviceSource;
  const inspection = { sourceId: 'synthetic', codec: { value: 'H264', provenance: 'PROBED' }, width: { value: 1920, provenance: 'PROBED' },
    height: { value: 1080, provenance: 'PROBED' }, fps: { value: 30, provenance: 'PROBED' } } as never;
  const transcoder: AacEldRtpTranscoderPort = { start: async () => undefined,
    pushRtp: () => { const packet = Buffer.alloc(19); packet[0] = 0x80; packet[1] = 96; packet.writeUInt32BE(123, 4);
      packet.writeUInt32BE(99, 8); packet.set([0, 16, 0, 192, 1, 2, 3], 12); onPacket(packet); },
    close: async () => { closed = true; } };
  const delegate = new HapCameraStreamDelegate({} as CameraUiAdapter, 'lab-camera', { source, inspection }, () => undefined,
    (codec, packet) => { selected = codec; onPacket = packet; return transcoder; });
  const video = await udpReceiver();
  const prepareRequest = { sessionID: 'aac-eld-session', targetAddress: '127.0.0.1', addressVersion: 'ipv4',
    video: { port: video.port, srtpCryptoSuite: 0 }, audio: { port: audioOut.port, srtpCryptoSuite: 0 } } as unknown as PrepareStreamRequest;
  await new Promise<PrepareStreamResponse>((resolve, reject) => delegate.prepareStream(prepareRequest, (error, response) => error ? reject(error) : resolve(response!)));
  const request = { sessionID: 'aac-eld-session', type: 'start', video: { width: 1920, height: 1080, fps: 30, pt: 99, mtu: 1200 },
    audio: { codec: 'AAC-eld', channel: 1, sample_rate: 24, packet_time: 20, pt: 111 } } as unknown as StreamingRequest;
  await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(request, error => error ? reject(error) : resolve()));
  assert.equal(selected, 'AAC_ELD');
  const received = audioOut.next(); audioEvents.emit(rtpPacket(Buffer.from([0xd5, 0x55])));
  const encrypted = await received; assert.equal(encrypted[1]! & 0x7f, 111); assert.equal(encrypted.length, 12 + 7 + 10);
  await new Promise<void>((resolve, reject) => delegate.handleStreamRequest({ sessionID: 'aac-eld-session', type: 'stop' } as unknown as StreamingRequest,
    error => error ? reject(error) : resolve()));
  assert.equal(audioEvents.size, 0); assert.equal(closed, true);
  await delegate.close(); video.socket.close(); audioOut.socket.close();
});
