import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { createHmac } from 'node:crypto';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import type { PrepareStreamRequest, PrepareStreamResponse, StreamingRequest } from '@homebridge/hap-nodejs';
import type { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
import { H264CameraStreamDelegate, h264AudioRtpClockRate, type H264LiveFactory } from '../src/h264/H264CameraStreamDelegate.ts';
import { deriveSrtpSessionKeys, SrtpContext } from '../src/hap/SrtpContext.ts';
import { safeError } from '../src/h264/AudioRuntime.ts';
import { CameraUiNativeH264LiveSession } from '../src/h264/LiveRtpSession.ts';
import { h264LiveAudioCodec } from '../src/h264/LiveAudioPolicy.ts';

function packet(ssrc: number, pt: number, timestamp: number): Buffer {
  const data = Buffer.alloc(16); data[0] = 0x80; data[1] = pt | 0x80; data.writeUInt16BE(1, 2); data.writeUInt32BE(timestamp, 4); data.writeUInt32BE(ssrc, 8); data.set([1, 2, 3, 4], 12); return data;
}
async function receiver() {
  const socket = createSocket('udp4'); const packets: Buffer[] = [];
  socket.on('message', data => packets.push(data));
  await new Promise<void>(resolve => socket.bind(0, '127.0.0.1', resolve));
  const address = socket.address(); if (typeof address === 'string') throw new Error('Invalid receiver');
  return { socket, port: address.port, packets };
}
const inspection = { sourceId: 'local-test', codec: { value: 'H264', provenance: 'PROBED' },
  width: { value: 1920, provenance: 'PROBED' }, height: { value: 1080, provenance: 'PROBED' }, fps: { value: 30, provenance: 'PROBED' } } as never;
const runtime = { binary: '/unused-test-ffmpeg', opus: true, aacLc: true, aacEld: false, h264VideoEncoder: 'h264_videotoolbox' as const };
const start = { sessionID: 'h264-session', type: 'start', video: { width: 1920, height: 1080, mtu: 1200, pt: 99 },
  audio: { codec: 'OPUS', channel: 1, packet_time: 20, sample_rate: 24, pt: 110, max_bit_rate: 32, bit_rate: 0 } } as unknown as StreamingRequest;

test('H264 HAP negotiates native-source audio, caps bitrate, uses PREPARE keys/SSRC and sends authenticated SRTCP', async () => {
  const video = await receiver(), audio = await receiver(); let stopped = 0; let options: unknown;
  const source = { generateRTSPUrl: (value: unknown) => { options = value; return 'rtsp://127.0.0.1/test'; } } as CameraDeviceSource;
  const factory: H264LiveFactory = (_input, profile, sendVideo, sendAudio) => {
    assert.equal(profile.bitrateKbps, 32); assert.equal(profile.sampleRate, 24);
    return { start: async () => { sendVideo(packet(profile.videoSsrc, profile.videoPt, 9000)); sendAudio(packet(profile.audioSsrc, profile.audioPt, 4800)); }, close: async () => { stopped++; } };
  };
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'test', { source, inspection }, () => undefined, runtime, factory);
  try {
    assert.equal(delegate.options().audio?.codecs.length, 1, 'AAC-ELD must not be advertised without a verified encoder');
    const prepared = await new Promise<PrepareStreamResponse>((resolve, reject) => delegate.prepareStream({ sessionID: 'h264-session',
      sourceAddress: '127.0.0.1', targetAddress: '127.0.0.1', addressVersion: 'ipv4',
      video: { port: video.port, srtpCryptoSuite: 0 }, audio: { port: audio.port, srtpCryptoSuite: 0 } } as PrepareStreamRequest,
    (error, result) => error ? reject(error) : resolve(result!)));
    assert.ok(prepared.audio && 'ssrc' in prepared.audio); assert.ok('ssrc' in prepared.video);
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(start, error => error ? reject(error) : resolve()));
    assert.deepEqual(options, { video: true, audio: true, backchannel: false, gop: true });
    await new Promise(resolve => setTimeout(resolve, 1150));
    assert.equal(audio.packets[0]!.readUInt32BE(8), prepared.audio.ssrc);
    assert.equal(video.packets[0]!.readUInt32BE(8), prepared.video.ssrc);
    assert.equal(audio.packets[0]![1]! & 127, 110);
    assert.ok(prepared.audio.srtp_key && prepared.audio.srtp_salt);
    const keys = deriveSrtpSessionKeys(prepared.audio.srtp_key, prepared.audio.srtp_salt);
    const srtp = audio.packets[0]!;
    const expected = createHmac('sha1', keys.authenticationKey).update(srtp.subarray(0, -10)).update(Buffer.alloc(4)).digest().subarray(0, 10);
    assert.deepEqual(srtp.subarray(-10), expected); assert.notDeepEqual(srtp.subarray(12, 16), Buffer.from([1, 2, 3, 4]));
    const report = audio.packets.find(data => data[1] === 200); assert.ok(report);
    const tag = createHmac('sha1', keys.srtcpAuthenticationKey).update(report.subarray(0, -10)).digest().subarray(0, 10);
    assert.deepEqual(report.subarray(-10), tag); assert.equal(report.readUInt32BE(4), prepared.audio.ssrc);
    await delegate.stopSession('h264-session'); await delegate.stopSession('h264-session'); assert.equal(stopped, 1);
  } finally { await delegate.close(); video.socket.close(); audio.socket.close(); }
});

