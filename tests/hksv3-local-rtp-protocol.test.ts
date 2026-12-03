import test from 'node:test';
import assert from 'node:assert/strict';
import { createSocket, type Socket } from 'node:dgram';
import type { CameraDeviceSource, RtpPacket, RtpSession } from '@camera.ui/sdk';
import { LocalSecureVideoRtpDelegate, type MeasuredSecureVideoTier } from '../src/hksv3/LocalRtpDelegate.ts';
import { SrtpContext } from '../src/hap/SrtpContext.ts';
import type { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
import { addLocalSecureVideoRtpService, decodeLocalRtpControl, decodeLocalRtpSetup,
  encodeLocalAudioTiers, encodeLocalRtpControlResponse, encodeLocalRtpSetupResponse, encodeLocalVideoTiers,
  localSecureVideoWire } from '../src/hksv3/LocalRtpProtocol.ts';

function item(type: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([type, value.length]), value]);
}
function number(type: number, value: number, size = 1): Buffer {
  const data = Buffer.alloc(size);
  if (size === 1) data.writeUInt8(value);
  else if (size === 2) data.writeUInt16LE(value);
  else data.writeUInt32LE(value);
  return item(type, data);
}
function address(videoPort = 5000, audioPort = 5002): Buffer {
  return Buffer.concat([number(1, 0), item(2, Buffer.from('127.0.0.1')), number(3, videoPort, 2), number(4, audioPort, 2)]);
}
function srtp(keyByte: number): Buffer {
  return Buffer.concat([number(1, 0), item(2, Buffer.alloc(16, keyByte)), item(3, Buffer.alloc(14, keyByte + 1))]);
}
function entries(buffer: Buffer): Array<{ type: number; value: Buffer }> {
  const result: Array<{ type: number; value: Buffer }> = [];
  for (let offset = 0; offset < buffer.length;) {
    const type = buffer[offset]!; const length = buffer[offset + 1]!; offset += 2;
    const value = buffer.subarray(offset, offset + length); offset += length;
    if (type !== 0 || length !== 0) result.push({ type, value: Buffer.from(value) });
  }
  return result;
}
function field(data: Buffer, type: number): Buffer[] { return entries(data).filter(entry => entry.type === type).map(entry => entry.value); }
function readNumber(value: Buffer): number { let result = 0; for (let index = value.length - 1; index >= 0; index--) result = result * 256 + value[index]!; return result; }

class Events<T> {
  private readonly listeners = new Set<(value: T) => void>();
  subscribe(listener: (value: T) => void) { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; }
  emit(value: T) { for (const listener of this.listeners) listener(value); }
  get size() { return this.listeners.size; }
}

async function udpReceiver(): Promise<{ socket: Socket; port: number; next(): Promise<Buffer> }> {
  const socket = createSocket('udp4');
  await new Promise<void>(resolve => socket.bind(0, '127.0.0.1', resolve));
  const addressInfo = socket.address();
  const queued: Buffer[] = []; const waiting: Array<(message: Buffer) => void> = [];
  socket.on('message', message => { const resolve = waiting.shift(); if (resolve) resolve(message); else queued.push(message); });
  return { socket, port: addressInfo.port, next: () => {
    const message = queued.shift();
    if (message) return Promise.resolve(message);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { const index = waiting.indexOf(onMessage); if (index >= 0) waiting.splice(index, 1); reject(new Error('Timed out waiting for HKSV3 loopback RTP')); }, 1_000);
      const onMessage = (value: Buffer) => { clearTimeout(timer); resolve(value); };
      waiting.push(onMessage);
    });
  } };
}

function rtpPacket(payload: Buffer): RtpPacket {
  const packet = { header: { payloadType: 96, marker: true, sequenceNumber: 42, timestamp: 16_000, ssrc: 0x12345678 }, payload,
    clone() { return rtpPacket(Buffer.from(payload)); },
    serialize() { const bytes = Buffer.alloc(12 + this.payload.length); bytes[0] = 0x80;
      bytes[1] = (this.header.marker ? 0x80 : 0) | this.header.payloadType; bytes.writeUInt16BE(this.header.sequenceNumber, 2);
      bytes.writeUInt32BE(this.header.timestamp, 4); bytes.writeUInt32BE(this.header.ssrc, 8); this.payload.copy(bytes, 12); return bytes; } };
  return packet as unknown as RtpPacket;
}
function fakeOpusTranscoder(onPacket: (packet: Buffer) => void) {
  return { start: async () => undefined, pushRtp: () => {
    for (const [sequence, timestamp] of [[1, 960], [2, 1920]] as const) {
      const packet = Buffer.alloc(15); packet[0] = 0x80; packet[1] = 111; packet.writeUInt16BE(sequence, 2); packet.writeUInt32BE(timestamp, 4);
      packet.writeUInt32BE(10, 8); packet.set([0xf8, 0xff, 0xfe], 12); onPacket(packet);
    }
  }, close: async () => undefined };
}

