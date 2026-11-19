import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { createHmac } from 'node:crypto';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import type { PrepareStreamRequest, PrepareStreamResponse, StreamingRequest } from '@homebridge/hap-nodejs';
import type { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
import { H264CameraStreamDelegate, type H264LiveFactory } from '../src/h264/H264CameraStreamDelegate.ts';
import { deriveSrtpSessionKeys, SrtpContext } from '../src/hap/SrtpContext.ts';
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

test('H264 keeps video when a controller requests AAC-ELD without an encoder', async () => {
  const video = await receiver(), audio = await receiver(); let starts = 0;
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'test', { source: {} as CameraDeviceSource, inspection }, () => undefined, runtime,
    (_input, profile, sendVideo) => ({
      start: async () => {
        starts++;
        assert.equal(profile.videoOnly, true);
        sendVideo(packet(profile.videoSsrc, profile.videoPt, 9000));
      },
      close: async () => undefined,
    }));
  try {
    await new Promise<void>((resolve, reject) => delegate.prepareStream({ sessionID: 'h264-session', targetAddress: '127.0.0.1', addressVersion: 'ipv4',
      video: { port: video.port, srtpCryptoSuite: 0 }, audio: { port: audio.port, srtpCryptoSuite: 0 } } as PrepareStreamRequest,
    error => error ? reject(error) : resolve()));
    await new Promise<void>((resolve, reject) => delegate.handleStreamRequest({ ...start,
      audio: { ...('audio' in start ? start.audio : {}), codec: 'AAC-eld', packet_time: 30 } } as StreamingRequest,
    error => error ? reject(error) : resolve()));
    assert.equal(starts, 1);
    assert.equal(audio.packets.length, 0);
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

test('H264 live stream preserves RFC 7587 48kHz Opus RTP clock regardless of negotiated 24kHz/16kHz sample rate', async () => {
  const video = await receiver(), audio = await receiver();
  const source = { generateRTSPUrl: () => 'rtsp://127.0.0.1/test' } as CameraDeviceSource;
  const factory: H264LiveFactory = (_input, profile, sendVideo, sendAudio) => ({
    start: async () => {
      sendVideo(packet(profile.videoSsrc, profile.videoPt, 90_000));
      // Simulate two 20ms Opus frames from FFmpeg (delta = 960 ticks at 48 kHz)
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
    assert.equal(delta, 960, 'Opus RTP delta between consecutive 20ms packets must be exactly 960 ticks (48kHz clock) for HomeKit');
  } finally {
    await delegate.close();
    video.socket.close();
    audio.socket.close();
  }
});




test('the restored H264 path advertises AAC-ELD live audio when the Camera.UI runtime confirms its encoder', () => {
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'aac-eld', {
    source: {} as CameraDeviceSource, inspection,
  }, () => undefined, { ...runtime, aacEld: true });
  const codecs = delegate.options().audio?.codecs ?? [];
  assert.ok(codecs.some(codec => codec.type === 'AAC-eld'));
  assert.ok(codecs.some(codec => codec.type === 'OPUS'));
});

test('closing H264 during endpoint preparation cancels the pending session', async () => {
  const source = {} as CameraDeviceSource;
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'closing', { source, inspection },
    () => undefined, runtime);
  const rtp = { port: 12345, srtpCryptoSuite: 0 };
  const request = { sessionID: 'closing', sourceAddress: '127.0.0.1', targetAddress: '127.0.0.1',
    addressVersion: 'ipv4', video: rtp, audio: rtp } as PrepareStreamRequest;
  const prepare = () => new Promise<PrepareStreamResponse>((resolve, reject) =>
    delegate.prepareStream(request, (error, response) => error ? reject(error) : resolve(response!)));

  try {
    const pending = prepare();
    const rejected = assert.rejects(pending, /preparation cancelled/);
    await Promise.resolve();
    await assert.rejects(prepare(), /Duplicate/);
    const closing = delegate.close();
    assert.equal(delegate.close(), closing);
    await closing;
    await rejected;
    assert.equal(delegate['sessions'].size, 0);
    assert.equal(delegate['preparing'].size, 0);
    await assert.rejects(prepare(), /delegate is closed/);
  } finally { await delegate.close(); }
});

test('H264 global close waits for a STOP that is already releasing media', async () => {
  const delegate = new H264CameraStreamDelegate({} as CameraUiAdapter, 'stopping',
    { source: {} as CameraDeviceSource, inspection }, () => undefined, runtime);
  const rtp = { port: 12345, srtpCryptoSuite: 0 };
  const request = { sessionID: 'stopping', sourceAddress: '127.0.0.1', targetAddress: '127.0.0.1',
    addressVersion: 'ipv4', video: rtp, audio: rtp } as PrepareStreamRequest;
  await new Promise<PrepareStreamResponse>((resolve, reject) =>
    delegate.prepareStream(request, (error, response) => error ? reject(error) : resolve(response!)));
  const session = delegate['sessions'].get(request.sessionID)!;
  let release!: () => void;
  const mediaClosed = new Promise<void>(resolve => { release = resolve; });
  session.media = { async start() {}, close: () => mediaClosed };
  const stopping = delegate.stopSession(request.sessionID);
  assert.equal(delegate.stopSession(request.sessionID), stopping);
  await Promise.resolve();
  let closed = false;
  const closing = delegate.close().then(() => { closed = true; });
  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(closed, false);
  } finally {
    release();
    await Promise.all([stopping, closing]);
  }
  assert.throws(() => session.video.socket.address());
  assert.throws(() => session.audio.socket.address());
});
