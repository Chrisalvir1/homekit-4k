import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { createHmac } from 'node:crypto';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import type { PrepareStreamRequest, PrepareStreamResponse, StreamingRequest } from '@homebridge/hap-nodejs';
import type { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
import { H264CameraStreamDelegate, type H264LiveFactory } from '../src/h264/H264CameraStreamDelegate.ts';
import { deriveSrtpSessionKeys } from '../src/hap/SrtpContext.ts';
import { safeError } from '../src/h264/AudioRuntime.ts';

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
const runtime = { binary: '/unused-test-ffmpeg', opus: true, aacLc: true, aacEld: false };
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

test('H264 advertises standard 1080p for 1080p H.264 camera', () => {
  const sensor1080p = { sourceId: 'tapo-1080p', codec: { value: 'H264', provenance: 'PROBED' },
    width: { value: 1920, provenance: 'PROBED' }, height: { value: 1080, provenance: 'PROBED' }, fps: { value: 15, provenance: 'PROBED' } } as never;
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'tapo', { source: {} as CameraDeviceSource, inspection: sensor1080p }, () => undefined, runtime);
  const options = delegate.options();
  const primary = options.video.resolutions[0]!;
  assert.deepEqual(primary, [1920, 1080, 15], 'H.264 camera must advertise standard 1080p to HomeKit');
  assert.ok(options.video.resolutions.some(r => r[0] === 640 && r[1] === 360), 'Must include 640x360 preview rung for iOS/tvOS Home views');
  assert.equal(options.audio?.codecs[0]?.type, 'OPUS');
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

test('H264 handleStreamRequest seamlessly reconfigures an active media session when client upgrades resolution', async () => {
  const video = await receiver(), audio = await receiver();
  const reports: string[] = [];
  const source = { generateRTSPUrl: () => 'rtsp://127.0.0.1/test' } as unknown as CameraDeviceSource;
  const startedProfiles: Array<{ width?: number; height?: number; maxBitrateKbps?: number }> = [];
  let closedMediaCount = 0;
  const factory: H264LiveFactory = (_input, profile, sendVideo, sendAudio) => {
    startedProfiles.push({ width: profile.width, height: profile.height, maxBitrateKbps: profile.maxBitrateKbps });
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
      video: { width: 640, height: 360, fps: 30, mtu: 1200, pt: 99, max_bit_rate: 132 },
      audio: { codec: 'OPUS', channel: 1, packet_time: 20, sample_rate: 24, pt: 110, max_bit_rate: 24, bit_rate: 0 },
    } as unknown as StreamingRequest;
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(initialStart, err => err ? reject(err) : resolve()));

    assert.equal(startedProfiles.length, 1);
    assert.equal(startedProfiles[0]!.width, 640);
    assert.equal(startedProfiles[0]!.height, 360);

    // Now client (e.g. iPhone) upgrades to 720p full screen
    const upgradeRequest = {
      sessionID: 'h264-active-reconfig',
      type: 'reconfigure',
      video: { width: 1280, height: 720, fps: 30, max_bit_rate: 299 },
    } as unknown as StreamingRequest;
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(upgradeRequest, err => err ? reject(err) : resolve()));

    // Wait a brief moment for async reconfigureMedia
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(closedMediaCount, 1, 'Previous media session should be closed on reconfigure');
    assert.ok(video.packets.length >= 2);
    assert.equal(video.packets[1]!.readUInt16BE(2), (video.packets[0]!.readUInt16BE(2) + 1) & 65535, 'RTP sequence survives encoder replacement');
    assert.ok(video.packets[1]!.readUInt32BE(4) > video.packets[0]!.readUInt32BE(4), 'RTP timeline survives encoder replacement');
    assert.equal(startedProfiles.length, 2, 'New media session should be created on reconfigure');
    assert.equal(startedProfiles[1]!.width, 1280);
    assert.equal(startedProfiles[1]!.height, 720);
    assert.equal(startedProfiles[1]!.maxBitrateKbps, 299);
    assert.ok(reports.some(msg => msg.includes('reconfigure-started: 1280x720 @ 30fps maxBitrate=299kbps')));

    // Now client sends a bitrate-only change (e.g. Wi-Fi congestion adjustment)
    const bitrateOnlyRequest = {
      sessionID: 'h264-active-reconfig',
      type: 'reconfigure',
      video: { width: 1280, height: 720, fps: 30, max_bit_rate: 450 },
    } as unknown as StreamingRequest;
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest(bitrateOnlyRequest, err => err ? reject(err) : resolve()));
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(closedMediaCount, 1, 'Bitrate-only change must NOT close or restart media');
    assert.equal(startedProfiles.length, 2, 'No new media session should be created on bitrate-only change');
    assert.ok(reports.some(msg => msg.includes('reconfigure-bitrate-only: 450kbps')));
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
    assert.ok(reports.some(msg => msg.includes('videoMode=CAMERA_UI_NATIVE_RTP')), 'Must report CAMERA_UI_NATIVE_RTP mode');
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(video.packets.length > 0, 'Video packets must be received by controller');
    assert.ok(audio.packets.length > 0, 'Audio packets must be received by controller');
    assert.ok(prepared.audio && 'ssrc' in prepared.audio);
    assert.ok('ssrc' in prepared.video);
    assert.equal(video.packets[0]!.readUInt32BE(8), prepared.video.ssrc);
    assert.equal(audio.packets[0]!.readUInt32BE(8), prepared.audio.ssrc);

    await delegate.stopSession('h264-native-session');
    assert.equal(stopped, true, 'Native RTP session must be stopped');
  } finally {
    await delegate.close();
    video.socket.close();
    audio.socket.close();
  }
});