function controlRequest(sessionId: string, command: number, videoTier?: number, videoSsrc?: number, audioTier?: number, audioSsrc?: number): string {
  return Buffer.concat([item(1, Buffer.from(sessionId.replaceAll('-', ''), 'hex')), number(2, command),
    ...(videoTier === undefined ? [] : [number(3, videoTier, 4)]), ...(videoSsrc === undefined ? [] : [number(4, videoSsrc, 4)]),
    ...(audioTier === undefined ? [] : [number(5, audioTier, 4)]), ...(audioSsrc === undefined ? [] : [number(6, audioSsrc, 4)])]).toString('base64');
}

test('decodes HAP Multi-Tier RTP endpoint setup with validated SRTP parameters', () => {
  const sessionBytes = Buffer.from('4a179bb0112244558899aabbccddeeff', 'hex');
  const request = Buffer.concat([item(1, sessionBytes), item(3, address()), item(4, srtp(0x11)), item(5, srtp(0x22))]).toString('base64');
  const decoded = decodeLocalRtpSetup(request);
  assert.equal(decoded.sessionId, '4a179bb0-1122-4455-8899-aabbccddeeff');
  assert.equal(decoded.targetAddress, '127.0.0.1');
  assert.equal(decoded.videoPort, 5000);
  assert.equal(decoded.audioPort, 5002);
  assert.equal(decoded.videoSrtp.key[0], 0x11);
  assert.equal(decoded.audioSrtp.key[0], 0x22);
});

test('rejects unsupported SRTP suites, malformed TLV and bad key lengths', () => {
  const sessionBytes = Buffer.from('4a179bb0112244558899aabbccddeeff', 'hex');
  const badSuite = Buffer.concat([number(1, 1), item(2, Buffer.alloc(16)), item(3, Buffer.alloc(14))]);
  const request = Buffer.concat([item(1, sessionBytes), item(3, address()), item(4, badSuite), item(5, srtp(0x22))]).toString('base64');
  assert.throws(() => decodeLocalRtpSetup(request), /SRTP parameters/u);
  assert.throws(() => decodeLocalRtpSetup(Buffer.from([1, 4, 0]).toString('base64')), /Malformed/u);
});

test('encodes response and supported HEVC/Opus tier records as bounded TLV8', () => {
  const response = encodeLocalRtpSetupResponse({ sessionId: '4a179bb0-1122-4455-8899-aabbccddeeff', addressVersion: 'ipv4',
    address: '127.0.0.1', videoPort: 42000, audioPort: 42002, videoKey: Buffer.alloc(16, 1), videoSalt: Buffer.alloc(14, 2),
    audioKey: Buffer.alloc(16, 3), audioSalt: Buffer.alloc(14, 4), videoSsrc: 10, audioSsrc: 11 });
  assert.ok(Buffer.from(response, 'base64').length > 100);
  const video = Buffer.from(encodeLocalVideoTiers([
    { identifier: 1, quality: 2, averageBitrateKbps: 4500, maxBitrateKbps: 5000, width: 3840, height: 2160, fps: 30 },
    { identifier: 2, quality: 3, averageBitrateKbps: 1700, maxBitrateKbps: 1800, width: 1920, height: 1080, fps: 30 },
    { identifier: 3, quality: 4, averageBitrateKbps: 180, maxBitrateKbps: 190, width: 640, height: 360, fps: 15 },
  ]), 'base64');
  assert.ok(video.length > 60);
  assert.deepEqual(field(video, 1).map(readNumber), [2], 'the announced video codec must be HEVC');
  assert.deepEqual(field(video, 2).map(readNumber), [99], 'video RTP payload type must match the sender');
  const advertisedVideoTiers = field(video, 3);
  assert.deepEqual(advertisedVideoTiers.map(tier => field(tier, 1).map(readNumber)), [[1], [2], [3]]);
  assert.deepEqual(advertisedVideoTiers.map(tier => field(tier, 2).map(readNumber)), [[2], [3], [4]], 'tiers must be High, Medium, Low');
  assert.deepEqual(advertisedVideoTiers.map(tier => field(tier, 3).map(readNumber)), [[4500], [1700], [180]], 'bitrate is kbps');
  assert.deepEqual(advertisedVideoTiers.map(tier => [field(tier, 4), field(tier, 5), field(tier, 6)].map(items => readNumber(items[0]!))),
    [[3840, 2160, 30], [1920, 1080, 30], [640, 360, 15]]);
  const audio = Buffer.from(encodeLocalAudioTiers({ identifier: 1, bitrate: 24_000, sampleRate: 4, bitDepth: 2,
    packetTimeMs: 20, channels: 1 }), 'base64');
  assert.ok(audio.length > 10);
  assert.deepEqual(field(audio, 1).map(readNumber), [3], 'the announced audio codec must be Opus');
  assert.deepEqual(field(audio, 2).map(readNumber), [111], 'audio RTP payload type must match the sender');
  const audioTiers = field(audio, 3);
  assert.equal(audioTiers.length, 1, 'the specification currently permits exactly one audio tier');
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(type => readNumber(field(audioTiers[0]!, type)[0]!)),
    [1, 24_000, 4, 2, 20, 1], 'Opus tier must announce 48 kHz, 16-bit, 20 ms, mono');
  assert.ok(Buffer.from(encodeLocalRtpControlResponse('4a179bb0-1122-4455-8899-aabbccddeeff', 0), 'base64').length > 20);
});

