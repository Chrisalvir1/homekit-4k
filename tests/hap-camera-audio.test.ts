import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createSocket, type Socket } from 'node:dgram';
import { existsSync } from 'node:fs';
import net from 'node:net';
import { test } from 'node:test';
import type { CameraDeviceSource, ProbeStream, RtpPacket, RtpSession } from '@camera.ui/sdk';
import type { PrepareStreamRequest, PrepareStreamResponse, StreamingRequest } from '@homebridge/hap-nodejs';
import { HapCameraStreamDelegate } from '../src/accessories/HapCameraAccessory.ts';
import { SrtpContext } from '../src/hap/SrtpContext.ts';
import { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
import { dedicatedTalkbackUrl, discoverDedicatedTalkback, supportsDedicatedTalkback, verifyDedicatedTalkback } from '../src/audio/DedicatedTalkback.ts';
import { Go2RtcBackchannelClient, parseBackchannelTrackFromSdp } from '../src/audio/Go2RtcBackchannelClient.ts';
import { resolveCameraUiFfmpegPath, type OpusRtpTranscoderPort } from '../src/hksv3/OpusRtpTranscoder.ts';
import type { AacEldRtpTranscoderPort } from '../src/audio/AacEldRtpTranscoder.ts';
import { H264CameraStreamDelegate, type H264LiveFactory } from '../src/h264/H264CameraStreamDelegate.ts';
import { AacEldToOpusTalkbackTranscoder, CameraUiTalkbackSession } from '../src/h264/LiveRtpSession.ts';
import { LocalSecureVideoRtpDelegate, type MeasuredSecureVideoTier } from '../src/hksv3/LocalRtpDelegate.ts';
import { mockHost, temporary } from './helpers.ts';

async function waitUntil(predicate: () => boolean, timeoutMs = 1_500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs}ms waiting for test condition`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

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

test('probeBackchannel queues concurrently without colliding with video probes and detects recvonly tracks while ignoring sendonly camera audio', async () => {
  const t = await temporary();
  try {
    const host = mockHost(t.root);
    const adapter = new CameraUiAdapter(host.api, host.logger);
    const releaseVideo: Array<(value: ProbeStream) => void> = [];
    let inFlightBackchannel = 0;
    let maxConcurrentBackchannel = 0;
    const src = {
      _id: 's1',
      name: 'main',
      role: 'high-resolution',
      videoCodec: 'H264',
      probeStream: async (config: { video?: boolean; microphone?: boolean }) => {
        if (config.video) {
          return new Promise<ProbeStream>(resolve => { releaseVideo.push(resolve); });
        }
        inFlightBackchannel++;
        maxConcurrentBackchannel = Math.max(maxConcurrentBackchannel, inFlightBackchannel);
        await new Promise(resolve => setTimeout(resolve, 15));
        inFlightBackchannel--;
        return {
          sdp: '',
          video: [],
          audio: [
            { codec: 'MPEG4-GENERIC', ffmpegCodec: 'aac', direction: 'sendonly', properties: { sampleRate: 16_000, channels: 1, payloadType: 97 } },
            { codec: 'PCMA', ffmpegCodec: 'pcm_alaw', direction: 'recvonly', properties: { sampleRate: 8_000, channels: 1, payloadType: 8 } },
          ],
        } as unknown as ProbeStream;
      },
    };
    adapter.attach({ id: 'cam', name: 'lab', connected: true, sources: [src], streamSource: src, highResolutionSource: src } as never);
    const p1 = assert.rejects(adapter.probeVideoSource('cam', 's1', { timeoutMs: 100 }), /deadline/i);
    const p2 = assert.rejects(adapter.probeVideoSource('cam', 's1', { timeoutMs: 100 }), /deadline/i);
    const results = await Promise.all([
      adapter.probeBackchannel('cam', 's1', { refresh: true }),
      adapter.probeBackchannel('cam', 's1', { refresh: true }),
      adapter.probeBackchannel('cam', 's1', { refresh: true }),
    ]);
    assert.equal(maxConcurrentBackchannel, 1, 'concurrent backchannel probes must serialize in a FIFO queue');
    for (const res of results) {
      assert.deepEqual(res, { supported: true, codec: 'PCMA', disabled: false });
    }
    await Promise.all([p1, p2]);
    for (const finish of releaseVideo) finish({ sdp: '', video: [], audio: [] });
    await new Promise(resolve => setImmediate(resolve));
    adapter.clear();
  } finally {
    await t.close();
  }
});

test('H264 talkback decrypts AAC-ELD SRTP, transcodes to libopus for Camera.UI backchannel, ignores RTCP, and closes on stop', async () => {
  const videoOut = await udpReceiver();
  const audioOut = await udpReceiver();
  const urlCalls: unknown[] = [];
  let backchannelConfig: Record<string, unknown> | undefined;
  const sentAudioPackets: Buffer[] = [];
  let talkbackStopped = false;
  const talkbackSession = {
    onVideoRtp: new Events<RtpPacket>(),
    onAudioRtp: new Events<RtpPacket>(),
    onError: new Events<Error>(),
    onEnded: new Events<void>(),
    hasBackchannel: true,
    startStream: async () => undefined,
    startBackchannel: async (config: Record<string, unknown>) => { backchannelConfig = config; },
    sendAudioPacket: async (packet: Buffer) => { sentAudioPackets.push(Buffer.from(packet)); },
    stop: async () => { talkbackStopped = true; },
  } as unknown as RtpSession;
  const source = {
    backchannelDisabled: false,
    generateRTSPUrl: (opts: unknown) => { urlCalls.push(opts); return 'rtsp://127.0.0.1/h264'; },
    createRtpSession: () => talkbackSession,
  } as unknown as CameraDeviceSource;
  const inspection = {
    sourceId: 'h264-src',
    codec: { value: 'H264', provenance: 'PROBED' },
    width: { value: 1920, provenance: 'PROBED' },
    height: { value: 1080, provenance: 'PROBED' },
    fps: { value: 30, provenance: 'PROBED' },
  } as never;
  const factory: H264LiveFactory = (_input, _profile) => ({
    start: async () => undefined,
    close: async () => undefined,
  });
  const delegate = new H264CameraStreamDelegate(
    {} as CameraUiAdapter,
    'tapo-cam',
    { source, inspection, talkbackAvailable: true },
    () => undefined,
    { binary: '/unused', opus: true, aacLc: true, aacEld: true, h264VideoEncoder: 'libx264' },
    factory,
  );
  const controllerAudioKey = Buffer.alloc(16, 0x55);
  const controllerAudioSalt = Buffer.alloc(14, 0x66);
  const sender = createSocket('udp4');
  try {
    const prepared = await new Promise<PrepareStreamResponse>((resolve, reject) =>
      delegate.prepareStream({
        sessionID: 'h264-tb',
        sourceAddress: '127.0.0.1',
        targetAddress: '127.0.0.1',
        addressVersion: 'ipv4',
        video: { port: videoOut.port, srtpCryptoSuite: 0, srtp_key: Buffer.alloc(16), srtp_salt: Buffer.alloc(14) },
        audio: { port: audioOut.port, srtpCryptoSuite: 0, srtp_key: controllerAudioKey, srtp_salt: controllerAudioSalt },
      } as unknown as PrepareStreamRequest, (err, res) => (err ? reject(err) : resolve(res!))));

    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest({
      sessionID: 'h264-tb',
      type: 'start',
      video: { width: 1920, height: 1080, fps: 30, pt: 99, mtu: 1200, max_bit_rate: 2000 },
      audio: { codec: 'AAC-eld', channel: 1, sample_rate: 24, packet_time: 20, pt: 110, max_bit_rate: 24, bit_rate: 0 },
    } as unknown as StreamingRequest, err => (err ? reject(err) : resolve())));

    await waitUntil(() => !!backchannelConfig);
    assert.deepEqual(urlCalls[0], { video: true, audio: true, backchannel: false, gop: true });
    assert.ok(urlCalls.some(opts => JSON.stringify(opts) === JSON.stringify({ video: false, audio: false, backchannel: true, gop: false })));
    assert.ok(urlCalls.some(opts => JSON.stringify(opts) === JSON.stringify({ video: false, audio: 'pcma', backchannel: true, gop: false })));
    assert.ok(backchannelConfig);
    assert.equal(backchannelConfig.decoderCodec, 'libopus');
    assert.equal(backchannelConfig.payloadType, 111);
    assert.equal(backchannelConfig.clockRate, 48_000);
    assert.equal(backchannelConfig.channels, 1);
    assert.equal(backchannelConfig.fmtp, 'minptime=10;useinbandfec=1');

    const rtcpRr = Buffer.alloc(32); rtcpRr[0] = 0x81; rtcpRr[1] = 201;
    const clearAudioRtp = Buffer.alloc(24);
    clearAudioRtp[0] = 0x80;
    clearAudioRtp[1] = 110;
    clearAudioRtp.writeUInt16BE(1, 2);
    clearAudioRtp.writeUInt32BE(480, 4);
    clearAudioRtp.writeUInt32BE(0x11223344, 8);
    const encryptedAudioRtp = new SrtpContext(controllerAudioKey, controllerAudioSalt).protect(clearAudioRtp);
    const audioPort = (prepared.audio as { port: number }).port;
    await new Promise<void>((resolve, reject) => sender.send(rtcpRr, audioPort, '127.0.0.1', err => (err ? reject(err) : resolve())));
    await new Promise<void>((resolve, reject) => sender.send(encryptedAudioRtp, audioPort, '127.0.0.1', err => (err ? reject(err) : resolve())));
    await waitUntil(() => sentAudioPackets.length >= 1);

    assert.equal(sentAudioPackets.length, 1, 'RTCP RR must be ignored while decrypted AAC-ELD RTP reaches talkback');
    assert.deepEqual(sentAudioPackets[0], clearAudioRtp);

    await delegate.stopSession('h264-tb');
    assert.equal(talkbackStopped, true, 'stopping H264 stream must close CameraUiTalkbackSession');
  } finally {
    await delegate.stopSession('h264-tb').catch(() => undefined);
    sender.close(); videoOut.socket.close(); audioOut.socket.close();
  }
});

test('HKSV3 LocalSecureVideoRtpDelegate initializes Opus talkback fallback on the live RTP session, forwards incoming audio, and closes on stop', async () => {
  const videoOut = await udpReceiver();
  const audioOut = await udpReceiver();
  const urlCalls: unknown[] = [];
  let backchannelConfig: Record<string, unknown> | undefined;
  const sentAudioPackets: Buffer[] = [];
  let liveInputStopped = false;
  const liveInput = {
    onVideoRtp: new Events<RtpPacket>(),
    onAudioRtp: new Events<RtpPacket>(),
    onError: new Events<Error>(),
    onEnded: new Events<void>(),
    hasBackchannel: true,
    startStream: async () => undefined,
    startBackchannel: async (config: Record<string, unknown>) => { backchannelConfig = config; },
    sendAudioPacket: async (packet: Buffer) => { sentAudioPackets.push(Buffer.from(packet)); },
    stop: async () => { liveInputStopped = true; },
  } as unknown as RtpSession;
  const makeSource = () => ({
    _id: 'hevc-high',
    backchannelDisabled: false,
    generateRTSPUrl: (opts: unknown) => { urlCalls.push(opts); return 'rtsp://127.0.0.1/hevc'; },
    createRtpSession: () => liveInput,
  } as unknown as CameraDeviceSource);
  const source = makeSource();
  const host = { cameraSource: () => makeSource() } as unknown as CameraUiAdapter;
  const inspection = {
    sourceId: 'hevc-high',
    codec: { value: 'HEVC', provenance: 'PROBED' },
    width: { value: 3840, provenance: 'PROBED' },
    height: { value: 2160, provenance: 'PROBED' },
    fps: { value: 30, provenance: 'PROBED' },
    probeStatus: 'AVAILABLE',
  } as never;
  const tier: MeasuredSecureVideoTier = {
    identifier: 1, quality: 2, averageBitrateKbps: 4500, maxBitrateKbps: 5000,
    width: 3840, height: 2160, fps: 30, sourceId: 'hevc-high', source, inspection,
  };
  const transcoder: OpusRtpTranscoderPort = { start: async () => undefined, pushRtp: () => undefined, close: async () => undefined };
  const delegate = new LocalSecureVideoRtpDelegate(
    host, 'ring-hevc', [tier], 'hevc-high', () => undefined, () => transcoder, undefined, undefined, true,
  );
  const controllerAudioKey = Buffer.alloc(16, 0x77);
  const controllerAudioSalt = Buffer.alloc(14, 0x88);
  const sessionId = '5b289bb0-1122-4455-8899-aabbccddeeff';
  const sender = createSocket('udp4');
  try {
    const prepared = await delegate.prepareStream({
      sessionIdentifier: sessionId,
      sourceAddress: '127.0.0.1',
      targetAddress: '127.0.0.1',
      addressVersion: 'ipv4',
      controllerVideoPort: videoOut.port,
      controllerAudioPort: audioOut.port,
      video: { cryptoSuite: 0, masterKey: Buffer.alloc(16, 1), masterSalt: Buffer.alloc(14, 2) },
      audio: { cryptoSuite: 0, masterKey: Buffer.from(controllerAudioKey), masterSalt: Buffer.from(controllerAudioSalt) },
    });
    await delegate.startStream({ sessionIdentifier: sessionId, videoTier: 1, videoSSRC: 701, audioTier: 1, audioSSRC: 702 });
    await waitUntil(() => !!backchannelConfig);

    assert.ok(backchannelConfig);
    assert.equal(backchannelConfig.decoderCodec, 'libopus');
    assert.equal(backchannelConfig.payloadType, 111);
    assert.equal(backchannelConfig.clockRate, 48_000);
    assert.equal(backchannelConfig.fmtp, 'minptime=10;useinbandfec=1');
    const passedSrtp = backchannelConfig.srtp as { key: Buffer; salt: Buffer; suite: string };
    assert.deepEqual(passedSrtp.key, controllerAudioKey);
    assert.deepEqual(passedSrtp.salt, controllerAudioSalt);
    assert.equal(passedSrtp.suite, 'AES_CM_128_HMAC_SHA1_80');
    assert.ok(urlCalls.some(opts => JSON.stringify(opts) === JSON.stringify({ video: true, audio: 'pcma', backchannel: true, gop: true })));

    const rtcpRr = Buffer.alloc(32); rtcpRr[0] = 0x81; rtcpRr[1] = 201;
    const opusRtp = Buffer.alloc(40); opusRtp[0] = 0x80; opusRtp[1] = 111 | 0x80;
    await new Promise<void>((resolve, reject) => sender.send(rtcpRr, prepared.audioPort, '127.0.0.1', err => (err ? reject(err) : resolve())));
    await new Promise<void>((resolve, reject) => sender.send(opusRtp, prepared.audioPort, '127.0.0.1', err => (err ? reject(err) : resolve())));
    await waitUntil(() => sentAudioPackets.length >= 1);

    assert.equal(sentAudioPackets.length, 1, 'HKSV3 talkback must forward controller RTP audio and ignore RTCP');
    assert.deepEqual(sentAudioPackets[0], opusRtp);

    await delegate.stopStream(sessionId);
    assert.equal(liveInputStopped, true, 'stopping HKSV3 stream must close the live RTP session');
  } finally {
    await delegate.close().catch(() => undefined);
    sender.close(); videoOut.socket.close(); audioOut.socket.close();
  }
});

test('H264CameraStreamDelegate sets twoWayAudio=false when camera backchannel is unsupported', () => {
  const inspection = { sourceId: 's', codec: { value: 'H264', provenance: 'PROBED' }, width: { value: 1920, provenance: 'PROBED' },
    height: { value: 1080, provenance: 'PROBED' }, fps: { value: 30, provenance: 'PROBED' } } as never;
  const unsupported = new H264CameraStreamDelegate(
    {} as CameraUiAdapter, 'tapo-cam', { source: {} as CameraDeviceSource, inspection, talkbackAvailable: false },
    () => undefined, { binary: '/unused', opus: true, aacLc: true, aacEld: true, h264VideoEncoder: 'libx264' },
  );
  assert.equal(unsupported.options().audio?.twoWayAudio, false);
  const supported = new H264CameraStreamDelegate(
    {} as CameraUiAdapter, 'ring-cam', { source: {} as CameraDeviceSource, inspection, talkbackAvailable: true },
    () => undefined, { binary: '/unused', opus: true, aacLc: true, aacEld: true, h264VideoEncoder: 'libx264' },
  );
  assert.equal(supported.options().audio?.twoWayAudio, true);
});

test('Go2RtcBackchannelClient negotiates sendonly track over RTSP TCP and delivers interleaved RTP with rewritten payload type', async () => {
  const sdp = [
    'v=0', 'o=- 1 1 IN IP4 0.0.0.0', 's=go2rtc', 'c=IN IP4 0.0.0.0', 't=0 0',
    'm=video 0 RTP/AVP 96', 'a=rtpmap:96 H264/90000', 'a=recvonly', 'a=control:trackID=0',
    'm=audio 0 RTP/AVP 111', 'a=rtpmap:111 OPUS/48000/2', 'a=sendonly', 'a=control:trackID=2', '',
  ].join('\r\n');
  assert.deepEqual(parseBackchannelTrackFromSdp(sdp), {
    codec: 'opus', payloadType: 111, clockRate: 48_000, channels: 2, controlUri: 'trackID=2',
  });

  const received: { channel: number; pt: number; marker: boolean; seq: number; bytes: number }[] = [];
  let offeredSdp = sdp;
  let requiresBackchannelFlag = false;
  const server = net.createServer(sock => {
    sock.on('error', () => undefined);
    let buf: Buffer = Buffer.alloc(0);
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      while (buf.length > 0) {
        if (buf[0] === 0x24) {
          if (buf.length < 4) return;
          const len = buf.readUInt16BE(2);
          if (buf.length < 4 + len) return;
          const rtp = buf.subarray(4, 4 + len);
          received.push({
            channel: buf[1]!,
            pt: rtp[1]! & 0x7f,
            marker: (rtp[1]! & 0x80) !== 0,
            seq: rtp.readUInt16BE(2),
            bytes: len,
          });
          buf = buf.subarray(4 + len);
          continue;
        }
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const req = buf.subarray(0, idx).toString('utf8');
        buf = buf.subarray(idx + 4);
        const cseq = (/CSeq:\s*(\d+)/i.exec(req) || [])[1] ?? '1';
        const line0 = req.split(/\r?\n/)[0] ?? '';
        if (line0.startsWith('DESCRIBE')) {
          if (requiresBackchannelFlag && !line0.includes('backchannel=1')) {
            sock.write(`RTSP/1.0 404 Not Found\r\nCSeq: ${cseq}\r\n\r\n`);
            continue;
          }
          sock.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nContent-Type: application/sdp\r\nContent-Length: ${Buffer.byteLength(offeredSdp)}\r\n\r\n${offeredSdp}`);
        } else if (line0.startsWith('SETUP')) {
          sock.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nTransport: RTP/AVP/TCP;unicast;interleaved=4-5\r\nSession: ABC123;timeout=60\r\n\r\n`);
        } else if (line0.startsWith('PLAY') || line0.startsWith('TEARDOWN') || line0.startsWith('OPTIONS')) {
          sock.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nSession: ABC123\r\n\r\n`);
        }
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;

  const client = new Go2RtcBackchannelClient(`rtsp://127.0.0.1:${port}/ring_cam?backchannel=opus,pcma,pcmu`);
  try {
    const track = await client.start();
    assert.ok(track);
    assert.equal(track.payloadType, 111);
    assert.equal(client.interleavedRtpChannel, 4);

    // Send RTP carrying non-matching PT=97; client must rewrite PT to 111 while preserving marker & seq.
    const rtp = Buffer.alloc(16);
    rtp[0] = 0x80;
    rtp[1] = 0x80 | 97;
    rtp.writeUInt16BE(42, 2);
    rtp.writeUInt32BE(960, 4);
    rtp.writeUInt32BE(0xdeadbeef, 8);
    assert.equal(client.sendRtpPacket(rtp), true);

    await waitUntil(() => received.length >= 1);
    assert.deepEqual(received[0], { channel: 4, pt: 111, marker: true, seq: 42, bytes: 16 });
    await client.stop();

    const routes = JSON.stringify({ c120: `rtsp://127.0.0.1:${port}/c120_talk` });
    assert.equal(dedicatedTalkbackUrl('ring', routes), undefined);
    assert.throws(() => dedicatedTalkbackUrl('c120', '{"c120":"rtsp://192.0.2.2/c120"}'));
    const dedicatedRtspUrl = dedicatedTalkbackUrl('c120', routes)!;
    assert.equal(new URL(dedicatedRtspUrl).search, '?backchannel=1');
    offeredSdp = sdp.replace('a=sendonly', 'a=recvonly');
    assert.equal(await verifyDedicatedTalkback(dedicatedRtspUrl), false);
    offeredSdp = sdp;
    assert.equal(await verifyDedicatedTalkback(dedicatedRtspUrl), true);
    requiresBackchannelFlag = true;
    assert.equal(await discoverDedicatedTalkback(`rtsp://127.0.0.1:${port}/c120_talk?backchannel=opus,pcma,pcmu`), dedicatedRtspUrl);
    const wideband = sdp.replace('OPUS/48000/2', 'PCMA/16000/1');
    const widebandTrack = parseBackchannelTrackFromSdp(wideband, supportsDedicatedTalkback);
    assert.equal(widebandTrack?.clockRate, 16_000);
    const key = Buffer.alloc(16, 3);
    const salt = Buffer.alloc(14, 5);
    const tx = new SrtpContext(key, salt);
    const session = new CameraUiTalkbackSession({
      generateRTSPUrl: () => assert.fail('The camera video source must not be used for dedicated talkback'),
    } as unknown as CameraDeviceSource, () => undefined, { key, salt }, undefined, undefined, { dedicatedRtspUrl });
    try {
      await session.start(97, 24, 'OPUS');
      session.sendAudio(tx.protect(rtp));
      await waitUntil(() => received.length === 2);
      assert.deepEqual(received[1], received[0]);
    } finally {
      tx.close();
      await session.close();
    }
  } finally {
    await client.stop().catch(() => undefined);
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('dedicated PCMA talkback reports packet flow and aggregate audio level without retaining audio', async () => {
  const sdp = ['v=0', 'o=- 1 1 IN IP4 0.0.0.0', 's=go2rtc', 'c=IN IP4 0.0.0.0', 't=0 0',
    'm=audio 0 RTP/AVP 8', 'a=rtpmap:8 PCMA/8000/1', 'a=sendonly', 'a=control:trackID=1', ''].join('\r\n');
  const received: Buffer[] = [];
  const server = net.createServer(sock => {
    sock.on('error', () => undefined);
    let buf = Buffer.alloc(0);
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, Buffer.from(chunk)]);
      while (buf.length > 0) {
        if (buf[0] === 0x24) {
          if (buf.length < 4) return;
          const len = buf.readUInt16BE(2);
          if (buf.length < 4 + len) return;
          received.push(Buffer.from(buf.subarray(4, 4 + len)));
          buf = buf.subarray(4 + len);
          continue;
        }
        const end = buf.indexOf('\r\n\r\n');
        if (end === -1) return;
        const request = buf.subarray(0, end).toString('utf8');
        buf = buf.subarray(end + 4);
        const cseq = (/CSeq:\s*(\d+)/i.exec(request) || [])[1] ?? '1';
        const line = request.split(/\r?\n/u)[0] ?? '';
        if (line.startsWith('DESCRIBE')) {
          sock.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nContent-Type: application/sdp\r\nContent-Length: ${Buffer.byteLength(sdp)}\r\n\r\n${sdp}`);
        } else if (line.startsWith('SETUP')) {
          sock.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nTransport: RTP/AVP/TCP;unicast;interleaved=2-3\r\nSession: T1;timeout=60\r\n\r\n`);
        } else {
          sock.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nSession: T1\r\n\r\n`);
        }
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  const key = Buffer.alloc(16, 0x31), salt = Buffer.alloc(14, 0x52);
  const tx = new SrtpContext(key, salt);
  const pcma = Buffer.alloc(12 + 160);
  pcma[0] = 0x80; pcma[1] = 8; pcma.writeUInt16BE(3, 2); pcma.writeUInt32BE(160, 4); pcma.writeUInt32BE(0x12345678, 8);
  pcma.fill(0x80, 12);
  const transcoderFactory = (_pt: number, _rate: number, output: (packet: Buffer) => void) => ({
    start: async () => undefined,
    pushClearRtp: () => output(pcma),
    close: async () => undefined,
  });
  const session = new CameraUiTalkbackSession({
    generateRTSPUrl: () => assert.fail('Dedicated Tapo talkback must stay on its configured RTSP alias'),
  } as unknown as CameraDeviceSource, () => undefined, { key, salt }, undefined, transcoderFactory,
  { dedicatedRtspUrl: `rtsp://127.0.0.1:${port}/tapo_c402?backchannel=pcma` });
  try {
    await session.start(110, 24, 'AAC_ELD');
    const input = Buffer.alloc(16);
    input[0] = 0x80; input[1] = 110; input.writeUInt16BE(1, 2); input.writeUInt32BE(480, 4); input.writeUInt32BE(0xaabbccdd, 8);
    session.sendAudio(tx.protect(input));
    await waitUntil(() => received.length === 1);
    assert.equal(received[0]![1]! & 0x7f, 8);
    assert.match(session.diagnosticSummary(), /input=1 clear=1 converted=1 rtsp=1/u);
    assert.match(session.diagnosticSummary(), /codec=pcma/u);
    assert.match(session.diagnosticSummary(), /pcmaActivePackets=1/u);
    assert.match(session.diagnosticSummary(), /pcmaSamples=160/u);
  } finally {
    tx.close();
    await session.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('HKSV3 LocalSecureVideoRtpDelegate decrypts Opus SRTP and delivers cleartext RTP to go2rtc RTSP backchannel', async () => {
  const sdp = [
    'v=0', 'o=- 1 1 IN IP4 0.0.0.0', 's=go2rtc', 'c=IN IP4 0.0.0.0', 't=0 0',
    'm=audio 0 RTP/AVP 111', 'a=rtpmap:111 OPUS/48000/2', 'a=sendonly', 'a=control:trackID=1', '',
  ].join('\r\n');
  const deliveredPayloads: Buffer[] = [];
  const server = net.createServer(sock => {
    sock.on('error', () => undefined);
    let buf: Buffer = Buffer.alloc(0);
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      while (buf.length > 0) {
        if (buf[0] === 0x24) {
          if (buf.length < 4) return;
          const len = buf.readUInt16BE(2);
          if (buf.length < 4 + len) return;
          deliveredPayloads.push(Buffer.from(buf.subarray(4, 4 + len)));
          buf = buf.subarray(4 + len);
          continue;
        }
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const req = buf.subarray(0, idx).toString('utf8');
        buf = buf.subarray(idx + 4);
        const cseq = (/CSeq:\s*(\d+)/i.exec(req) || [])[1] ?? '1';
        const line0 = req.split(/\r?\n/)[0] ?? '';
        if (line0.startsWith('DESCRIBE')) {
          sock.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nContent-Type: application/sdp\r\nContent-Length: ${Buffer.byteLength(sdp)}\r\n\r\n${sdp}`);
        } else if (line0.startsWith('SETUP')) {
          sock.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nTransport: RTP/AVP/TCP;unicast;interleaved=2-3\r\nSession: S99;timeout=60\r\n\r\n`);
        } else {
          sock.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nSession: S99\r\n\r\n`);
        }
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;

  const videoOut = await udpReceiver();
  const audioOut = await udpReceiver();
  const sender = createSocket('udp4');
  let delegate: LocalSecureVideoRtpDelegate | undefined;
  try {
    const liveInput = {
      onVideoRtp: new Events<RtpPacket>(), onAudioRtp: new Events<RtpPacket>(), onError: new Events<Error>(), onEnded: new Events<void>(),
      hasBackchannel: true, startStream: async () => undefined, stop: async () => undefined,
    } as unknown as RtpSession;
    const makeSource = () => ({
      _id: 'hevc-high',
      backchannelDisabled: false,
      generateRTSPUrl: () => `rtsp://127.0.0.1:${port}/ring_cam?backchannel=opus,pcma,pcmu`,
      createRtpSession: () => liveInput,
    } as unknown as CameraDeviceSource);
    const source = makeSource();
    const host = { cameraSource: () => makeSource() } as unknown as CameraUiAdapter;
    const inspection = {
      sourceId: 'hevc-high', codec: { value: 'HEVC', provenance: 'PROBED' },
      width: { value: 1920, provenance: 'PROBED' }, height: { value: 1080, provenance: 'PROBED' }, fps: { value: 30, provenance: 'PROBED' }, probeStatus: 'AVAILABLE',
    } as never;
    const tier: MeasuredSecureVideoTier = {
      identifier: 1, quality: 2, averageBitrateKbps: 2000, maxBitrateKbps: 2500, width: 1920, height: 1080, fps: 30, sourceId: 'hevc-high', source, inspection,
    };
    const transcoder: OpusRtpTranscoderPort = { start: async () => undefined, pushRtp: () => undefined, close: async () => undefined };
    const stages: string[] = [];
    delegate = new LocalSecureVideoRtpDelegate(
      host, 'ring-hevc', [tier], 'hevc-high', stage => stages.push(stage), () => transcoder, undefined, undefined, true,
    );
    const key = Buffer.alloc(16, 0x22);
    const salt = Buffer.alloc(14, 0x33);
    const sessionId = '5b289bb0-1122-4455-8899-aabbccddeefa';
    const prepared = await delegate.prepareStream({
      sessionIdentifier: sessionId, sourceAddress: '127.0.0.1', targetAddress: '127.0.0.1', addressVersion: 'ipv4',
      controllerVideoPort: videoOut.port, controllerAudioPort: audioOut.port,
      video: { cryptoSuite: 0, masterKey: Buffer.alloc(16, 1), masterSalt: Buffer.alloc(14, 2) },
      audio: { cryptoSuite: 0, masterKey: Buffer.from(key), masterSalt: Buffer.from(salt) },
    });
    await delegate.startStream({ sessionIdentifier: sessionId, videoTier: 1, videoSSRC: 701, audioTier: 1, audioSSRC: 702 });
    await waitUntil(() => stages.some(s => s.startsWith('h264-talkback-backchannel-ready:')));

    const clearOpus = Buffer.alloc(32);
    clearOpus[0] = 0x80; clearOpus[1] = 0x80 | 111;
    clearOpus.writeUInt16BE(7, 2); clearOpus.writeUInt32BE(960, 4); clearOpus.writeUInt32BE(0x12345678, 8);
    Buffer.from([0xf8, 0xff, 0xfe, 0xaa]).copy(clearOpus, 12);
    const srtpOpus = new SrtpContext(key, salt).protect(clearOpus);
    await new Promise<void>((resolve, reject) => sender.send(srtpOpus, prepared.audioPort, '127.0.0.1', err => (err ? reject(err) : resolve())));
    await waitUntil(() => deliveredPayloads.length >= 1);

    assert.deepEqual(deliveredPayloads[0], clearOpus);
    await delegate.stopStream(sessionId);
  } finally {
    await delegate?.close().catch(() => undefined);
    sender.close(); videoOut.socket.close(); audioOut.socket.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('AacEldToOpusTalkbackTranscoder decodes 24 kHz 480-sample AAC-ELD RTP into 48 kHz Opus RTP', async context => {
  const ffmpeg = process.env.HK4K_FFMPEG ?? await resolveCameraUiFfmpegPath().catch(() => undefined);
  if (!ffmpeg || !existsSync(ffmpeg)) {
    context.skip('Set HK4K_FFMPEG to Camera.UI FFmpeg binary for AAC-ELD talkback integration test.');
    return;
  }
  // A system FFmpeg fallback is not necessarily Camera.UI's AAC-ELD build.
  // An explicitly supplied binary remains a strict integration requirement.
  if (!process.env.HK4K_FFMPEG) {
    const capabilities = spawnSync(ffmpeg, ['-hide_banner', '-h', 'encoder=libfdk_aac'], { encoding: 'utf8' });
    if (capabilities.status !== 0 || !`${capabilities.stdout}${capabilities.stderr}`.includes('frame_length')) {
      context.skip('System FFmpeg lacks the AAC-ELD frame_length option; provide Camera.UI FFmpeg through HK4K_FFMPEG.');
      return;
    }
  }
  const genUdp = createSocket('udp4');
  const genPackets: Buffer[] = [];
  let genStderr = '';
  try {
    await new Promise<void>(resolve => genUdp.bind(0, '127.0.0.1', resolve));
    const genPort = genUdp.address().port;
    genUdp.on('message', pkt => { if ((pkt[1]! & 0x7f) === 97) genPackets.push(Buffer.from(pkt)); });
    const gen = spawn(ffmpeg, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=24000:duration=0.6',
      '-ac', '1', '-ar', '24000', '-c:a', 'libfdk_aac', '-profile:a', 'aac_eld', '-frame_length', '480', '-b:a', '24k',
      '-flags', '+global_header', '-max_delay', '0', '-f', 'rtp', `rtp://127.0.0.1:${genPort}?rtcpport=${genPort}&pkt_size=200`,
    ]);
    gen.stdout?.resume();
    gen.stderr?.on('data', chunk => { genStderr += chunk.toString('utf8'); });
    await new Promise<void>((resolve, reject) => {
      gen.once('error', reject);
      gen.once('close', code => code === 0 ? setTimeout(resolve, 25) : reject(new Error(`ffmpeg exited ${code}: ${genStderr}`)));
    });
  } finally {
    try { genUdp.close(); } catch { /* ignore */ }
  }
  assert.ok(genPackets.length >= 1, `expected generated AAC-ELD RTP packets (stderr: ${genStderr})`);

  const opusOut: Buffer[] = [];
  const errors: Error[] = [];
  const transcoder = new AacEldToOpusTalkbackTranscoder(
    ffmpeg,
    110,
    24,
    pkt => opusOut.push(pkt),
    err => errors.push(err),
    { inputCodec: 'AAC_ELD', targetCodec: 'opus', targetPayloadType: 111 },
  );
  try {
    await transcoder.start();
    for (const pkt of genPackets) {
      const clear = Buffer.from(pkt);
      clear[1] = (clear[1]! & 0x80) | 110;
      transcoder.pushClearRtp(clear);
    }
    await waitUntil(() => opusOut.length >= 10, 3_000);
    assert.deepEqual(errors, []);
    assert.equal(opusOut[0]![1]! & 0x7f, 111);
  } finally {
    await transcoder.close();
  }
});