test('live H.264 audio policy preserves Ring Opus, prefers AAC-ELD, and falls back to Opus when unavailable', () => {
  assert.equal(h264LiveAudioCodec('Ring Lavandería', {} as CameraDeviceSource), 'OPUS');
  assert.equal(h264LiveAudioCodec('Patio', { _id: 'cui_ring_patio_p2p' } as unknown as CameraDeviceSource), 'OPUS');
  assert.equal(h264LiveAudioCodec('Tapo C120', { _id: 'tapo_c120' } as unknown as CameraDeviceSource), 'AAC_ELD');
  assert.equal(h264LiveAudioCodec('Tapo C120', { _id: 'tapo_c120' } as unknown as CameraDeviceSource, false), 'OPUS');
  assert.equal(h264LiveAudioCodec('Wyze', { name: 'Wyze Cam v3' } as unknown as CameraDeviceSource), 'AAC_ELD');
});

test('H264 fallback Opus uses the RFC 7587 48 kHz RTP clock while Ring retains its validated clock', () => {
  assert.equal(h264AudioRtpClockRate({ source: {} as CameraDeviceSource, inspection }, 'OPUS', 24), 24_000);
  assert.equal(h264AudioRtpClockRate({ source: {} as CameraDeviceSource, inspection, liveAudioRtpClockRate: 48_000 }, 'OPUS', 24), 48_000);
  assert.equal(h264AudioRtpClockRate({ source: {} as CameraDeviceSource, inspection }, 'AAC_ELD', 24), 24_000);
});

test('H264 AAC-ELD policy prefers AAC-ELD and retains Opus for controllers with a cached profile', () => {
  const source = {} as CameraDeviceSource;
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'aac-eld', { source, inspection, liveAudioCodec: 'AAC_ELD' },
    () => undefined, { ...runtime, aacEld: true });
  assert.deepEqual(delegate.options().audio?.codecs, [
    { type: 'AAC-eld', audioChannels: 1, bitrate: 0, samplerate: [24] },
    { type: 'OPUS', audioChannels: 1, bitrate: 0, samplerate: [16, 24] },
  ]);
  const unavailable = new H264CameraStreamDelegate({} as CameraUiAdapter, 'aac-missing', { source, inspection, liveAudioCodec: 'AAC_ELD' },
    () => undefined, { ...runtime, aacEld: false });
  assert.deepEqual(unavailable.options().audio?.codecs, [], 'AAC-ELD must not be advertised without a verified encoder');
  const ring = new H264CameraStreamDelegate({} as CameraUiAdapter, 'ring',
    { source, inspection, liveAudioCodec: 'OPUS' }, () => undefined, { ...runtime, aacEld: true });
  assert.deepEqual(ring.options().audio?.codecs, [
    { type: 'OPUS', audioChannels: 1, bitrate: 0, samplerate: [16, 24] },
  ], 'Ring keeps its established Opus-only negotiation');
});