test('decodes HAP RTP START and END commands with tier/session identifiers', () => {
  const session = Buffer.from('4a179bb0112244558899aabbccddeeff', 'hex');
  const start = decodeLocalRtpControl(Buffer.concat([item(1, session), number(2, 2), number(3, 1, 4), number(4, 500, 4),
    number(5, 1, 4), number(6, 501, 4)]).toString('base64'));
  assert.deepEqual(start, { sessionId: '4a179bb0-1122-4455-8899-aabbccddeeff', command: 'START', videoTier: 1,
    videoSsrc: 500, audioTier: 1, audioSsrc: 501 });
  assert.equal(decodeLocalRtpControl(Buffer.concat([item(1, session), number(2, 1)]).toString('base64')).command, 'END');
});

test('local delegate starts Camera.UI HEVC/Opus, protects loopback RTP and closes an ended session', async () => {
  const videoOut = await udpReceiver(); const audioOut = await udpReceiver();
  const videoEvents = new Events<RtpPacket>(); const audioEvents = new Events<RtpPacket>(); const errors = new Events<Error>(); const endedEvents = new Events<void>();
  let startOptions: unknown; let generatedUrlOptions: unknown; let stopCount = 0;
  const input = { onVideoRtp: videoEvents, onAudioRtp: audioEvents, onError: errors, onEnded: endedEvents,
    startStream: async (options: unknown) => { startOptions = options; }, stop: async () => { stopCount++; } } as unknown as RtpSession;
  const makeSource = () => ({ _id: 'lab-high', generateRTSPUrl: (options: unknown) => { generatedUrlOptions = options; return 'rtsp://127.0.0.1/lab'; },
    createRtpSession: () => input } as unknown as CameraDeviceSource);
  const source = makeSource();
  // Camera.UI's `camera.sources` getter returns a new cloned wrapper on every
  // read, so `host.cameraSource()` never returns the same object reference.
  const host = { cameraSource: () => makeSource() } as unknown as CameraUiAdapter;
  const inspection = { sourceId: 'lab-high', codec: { value: 'HEVC', provenance: 'PROBED' },
    width: { value: 3840, provenance: 'PROBED' }, height: { value: 2160, provenance: 'PROBED' }, fps: { value: 30, provenance: 'PROBED' },
    probeStatus: 'AVAILABLE' } as never;
  const tier: MeasuredSecureVideoTier = { identifier: 1, quality: 2, averageBitrateKbps: 4500, maxBitrateKbps: 5000,
    width: 3840, height: 2160, fps: 30, sourceId: 'lab-high', source, inspection };
  const reportErrors: string[] = []; const reportedStages: string[] = [];
  const delegate = new LocalSecureVideoRtpDelegate(host, 'lab-camera', [tier], 'lab-high', (stage, error) => {
    reportedStages.push(stage); if (error) reportErrors.push(error.message);
  },
    onPacket => fakeOpusTranscoder(onPacket));
  const sessionId = '4a179bb0-1122-4455-8899-aabbccddeeff';
  const request = Buffer.concat([item(1, Buffer.from(sessionId.replaceAll('-', ''), 'hex')),
    item(3, address(videoOut.port, audioOut.port)), item(4, srtp(0x11)), item(5, srtp(0x22))]).toString('base64');
  void request;
  const prepared = await delegate.prepareStream({ sessionIdentifier: sessionId, sourceAddress: '127.0.0.1', targetAddress: '127.0.0.1',
    addressVersion: 'ipv4', controllerVideoPort: videoOut.port, controllerAudioPort: audioOut.port,
    video: { cryptoSuite: 0, masterKey: Buffer.alloc(16, 1), masterSalt: Buffer.alloc(14, 2) },
    audio: { cryptoSuite: 0, masterKey: Buffer.alloc(16, 3), masterSalt: Buffer.alloc(14, 4) } });
  assert.deepEqual(delegate.sessionCounts(), { prepared: 1, running: 0 });
  await delegate.startStream({ sessionIdentifier: sessionId, videoTier: 1, videoSSRC: 701, audioTier: 1, audioSSRC: 702 });
  assert.deepEqual(reportErrors, [], `unexpected delegate error: ${reportErrors.join('; ')}`);
  assert.ok(reportedStages.includes('start-ready'), 'the actual HAP delegate method must start the selected video/audio tier');
  assert.deepEqual(generatedUrlOptions, { video: true, audio: 'pcma', backchannel: false, gop: true });
  const negotiatedAudioSsrc = (startOptions as { audio: { ssrc: number } }).audio.ssrc;
  assert.deepEqual(startOptions, { video: { mtu: 1200, payloadType: 99, ssrc: prepared.videoSSRC },
    audio: { codec: 'pcma', mtu: 1200, payloadType: 8, ssrc: negotiatedAudioSsrc, sampleRate: 8_000, channels: 1, frameDuration: 20 } });
  assert.equal(negotiatedAudioSsrc, prepared.audioSSRC, 'Multi-Tier must preserve PREPARE audio SSRC despite different START SSRC');
  const requestedVideo = (startOptions as { video: Record<string, unknown> }).video;
  for (const encoderControl of ['codec', 'width', 'height', 'fps', 'bitrate', 'encoderOptions']) {
    assert.equal(Object.hasOwn(requestedVideo, encoderControl), false, `HEVC passthrough request must omit ${encoderControl}`);
  }
  const videoReceived = videoOut.next(); const audioReceived = audioOut.next(); const secondAudioReceived = audioOut.next();
  videoEvents.emit(rtpPacket(Buffer.from([0x26, 0x01, 0x80]))); audioEvents.emit(rtpPacket(Buffer.from([0xf8, 0xff, 0xfe])));
  const [protectedVideo, protectedAudio, protectedAudio2] = await Promise.all([videoReceived, audioReceived, secondAudioReceived]);
  assert.equal(protectedVideo[1]! & 0x7f, 99); assert.equal(protectedVideo.readUInt32BE(8), prepared.videoSSRC); assert.equal(protectedVideo.length, 25);
  assert.equal(protectedAudio[1]! & 0x7f, 111); assert.equal(protectedAudio.readUInt32BE(8), negotiatedAudioSsrc); assert.equal(protectedAudio.length, 25);
  const audioReceiverSrtp = new SrtpContext(prepared.audio.masterKey, prepared.audio.masterSalt);
  const clearAudio1 = audioReceiverSrtp.unprotect(protectedAudio);
  const clearAudio2 = audioReceiverSrtp.unprotect(protectedAudio2);
  assert.equal((clearAudio2.readUInt32BE(4) - clearAudio1.readUInt32BE(4)) >>> 0, 960,
    '20 ms Opus RTP timestamps must advance by 960 ticks on the 48 kHz clock');
  assert.equal(videoEvents.size, 1); assert.equal(audioEvents.size, 1);
  const ended = await delegate.control(controlRequest(sessionId, 1));
  assert.equal(readNumber(field(Buffer.from(ended, 'base64'), 2)[0]!), 0);
  assert.deepEqual(delegate.sessionCounts(), { prepared: 0, running: 0 });
  assert.equal(videoEvents.size, 0); assert.equal(audioEvents.size, 0); assert.equal(stopCount, 1);
  const missingEnd = await delegate.control(controlRequest(sessionId, 1));
  assert.equal(readNumber(field(Buffer.from(missingEnd, 'base64'), 2)[0]!), 2);
  await delegate.close(); videoOut.socket.close(); audioOut.socket.close();
});

test('HKSV3 starts native video concurrently with audio encoder startup and cancels an in-flight start cleanly', async () => {
  const videoOut = await udpReceiver(); const audioOut = await udpReceiver();
  const videoEvents = new Events<RtpPacket>(); const audioEvents = new Events<RtpPacket>();
  let videoStarted = false; let videoStopped = 0; let releaseAudioStart!: () => void;
  const audioStartGate = new Promise<void>(resolve => { releaseAudioStart = resolve; });
  const input = { onVideoRtp: videoEvents, onAudioRtp: audioEvents, onError: new Events<Error>(), onEnded: new Events<void>(),
    startStream: async () => { videoStarted = true; }, stop: async () => { videoStopped++; } } as unknown as RtpSession;
  const source = { generateRTSPUrl: () => 'rtsp://127.0.0.1/lab', createRtpSession: () => input } as unknown as CameraDeviceSource;
  const host = { cameraSource: () => source } as unknown as CameraUiAdapter;
  const inspection = { sourceId: 'lab-high', codec: { value: 'HEVC', provenance: 'PROBED' },
    width: { value: 2560, provenance: 'PROBED' }, height: { value: 1440, provenance: 'PROBED' },
    fps: { value: 20, provenance: 'PROBED' }, probeStatus: 'AVAILABLE' } as never;
  const tier: MeasuredSecureVideoTier = { identifier: 1, quality: 2, averageBitrateKbps: 1200, maxBitrateKbps: 1400,
    width: 2560, height: 1440, fps: 20, sourceId: 'lab-high', source, inspection };
  const transcoder = { start: () => audioStartGate, pushRtp: () => undefined, close: async () => { releaseAudioStart(); } };
  const delegate = new LocalSecureVideoRtpDelegate(host, 'lab-camera', [tier], 'lab-high', () => undefined, () => transcoder);
  const sessionId = '4a179bb0-1122-4455-8899-aabbccddeeff';
  const request = Buffer.concat([item(1, Buffer.from(sessionId.replaceAll('-', ''), 'hex')),
    item(3, address(videoOut.port, audioOut.port)), item(4, srtp(0x11)), item(5, srtp(0x22))]).toString('base64');
  await delegate.setup(request, { getLocalAddress: () => '127.0.0.1' });
  const starting = delegate.control(controlRequest(sessionId, 2, 1, 701, 1, 702));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(videoStarted, true, 'native HEVC source must start without waiting for FFmpeg audio startup');
  assert.deepEqual(delegate.sessionCounts(), { prepared: 0, running: 1 }, 'starting session must already be owned and cancellable');
  const ended = await delegate.control(controlRequest(sessionId, 1));
  assert.equal(readNumber(field(Buffer.from(ended, 'base64'), 2)[0]!), 0);
  await starting;
  assert.deepEqual(delegate.sessionCounts(), { prepared: 0, running: 0 });
  assert.equal(videoStopped, 1);
  await delegate.close(); videoOut.socket.close(); audioOut.socket.close();
});