test('H264 AAC-ELD policy accepts negotiated AAC-ELD and cached Opus at their negotiated rates', async () => {
  const video = await receiver(), audio = await receiver();
  const source = {} as CameraDeviceSource;
  const selectedCodecs: string[] = [];
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'aac-live', { source, inspection, liveAudioCodec: 'AAC_ELD' },
    () => undefined, { ...runtime, aacEld: true }, (_input, profile, sendVideo, sendAudio) => ({
      start: async () => {
        selectedCodecs.push(profile.codec);
        assert.equal(profile.sampleRate, 24);
        sendVideo(packet(profile.videoSsrc, profile.videoPt, 9000));
        sendAudio(packet(profile.audioSsrc, profile.audioPt, 480));
      }, close: async () => undefined,
    }));
  try {
    await new Promise<PrepareStreamResponse>((resolve, reject) => delegate.prepareStream({ sessionID: 'aac-live',
      sourceAddress: '127.0.0.1', targetAddress: '127.0.0.1', addressVersion: 'ipv4',
      video: { port: video.port, srtpCryptoSuite: 0 }, audio: { port: audio.port, srtpCryptoSuite: 0 } } as PrepareStreamRequest,
    (error, result) => error ? reject(error) : resolve(result!)));
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest({ ...start, sessionID: 'aac-live',
      audio: { ...('audio' in start ? start.audio : {}), codec: 'AAC-eld', sample_rate: 24, pt: 111 } } as StreamingRequest,
    error => error ? reject(error) : resolve()));
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(audio.packets.length > 0);
    await delegate.stopSession('aac-live');

    await new Promise<PrepareStreamResponse>((resolve, reject) => delegate.prepareStream({ sessionID: 'opus-cached',
      sourceAddress: '127.0.0.1', targetAddress: '127.0.0.1', addressVersion: 'ipv4',
      video: { port: video.port, srtpCryptoSuite: 0 }, audio: { port: audio.port, srtpCryptoSuite: 0 } } as PrepareStreamRequest,
    (error, result) => error ? reject(error) : resolve(result!)));
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest({ ...start, sessionID: 'opus-cached' } as StreamingRequest,
      error => error ? reject(error) : resolve()));
    assert.deepEqual(selectedCodecs, ['AAC_ELD', 'OPUS']);
    assert.equal(h264AudioRtpClockRate({ source, inspection, liveAudioRtpClockRate: 48_000 }, 'OPUS', 24), 48_000);
  } finally { await delegate.close(); video.socket.close(); audio.socket.close(); }
});