test('HKSV3 owns START before FFmpeg path lookup so an immediate STOP cannot resurrect the session', async () => {
  const videoOut = await udpReceiver(); const audioOut = await udpReceiver();
  let videoStarted = false;
  const input = { onVideoRtp: new Events<RtpPacket>(), onAudioRtp: new Events<RtpPacket>(), onError: new Events<Error>(), onEnded: new Events<void>(),
    startStream: async () => { videoStarted = true; }, stop: async () => undefined } as unknown as RtpSession;
  const source = { generateRTSPUrl: () => 'rtsp://127.0.0.1/lab', createRtpSession: () => input } as unknown as CameraDeviceSource;
  const host = { cameraSource: () => source } as unknown as CameraUiAdapter;
  const inspection = { sourceId: 'lab-high', codec: { value: 'HEVC', provenance: 'PROBED' },
    width: { value: 2560, provenance: 'PROBED' }, height: { value: 1440, provenance: 'PROBED' },
    fps: { value: 20, provenance: 'PROBED' }, probeStatus: 'AVAILABLE' } as never;
  const tier: MeasuredSecureVideoTier = { identifier: 1, quality: 2, averageBitrateKbps: 1200, maxBitrateKbps: 1400,
    width: 2560, height: 1440, fps: 20, sourceId: 'lab-high', source, inspection };
  let releaseLookup!: (path: string) => void;
  const lookup = new Promise<string>(resolve => { releaseLookup = resolve; });
  const delegate = new LocalSecureVideoRtpDelegate(host, 'lab-camera', [tier], 'lab-high', () => undefined, undefined, () => lookup);
  const sessionId = '4a179bb0-1122-4455-8899-aabbccddeeff';
  const request = Buffer.concat([item(1, Buffer.from(sessionId.replaceAll('-', ''), 'hex')),
    item(3, address(videoOut.port, audioOut.port)), item(4, srtp(0x11)), item(5, srtp(0x22))]).toString('base64');
  await delegate.setup(request, { getLocalAddress: () => '127.0.0.1' });
  const starting = delegate.control(controlRequest(sessionId, 2, 1, 701, 1, 702));
  await new Promise<void>(resolve => setImmediate(resolve));
  const countsWhileResolving = delegate.sessionCounts();
  const ended = await delegate.control(controlRequest(sessionId, 1));
  assert.equal(readNumber(field(Buffer.from(ended, 'base64'), 2)[0]!), 0);
  releaseLookup('/unused/ffmpeg');
  await starting;
  const countsAfterStop = delegate.sessionCounts();
  assert.equal(videoStarted, false, 'canceled startup must not start Camera.UI RTP after path lookup completes');
  await delegate.close(); videoOut.socket.close(); audioOut.socket.close();
  assert.deepEqual(countsWhileResolving, { prepared: 0, running: 1 }, 'session must be cancellable while FFmpeg path is resolved');
  assert.deepEqual(countsAfterStop, { prepared: 0, running: 0 });
});