test('H264 talkback advertises the bound LAN address and forwards marker-bit Opus microphone RTP', async () => {
  const video = await receiver(), audio = await receiver();
  const reports: string[] = [];
  let receivedMicPackets = 0;
  let clearMicrophone: Buffer | undefined;
  const micSender = new SrtpContext(Buffer.alloc(16, 1), Buffer.alloc(14, 2));
  const source = { generateRTSPUrl: () => 'rtsp://127.0.0.1/test' } as CameraDeviceSource;
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'talkback',
    { source, inspection, talkbackAvailable: true }, message => reports.push(message), runtime,
    () => ({ start: async () => undefined, close: async () => undefined,
      sendAudioPacket: data => { receivedMicPackets++; clearMicrophone = data; } }));
  const mic = createSocket('udp4');
  try {
    assert.equal(delegate.options().audio?.twoWayAudio, true);
    const prepared = await new Promise<PrepareStreamResponse>((resolve, reject) => delegate.prepareStream({
      sessionID: 'h264-talkback', sourceAddress: '127.0.0.2', targetAddress: '127.0.0.1', addressVersion: 'ipv4',
      video: { port: video.port, srtpCryptoSuite: 0 },
      audio: { port: audio.port, srtpCryptoSuite: 0, srtp_key: Buffer.alloc(16, 1), srtp_salt: Buffer.alloc(14, 2) },
    } as PrepareStreamRequest, (error, result) => error ? reject(error) : resolve(result!)));
    assert.equal(prepared.addressOverride, '127.0.0.1', 'the controller must use the address of the bound RTP sockets');
    const audioEndpoint = prepared.audio;
    if (!audioEndpoint || !('port' in audioEndpoint)) throw new Error('Missing prepared audio RTP endpoint');
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest({ ...start, sessionID: 'h264-talkback' } as StreamingRequest,
      error => error ? reject(error) : resolve()));

    const markerPacket = packet(0x12345678, 110, 960);
    await new Promise<void>((resolve, reject) => mic.send(micSender.protect(markerPacket), audioEndpoint.port, prepared.addressOverride!, error => error ? reject(error) : resolve()));
    for (let i = 0; i < 20 && receivedMicPackets === 0; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(receivedMicPackets, 1, 'negotiated Opus RTP with M=1 must reach the media backchannel');
    assert.deepEqual(clearMicrophone, markerPacket, 'Camera.UI must receive authenticated clear RTP, without the SRTP tag');
    assert.ok(reports.some(message => message.includes('h264-talkback-authenticated')));
    const tampered = micSender.protect(packet(0x12345678, 110, 1920));
    tampered[tampered.length - 1]! ^= 1;
    await new Promise<void>((resolve, reject) => mic.send(tampered, audioEndpoint.port, prepared.addressOverride!, error => error ? reject(error) : resolve()));
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(receivedMicPackets, 1, 'unauthenticated microphone packets must not reach Camera.UI');
  } finally {
    await delegate.close(); micSender.close(); mic.close(); video.socket.close(); audio.socket.close();
  }
});

test('H264 native backchannel consumes clear microphone RTP without a second SRTP decrypt', async () => {
  let config: Record<string, unknown> | undefined;
  let forwarded: Buffer | undefined;
  const observable = { subscribe: () => ({ unsubscribe() {} }) };
  const backend = {
    onVideoRtp: observable, onAudioRtp: observable, onError: observable,
    hasBackchannel: true,
    startStream: async () => undefined,
    startBackchannel: async (value: Record<string, unknown>) => { config = value; },
    sendAudioPacket: async (data: Buffer) => { forwarded = data; }, stop: async () => undefined,
  };
  const source = { generateRTSPUrl: () => 'rtsp://127.0.0.1/test', createRtpSession: () => backend } as unknown as CameraDeviceSource;
  const session = new CameraUiNativeH264LiveSession(source, {
    codec: 'OPUS', sampleRate: 24, packetTime: 20, bitrateKbps: 32, variableBitrate: true,
    videoSsrc: 1, audioSsrc: 2, videoPt: 99, audioPt: 110, mtu: 1200,
  }, () => undefined, () => undefined, () => assert.fail('media must remain running'), undefined, true);
  try {
    await session.start();
    assert.equal(config?.clockRate, 24000);
    assert.equal(config?.payloadType, 110);
    assert.equal(config?.srtp, undefined, 'SRTP authentication belongs to the H.264 delegate');
    const clear = packet(1234, 110, 480);
    session.sendAudioPacket(clear);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(forwarded, clear);
  } finally { await session.close(); }
});

test('paired controllers with a legacy 720p request start the selected 1080p H264 plan without changing audio', async () => {
  const video = await receiver(), audio = await receiver();
  const source = { generateRTSPUrl: () => 'rtsp://127.0.0.1/test' } as CameraDeviceSource;
  let starts = 0;
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'legacy', { source,
    inspection: { ...(inspection as Record<string, unknown>), width: { value: 2304, provenance: 'PROBED' }, height: { value: 1296, provenance: 'PROBED' } } as never },
    () => undefined, runtime, (_input, profile, sendVideo, sendAudio) => ({
      start: async () => {
        starts++;
        assert.equal(profile.videoPlan?.outputWidth, 1920); assert.equal(profile.videoPlan.outputHeight, 1080);
        assert.equal(profile.codec, 'OPUS'); assert.equal(profile.sampleRate, 24);
        sendVideo(packet(profile.videoSsrc, profile.videoPt, 9000)); sendAudio(packet(profile.audioSsrc, profile.audioPt, 4800));
      }, close: async () => undefined,
    }));
  try {
    await new Promise<PrepareStreamResponse>((resolve, reject) => delegate.prepareStream({ sessionID: 'legacy',
      sourceAddress: '127.0.0.1', targetAddress: '127.0.0.1', addressVersion: 'ipv4',
      video: { port: video.port, srtpCryptoSuite: 0 }, audio: { port: audio.port, srtpCryptoSuite: 0 } } as PrepareStreamRequest,
      (error, result) => error ? reject(error) : resolve(result!)));
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest({ ...start, sessionID: 'legacy',
      video: { ...(start as Extract<StreamingRequest, { type: 'start' }>).video, width: 1280, height: 720 } } as StreamingRequest, error => error ? reject(error) : resolve()));
    assert.equal(starts, 1);
  } finally { await delegate.close(); video.socket.close(); audio.socket.close(); }
});

test('H264 rejects unsupported negotiated audio before opening media and redacts process errors', async () => {
  const video = await receiver(), audio = await receiver(); let starts = 0;
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'test', { source: {} as CameraDeviceSource, inspection }, () => undefined, runtime,
    () => { starts++; throw new Error('Must not run'); });
  try {
    await new Promise<void>((resolve, reject) => delegate.prepareStream({ sessionID: 'h264-session', targetAddress: '127.0.0.1', addressVersion: 'ipv4',
      video: { port: video.port, srtpCryptoSuite: 0 }, audio: { port: audio.port, srtpCryptoSuite: 0 } } as PrepareStreamRequest,
    error => error ? reject(error) : resolve()));
    await assert.rejects(new Promise<void>((resolve, reject) => delegate.handleStreamRequest({ ...start,
      audio: { ...('audio' in start ? start.audio : {}), codec: 'AAC-eld' } } as StreamingRequest, error => error ? reject(error) : resolve())), /Unsupported negotiated/);
    assert.equal(starts, 0);
    assert.ok(!safeError(new Error('rtsp://user:private-password@127.0.0.1/native')).message.includes('private-password'));
  } finally { await delegate.close(); video.socket.close(); audio.socket.close(); }
});

test('H264 HKSV rejects AAC-ELD or non-48kHz selections without creating a silent fallback', async () => {
  const { H264RecordingSession } = await import('../src/h264/H264RecordingSession.ts');
  const source = {} as CameraDeviceSource;
  const invalid = { audioCodec: { type: 1, samplerate: 2, audioChannels: 1, bitrate: 48 } } as never;
  const session = new H264RecordingSession(source, true, invalid);
  await assert.rejects(session.startStream({}), /AAC-LC 48kHz mono/);
  await assert.rejects(session.initSegment, /AAC-LC 48kHz mono/);
  await session.stop(); await session.stop();
});

test('H264 retains native output and advertises classic HomeKit negotiation presets', () => {
  const sensor1080p = { sourceId: 'tapo-1080p', codec: { value: 'H264', provenance: 'PROBED' },
    width: { value: 1920, provenance: 'PROBED' }, height: { value: 1080, provenance: 'PROBED' }, fps: { value: 15, provenance: 'PROBED' } } as never;
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'tapo', { source: {} as CameraDeviceSource, inspection: sensor1080p }, () => undefined, runtime);
  const options = delegate.options();
  const primary = options.video.resolutions[0]!;
  assert.deepEqual(primary, [1920, 1080, 15], 'H.264 camera must advertise standard 1080p to HomeKit');
  for (const preset of [[1920, 1080, 30], [1280, 720, 30], [640, 360, 30], [320, 240, 15]]) {
    assert.ok(options.video.resolutions.some(value => value.every((part, index) => part === preset[index])),
      `Missing HomeKit negotiation preset ${preset.join('x')}`);
  }
  assert.equal(new Set(options.video.resolutions.map(value => value.join(':'))).size, options.video.resolutions.length);
  assert.equal(options.audio?.codecs[0]?.type, 'OPUS');
  assert.deepEqual(options.video.codec.profiles, [0], 'H.264 must advertise Baseline profile only for HomeKit live streaming');
});