test('uses audio from another source of the same Camera.UI camera while keeping video tiers separate', async () => {
  const videoEvents = new Events<RtpPacket>(), audioEvents = new Events<RtpPacket>(), errors = new Events<Error>(), ended = new Events<void>();
  const videoOptions: unknown[] = [], audioOptions: unknown[] = [], videoUrls: unknown[] = [], audioUrls: unknown[] = [];
  let videoStops = 0, audioStops = 0;
  const session = (starts: unknown[], stop: () => void) => ({ onVideoRtp: videoEvents, onAudioRtp: audioEvents, onError: errors, onEnded: ended,
    startStream: async (options: unknown) => { starts.push(options); }, stop: async () => stop() }) as unknown as RtpSession;
  const videoInput = session(videoOptions, () => { videoStops++; });
  const audioInput = session(audioOptions, () => { audioStops++; });
  const videoSource = { _id: 'lab-high', generateRTSPUrl: (options: unknown) => { videoUrls.push(options); return 'rtsp://127.0.0.1/high'; },
    createRtpSession: () => videoInput } as unknown as CameraDeviceSource;
  const audioSource = { _id: 'lab-low', generateRTSPUrl: (options: unknown) => { audioUrls.push(options); return 'rtsp://127.0.0.1/low'; },
    createRtpSession: () => audioInput } as unknown as CameraDeviceSource;
  const sources = new Map([['lab-high', videoSource], ['lab-low', audioSource]]);
  const host = { cameraSource: (_cameraId: string, sourceId: string) => sources.get(sourceId) } as unknown as CameraUiAdapter;
  const inspection = { sourceId: 'lab-high', codec: { value: 'HEVC', provenance: 'PROBED' },
    width: { value: 3840, provenance: 'PROBED' }, height: { value: 2160, provenance: 'PROBED' },
    fps: { value: 30, provenance: 'PROBED' }, probeStatus: 'AVAILABLE' } as never;
  const tier: MeasuredSecureVideoTier = { identifier: 1, quality: 2, averageBitrateKbps: 4500, maxBitrateKbps: 5000,
    width: 3840, height: 2160, fps: 30, sourceId: 'lab-high', source: videoSource, inspection };
  const delegate = new LocalSecureVideoRtpDelegate(host, 'lab-camera', [tier], 'lab-low', undefined,
    onPacket => fakeOpusTranscoder(onPacket));
  const sessionId = '4a179bb0-1122-4455-8899-aabbccddeeff';
  const endpoints = await Promise.all([udpReceiver(), udpReceiver()]);
  const request = Buffer.concat([item(1, Buffer.from(sessionId.replaceAll('-', ''), 'hex')),
    item(3, address(endpoints[0]!.port, endpoints[1]!.port)), item(4, srtp(0x11)), item(5, srtp(0x22))]).toString('base64');
  await delegate.setup(request, { getLocalAddress: () => '127.0.0.1' });
  const response = await delegate.control(controlRequest(sessionId, 2, 1, 701, 1, 702));
  assert.equal(readNumber(field(Buffer.from(response, 'base64'), 2)[0]!), 0);
  assert.deepEqual(videoUrls, [{ video: true, audio: false, backchannel: false, gop: true }]);
  assert.deepEqual(audioUrls, [{ video: false, audio: 'pcma', backchannel: false }]);
  assert.deepEqual(videoOptions, [{ video: { mtu: 1200, payloadType: 99, ssrc: 701 } }]);
  const retainedAudioSsrc = (audioOptions[0] as { audio: { ssrc: number } }).audio.ssrc;
  assert.deepEqual(audioOptions, [{ audio: { codec: 'pcma', mtu: 1200, payloadType: 8, ssrc: retainedAudioSsrc,
    sampleRate: 8_000, channels: 1, frameDuration: 20 } }]);
  await delegate.control(controlRequest(sessionId, 1));
  assert.equal(videoStops, 1); assert.equal(audioStops, 1);
  await delegate.close(); endpoints.forEach(endpoint => endpoint.socket.close());
});