test('H264 refuses unmeasured sources and exposes measured high-resolution sources at 1080p', () => {
  const unknown = new H264CameraStreamDelegate({} as CameraUiAdapter, 'unknown', { source: {} as CameraDeviceSource,
    inspection: { ...(inspection as Record<string, unknown>), codec: { value: 'H264', provenance: 'DECLARED' } } as never }, () => undefined, runtime);
  assert.throws(() => unknown.options(), /probed\/observed source codec and resolution/);
  const tooLarge = new H264CameraStreamDelegate({} as CameraUiAdapter, '2k', { source: {} as CameraDeviceSource,
    inspection: { ...(inspection as Record<string, unknown>), width: { value: 2304, provenance: 'PROBED' }, height: { value: 1296, provenance: 'PROBED' } } as never }, () => undefined, runtime);
  assert.deepEqual(tooLarge.options().video.resolutions[0], [1920, 1080, 30]);
  assert.ok(tooLarge.options().video.resolutions.every(([width, height]) => width <= 1920 && height <= 1080));
});

test('H264 handleStreamRequest gracefully accepts reconfigure requests from iOS/tvOS without error', async () => {
  const reports: string[] = [];
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'test', { source: {} as CameraDeviceSource, inspection },
    message => reports.push(message), runtime);
  const reconfigureRequest = {
    sessionID: 'h264-reconfigure-session',
    type: 'reconfigure',
    video: { width: 1280, height: 720, fps: 15, max_bit_rate: 1000, rtcp_interval: 0.5 },
  } as StreamingRequest;
  await new Promise<void>((resolve, reject) => {
    delegate.handleStreamRequest(reconfigureRequest, error => error ? reject(error) : resolve());
  });
  assert.ok(reports.some(msg => msg.includes('stream-reconfigure: 1280x720 @ 15fps maxBitrate=1000kbps')));
});

test('H264 reconfigure requests retain the native source and never restart video at a fabricated resolution', async () => {
  const video = await receiver(), audio = await receiver();
  const reports: string[] = [];
  const source = { generateRTSPUrl: () => 'rtsp://127.0.0.1/test' } as unknown as CameraDeviceSource;
  let startedProfiles = 0;
  let closedMediaCount = 0;
  const factory: H264LiveFactory = (_input, profile, sendVideo, sendAudio) => {
    startedProfiles++;
    return {
      start: async () => { sendVideo(packet(profile.videoSsrc, profile.videoPt, 9000)); sendAudio(packet(profile.audioSsrc, profile.audioPt, 4800)); },
      close: async () => { closedMediaCount++; },
    };
  };
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'test', { source, inspection },
    message => reports.push(message), runtime, factory);
  try {
    await new Promise<PrepareStreamResponse>((resolve, reject) => delegate.prepareStream({
      sessionID: 'h264-active-reconfig',
      sourceAddress: '127.0.0.1', targetAddress: '127.0.0.1', addressVersion: 'ipv4',
      video: { port: video.port, srtpCryptoSuite: 0 }, audio: { port: audio.port, srtpCryptoSuite: 0 },
    } as PrepareStreamRequest, (err, res) => err ? reject(err) : resolve(res!)));

    const initialStart = {
      sessionID: 'h264-active-reconfig',
      type: 'start',
      video: { width: 1920, height: 1080, fps: 30, mtu: 1200, pt: 99, max_bit_rate: 2000 },
      audio: { codec: 'OPUS', channel: 1, packet_time: 20, sample_rate: 24, pt: 110, max_bit_rate: 24, bit_rate: 0 },
    } as unknown as StreamingRequest;
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(initialStart, err => err ? reject(err) : resolve()));

    assert.equal(startedProfiles, 1);

    // HomeKit may request a lower rung, but passthrough must retain the source instead of scaling.
    const upgradeRequest = {
      sessionID: 'h264-active-reconfig',
      type: 'reconfigure',
      video: { width: 1280, height: 720, fps: 30, max_bit_rate: 299 },
    } as unknown as StreamingRequest;
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(upgradeRequest, err => err ? reject(err) : resolve()));

    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(closedMediaCount, 0, 'Reconfigure must not replace or stop the native passthrough session');
    assert.equal(startedProfiles, 1, 'A lower resolution request must never start a scaling encoder');
    assert.ok(reports.some(msg => msg.includes('reconfigure-resolution-retained')));

    // Now client sends a bitrate-only change (e.g. Wi-Fi congestion adjustment)
    const bitrateOnlyRequest = {
      sessionID: 'h264-active-reconfig',
      type: 'reconfigure',
      video: { width: 1920, height: 1080, fps: 30, max_bit_rate: 450 },
    } as unknown as StreamingRequest;
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(bitrateOnlyRequest, err => err ? reject(err) : resolve()));
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(closedMediaCount, 0, 'Bitrate changes do not close native source media');
    assert.equal(startedProfiles, 1, 'No new media session is created for negotiated bitrate changes');
    assert.ok(reports.some(msg => msg.includes('mode=passthrough')));
  } finally {
    await delegate.close();
    video.socket.close();
    audio.socket.close();
  }
});

test('H264 delegates directly to Camera.UI native RTP session without spawning FFmpeg child process', async () => {
  const video = await receiver(), audio = await receiver();
  const reports: string[] = [];
  let startStreamConfig: unknown;
  let stopped = false;
  const videoSubject = {
    subscribe: (fn: (packet: Buffer) => void) => {
      const timer = setTimeout(() => {
        fn(packet(999, 99, 90000));
      }, 10);
      return { unsubscribe: () => clearTimeout(timer) };
    },
  };
  const audioSubject = {
    subscribe: (fn: (packet: Buffer) => void) => {
      const timer = setTimeout(() => {
        fn(packet(888, 110, 48000));
      }, 10);
      return { unsubscribe: () => clearTimeout(timer) };
    },
  };
  const errorSubject = {
    subscribe: () => ({ unsubscribe: () => undefined }),
  };
  const fakeRtpSession = {
    onVideoRtp: videoSubject,
    onAudioRtp: audioSubject,
    onError: errorSubject,
    onEnded: { subscribe: () => ({ unsubscribe: () => undefined }) },
    startStream: async (config: unknown) => {
      startStreamConfig = config;
    },
    stop: async () => {
      stopped = true;
    },
  };
  const source = {
    createRtpSession: () => fakeRtpSession,
    generateRTSPUrl: () => 'rtsp://127.0.0.1/camera',
  } as unknown as CameraDeviceSource;

  const delegate = new H264CameraStreamDelegate(
    {} as CameraUiAdapter,
    'test-native',
    { source, inspection },
    msg => reports.push(msg),
    runtime,
  );

  try {
    const prepared = await new Promise<PrepareStreamResponse>((resolve, reject) =>
      delegate.prepareStream(
        {
          sessionID: 'h264-native-session',
          sourceAddress: '127.0.0.1',
          targetAddress: '127.0.0.1',
          addressVersion: 'ipv4',
          video: { port: video.port, srtpCryptoSuite: 0 },
          audio: { port: audio.port, srtpCryptoSuite: 0 },
        } as PrepareStreamRequest,
        (err, res) => (err ? reject(err) : resolve(res!)),
      ),
    );

    const startReq = {
      sessionID: 'h264-native-session',
      type: 'start',
      video: { width: 1920, height: 1080, fps: 30, mtu: 1200, pt: 99, max_bit_rate: 2000 },
      audio: { codec: 'OPUS', channel: 1, packet_time: 20, sample_rate: 24, pt: 110, max_bit_rate: 32, bit_rate: 0 },
    } as unknown as StreamingRequest;

    await new Promise<void>((resolve, reject) =>
      delegate.handleStreamRequest(startReq, err => (err ? reject(err) : resolve())),
    );

    assert.ok(startStreamConfig, 'startStream should have been called on native Camera.UI RTP session');
    const configuredVideo = (startStreamConfig as { video: Record<string, unknown> }).video;
    assert.deepEqual(Object.keys(configuredVideo).sort(), ['bitrate', 'codec', 'fps', 'height', 'mtu', 'payloadType', 'ssrc', 'width'],
      'Camera.UI receives the measured native H.264 source dimensions and the selected HomeKit profile; dimensions match, so video remains passthrough');
    assert.ok(reports.some(msg => msg.includes('videoMode=') || msg.includes('transport=CAMERA_UI_RTP_PASSTHROUGH')), 'Must report Camera.UI video passthrough mode');
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(video.packets.length > 0, 'Video packets must be received by controller');
    assert.ok(audio.packets.length > 0, 'Audio packets must be received by controller');
    assert.ok(prepared.audio && 'ssrc' in prepared.audio);
    assert.ok('ssrc' in prepared.video);
    assert.equal(video.packets[0]!.readUInt32BE(8), prepared.video.ssrc);
    assert.equal(audio.packets[0]!.readUInt32BE(8), prepared.audio.ssrc);
    const videoDecrypt = new SrtpContext(prepared.video.srtp_key!, prepared.video.srtp_salt!);
    assert.deepEqual(videoDecrypt.unprotect(video.packets[0]!).subarray(12), Buffer.from([1, 2, 3, 4]),
      'H.264 RTP payload must reach HomeKit unchanged after decrypting SRTP; only RTP headers are rewritten');
    videoDecrypt.close();

    await delegate.stopSession('h264-native-session');
    assert.equal(stopped, true, 'Native RTP session must be stopped');
  } finally {
    await delegate.close();
    video.socket.close();
    audio.socket.close();
  }
});