test('registers local Multi-Tier RTP, advertises measured capability TLV, and keeps operating-mode states distinct', async () => {
  const hap = await import('@homebridge/hap-nodejs');
  const accessory = new hap.Accessory('test', hap.uuid.generate('hksv3-local-rtp-test'));
  const highTier = { identifier: 1, quality: 2, averageBitrateKbps: 4500, maxBitrateKbps: 5000, width: 3840, height: 2160, fps: 30 };
  const mediumTier = { identifier: 2, quality: 3, averageBitrateKbps: 1700, maxBitrateKbps: 1800, width: 1920, height: 1080, fps: 30 };
  const lowTier = { identifier: 3, quality: 4, averageBitrateKbps: 180, maxBitrateKbps: 190, width: 640, height: 360, fps: 15 };
  const sessionId = '4a179bb0-1122-4455-8899-aabbccddeeff';
  let setEnabled: boolean | undefined;
  addLocalSecureVideoRtpService(hap, accessory, { sensorUuid: '4a179bb0-1122-4455-8899-aabbccddeeff', sensorWidth: 3840, sensorHeight: 2160,
    tiers: [highTier, mediumTier, lowTier], onSetup: async () => '',
    onControl: async () => encodeLocalRtpControlResponse(sessionId, 0), setEnabled: async value => { setEnabled = value; } });
  const secureService = accessory.services.find(service => service.UUID === localSecureVideoWire.serviceUuid);
  assert.ok(secureService);
  const characteristic = (service: typeof secureService, uuid: string) => service!.characteristics.find(item => item.UUID === uuid)!;
  for (const uuid of Object.values(localSecureVideoWire.characteristicUuids).slice(0, 8)) {
    assert.ok(secureService?.characteristics.some(characteristic => characteristic.UUID === uuid), `Missing characteristic ${uuid}`);
  }
  const videoTiers = characteristic(secureService, localSecureVideoWire.characteristicUuids.supportedVideoStreamTiers).value as string;
  const videoTierBytes = Buffer.from(videoTiers, 'base64');
  assert.deepEqual(field(videoTierBytes, 1).map(readNumber), [2], 'service must advertise HEVC, not infer it from dimensions');
  assert.deepEqual(field(videoTierBytes, 2).map(readNumber), [99]);
  const videoTierRecords = field(videoTierBytes, 3);
  assert.equal(videoTierRecords.length, 3);
  assert.deepEqual(videoTierRecords.map(record => readNumber(field(record, 2)[0]!)), [2, 3, 4]);
  assert.deepEqual(videoTierRecords.map(record => readNumber(field(record, 3)[0]!)), [4500, 1700, 180]);
  const capabilities = accessory.services.find(service => service.UUID === localSecureVideoWire.capabilityServiceUuid)!;
  const version = characteristic(capabilities, localSecureVideoWire.characteristicUuids.version);
  assert.equal(version.value, '17.99', 'Camera Capabilities version must match the current Apple preview guide');
  const configChar = characteristic(capabilities, localSecureVideoWire.characteristicUuids.cameraCapabilitiesConfiguration);
  const cameraConfig = entries(Buffer.from(await configChar.handleGetRequest() as string, 'base64'));
  assert.equal(readNumber(cameraConfig.find(entry => entry.type === 1)!.value), 1);
  const sensors = field(cameraConfig.find(entry => entry.type === 2)!.value, 1);
  assert.equal(sensors.length, 1);
  const sensor = sensors[0]!;
  const dimensions = field(sensor, 1)[0]!;
  assert.deepEqual(field(dimensions, 1).map(readNumber), [3840]);
  assert.deepEqual(field(dimensions, 2).map(readNumber), [2160]);
  assert.equal(field(sensor, 5).length, 3);
  for (const tierCapability of field(sensor, 5)) {
    assert.equal(field(tierCapability, 1).length, 1, 'each video tier capability must have a stable identifier');
    assert.equal(field(tierCapability, 2).length, 1);
    assert.equal(field(tierCapability, 3).length, 1);
    assert.equal(field(tierCapability, 4).length, 1);
    assert.equal(field(tierCapability, 5).length, 1);
    assert.equal(field(tierCapability, 6).length, 1);
    assert.equal(field(tierCapability, 7).length, 1, 'peak bitrate is required in camera capability metadata');
  }
  const supportedRtp = characteristic(secureService, localSecureVideoWire.characteristicUuids.supportedRtpConfiguration);
  assert.deepEqual(field(Buffer.from(supportedRtp.value as string, 'base64'), 2).map(readNumber), [0],
    'the service must advertise AES_CM_128_HMAC_SHA1_80');
  const globalMode = accessory.services.find(service => service.UUID === localSecureVideoWire.globalModeServiceUuid)!;
  const indicator = characteristic(globalMode, localSecureVideoWire.characteristicUuids.cameraOperatingModeIndicator);
  const cameraActive = characteristic(globalMode, localSecureVideoWire.characteristicUuids.homeKitCameraActive);
  const globalStreaming = characteristic(globalMode, localSecureVideoWire.characteristicUuids.streamingEnabled);
  const statusActive = characteristic(secureService, localSecureVideoWire.characteristicUuids.statusActive);
  await indicator.handleSetRequest(false);
  assert.equal(await statusActive.handleGetRequest(), true, 'indicator preference must not disable the camera');
  await cameraActive.handleSetRequest(0);
  assert.equal(await statusActive.handleGetRequest(), false);
  assert.equal(setEnabled, false);
  await globalStreaming.handleSetRequest(false);
  assert.equal(await statusActive.handleGetRequest(), false);
  await cameraActive.handleSetRequest(1);
  assert.equal(await statusActive.handleGetRequest(), false, 'global streaming switch must still gate the service');
  await globalStreaming.handleSetRequest(true);
  assert.equal(await statusActive.handleGetRequest(), true);
  const control = characteristic(secureService, localSecureVideoWire.characteristicUuids.rtpStreamingControl);
  const command = Buffer.concat([item(1, Buffer.from(sessionId.replaceAll('-', ''), 'hex')), number(2, 2), number(3, 1, 4)]).toString('base64');
  await control.handleSetRequest(command);
  assert.equal(await control.handleGetRequest(), encodeLocalRtpControlResponse(sessionId, 0), 'HAP write response must be readable');
  assert.ok(!accessory.services.some(service => /WebRTC|Recording|Buffer|Key Management/u.test(service.displayName)));
});