test('H264 live stream maps 48kHz Opus source timestamps to the HomeKit negotiated audio clock', async () => {
  const video = await receiver(), audio = await receiver();
  const source = { generateRTSPUrl: () => 'rtsp://127.0.0.1/test' } as CameraDeviceSource;
  const factory: H264LiveFactory = (_input, profile, sendVideo, sendAudio) => ({
    start: async () => {
      sendVideo(packet(profile.videoSsrc, profile.videoPt, 90_000));
      // Native Camera.UI and FFmpeg both produce Opus RTP on a 48 kHz clock.
      sendAudio(packet(profile.audioSsrc, profile.audioPt, 1_000_000));
      sendAudio(packet(profile.audioSsrc, profile.audioPt, 1_000_960));
    },
    close: async () => undefined,
  });
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'clock-test', { source, inspection }, () => undefined, runtime, factory);
  try {
    const prepared = await new Promise<PrepareStreamResponse>((resolve, reject) => delegate.prepareStream({
      sessionID: 'opus-clock-session',
      sourceAddress: '127.0.0.1', targetAddress: '127.0.0.1', addressVersion: 'ipv4',
      video: { port: video.port, srtpCryptoSuite: 0 }, audio: { port: audio.port, srtpCryptoSuite: 0 },
    } as PrepareStreamRequest, (error, result) => error ? reject(error) : resolve(result!)));

    const opus24kRequest = {
      sessionID: 'opus-clock-session',
      type: 'start',
      video: { width: 1920, height: 1080, fps: 30, mtu: 1200, pt: 99, max_bit_rate: 2000 },
      audio: { codec: 'OPUS', channel: 1, packet_time: 20, sample_rate: 24, pt: 110, max_bit_rate: 24, bit_rate: 0 },
    } as unknown as StreamingRequest;
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(opus24kRequest, error => error ? reject(error) : resolve()));

    await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(prepared.audio && 'srtp_key' in prepared.audio);
    const audioInfo = prepared.audio as { srtp_key: Buffer; srtp_salt: Buffer };
    const audioDecrypt = new SrtpContext(audioInfo.srtp_key, audioInfo.srtp_salt);
    const p1 = audioDecrypt.unprotect(audio.packets[0]!);
    const p2 = audioDecrypt.unprotect(audio.packets[1]!);
    audioDecrypt.close();

    const ts1 = p1.readUInt32BE(4);
    const ts2 = p2.readUInt32BE(4);
    const delta = (ts2 - ts1) >>> 0;
    assert.equal(delta, 480, '20ms Opus source packets map from 960 ticks at 48kHz to 480 ticks at negotiated 24kHz');
  } finally {
    await delegate.close();
    video.socket.close();
    audio.socket.close();
  }
});