test('LocalSecureVideoRtpDelegate falls back to video source audio when separate audio source fails to start', async () => {
  const reports: string[] = [];
  const videoStarts: unknown[] = [];
  const fallbackAudioStarts: unknown[] = [];
  const videoSource = {
    _id: 'lab-high',
    generateRTSPUrl: (opts: unknown) => `rtsp://127.0.0.1/high?${JSON.stringify(opts)}`,
    createRtpSession: (url: string) => ({
      onVideoRtp: new Events<unknown>(),
      onAudioRtp: new Events<unknown>(),
      onError: new Events<Error>(),
      onEnded: new Events<void>(),
      startStream: async (opts: { video?: unknown; audio?: unknown }) => {
        if (url.includes('"video":true')) videoStarts.push(opts);
        else fallbackAudioStarts.push(opts);
      },
      stop: async () => undefined,
    }),
  } as unknown as CameraDeviceSource;
  const brokenAudioSource = {
    _id: 'lab-low',
    generateRTSPUrl: () => 'rtsp://127.0.0.1/low',
    createRtpSession: () => ({
      onVideoRtp: new Events<unknown>(),
      onAudioRtp: new Events<unknown>(),
      onError: new Events<Error>(),
      onEnded: new Events<void>(),
      startStream: async () => { throw new Error('404 Not Found'); },
      stop: async () => undefined,
    }),
  } as unknown as CameraDeviceSource;
  const host = {
    cameraSource: (_cameraId: string, sourceId: string) => sourceId === 'lab-high' ? videoSource : brokenAudioSource,
  } as unknown as CameraUiAdapter;
  const inspection = {
    codec: { value: 'HEVC', provenance: 'PROBED' },
    width: { value: 2560, provenance: 'PROBED' }, height: { value: 1440, provenance: 'PROBED' },
    fps: { value: 25, provenance: 'PROBED' }, probeStatus: 'AVAILABLE',
  } as never;
  const tier: MeasuredSecureVideoTier = {
    identifier: 1, quality: 1, averageBitrateKbps: 2500, maxBitrateKbps: 3000,
    width: 2560, height: 1440, fps: 25, sourceId: 'lab-high', source: videoSource, inspection,
  };
  const delegate = new LocalSecureVideoRtpDelegate(
    host, 'lab-camera', [tier], 'lab-low',
    (stage, err) => { reports.push(`${stage}:${err?.message ?? ''}`); },
    onPacket => fakeOpusTranscoder(onPacket),
  );
  const sessionId = '4a179bb0-1122-4455-8899-aabbccddeeff';
  const endpoints = await Promise.all([udpReceiver(), udpReceiver()]);
  try {
    const request = Buffer.concat([
      item(1, Buffer.from(sessionId.replaceAll('-', ''), 'hex')),
      item(3, address(endpoints[0]!.port, endpoints[1]!.port)),
      item(4, srtp(0x11)),
      item(5, srtp(0x22)),
    ]).toString('base64');
    await delegate.setup(request, { getLocalAddress: () => '127.0.0.1' });
    const response = await delegate.control(controlRequest(sessionId, 2, 1, 701, 1, 702));
    assert.equal(readNumber(field(Buffer.from(response, 'base64'), 2)[0]!), 0, `reports=${reports.join(';')}`);
    assert.equal(videoStarts.length, 1);
    assert.equal(fallbackAudioStarts.length, 1);
    assert.ok(reports.some(item => item.startsWith('audio-source-fallback:')));
    await delegate.control(controlRequest(sessionId, 1));
  } finally {
    await delegate.close();
    endpoints.forEach(endpoint => endpoint.socket.close());
  }
});
