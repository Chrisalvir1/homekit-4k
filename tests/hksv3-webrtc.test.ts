import assert from 'node:assert/strict';
import test from 'node:test';
import { RtpHeader, RtpPacket } from 'werift';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import { WebRtcSecureVideoSession, enrichSdpOffer, resolveLanIpv4Address } from '../src/hksv3/WebRtcSecureVideoSession.ts';

test('HKSV3 transport builds a local WebRTC HEVC/Opus offer with SFrame key data and closes cleanly', async () => {
  const source = {} as CameraDeviceSource;
  const session = new WebRtcSecureVideoSession(source);
  try {
    const offer = await session.createOffer();
    assert.match(offer.sdpOffer, /m=video/u);
    assert.match(offer.sdpOffer, /H265/u);
    assert.match(offer.sdpOffer, /opus\/48000/u);
    assert.ok(offer.sframe);
    assert.equal(offer.sframe.kid, 0x100n);
    assert.equal(offer.sframe.key.length, 32);
    assert.ok(offer.sdpOffer.includes('a=fingerprint:'));
  } finally { await session.close(); }
});

test('HKSV3 SDP negotiates microphone receive only when Camera.UI declares a backchannel codec', async () => {
  const source = { backchannelAudioCodec: 'PCMA', backchannelDisabled: false } as unknown as CameraDeviceSource;
  const session = new WebRtcSecureVideoSession(source);
  try {
    const offer = await session.createOffer();
    const audio = offer.sdpOffer.split(/(?=m=)/u).find(section => section.startsWith('m=audio'));
    assert.ok(audio);
    assert.match(audio, /a=sendrecv/u);
  } finally { await session.close(); }
});

test('HKSV3 WebRTC offer keeps sender SFrame key material when controller preference is false', async () => {
  const source = {} as CameraDeviceSource;
  const session = new WebRtcSecureVideoSession(source, () => undefined, { sframeEnabled: false });
  try {
    const offer = await session.createOffer();
    assert.match(offer.sdpOffer, /m=video/u);
    assert.match(offer.sdpOffer, /H265/u);
    assert.match(offer.sdpOffer, /opus\/48000/u);
    assert.ok(offer.sframe, 'HKSV3 sender key is always provisioned to match Camera.UI reference transport');
    assert.ok(offer.sdpOffer.includes('a=fingerprint:'));
  } finally { await session.close(); }
});

test('enrichSdpOffer adds bandwidth limits, rid, and simulcast for remote/cellular negotiation', () => {
  const mockSdp = 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVP 99\r\nc=IN IP4 0.0.0.0\r\na=rtpmap:99 H265/90000\r\nm=audio 9 UDP/TLS/RTP/SAVP 111\r\nc=IN IP4 0.0.0.0';
  const enriched = enrichSdpOffer(mockSdp, { width: 2560, height: 1440, frameRate: 20, peakBitrate: 3000 });
  assert.ok(enriched.includes('b=AS:3000'));
  assert.ok(enriched.includes('b=TIAS:3000000'));
  assert.ok(enriched.includes('a=rid:1 send max-width=2560;max-height=1440;max-fps=20;max-br=3000000'));
  assert.ok(enriched.includes('a=simulcast:send 1'));
  assert.ok(enriched.includes('urn:ietf:params:rtp-hdrext:sdes:rtp-stream-id'));
});

test('resolveLanIpv4Address discovers host local network address', () => {
  const ip = resolveLanIpv4Address();
  assert.ok(typeof ip === 'string' && ip.length > 0);
  assert.ok(!ip.startsWith('127.'));
  assert.ok(!ip.startsWith('169.254.'));
});

test('WebRtcSecureVideoSession with tier config enriches SDP offer automatically', async () => {
  const source = {} as CameraDeviceSource;
  const session = new WebRtcSecureVideoSession(source, () => undefined, {
    tier: { width: 2560, height: 1440, frameRate: 20, peakBitrate: 3000 }
  });
  try {
    const offer = await session.createOffer();
    assert.ok(offer.sdpOffer.includes('b=AS:3000'));
    assert.ok(offer.sdpOffer.includes('b=TIAS:3000000'));
    assert.ok(offer.sdpOffer.includes('a=rid:1'));
    assert.ok(offer.sdpOffer.includes('a=simulcast:send 1'));
  } finally { await session.close(); }
});


test('HKSV3 key replacement retires the cached receiver and repeated keys preserve it', async () => {
  const source = { backchannelAudioCodec: 'PCMA' } as unknown as CameraDeviceSource;
  const session = new WebRtcSecureVideoSession(source);
  const firstKey = Buffer.alloc(32, 1);
  const nextKey = Buffer.alloc(32, 2);
  const ciphers = session['receiveAudioCiphers'];
  let retired = 0;
  const receiver = { close() { retired++; } } as unknown as NonNullable<ReturnType<typeof ciphers.get>>;
  try {
    session.updateReceiveKeys([{ kid: 1n, key: firstKey }], []);
    ciphers.set('1:123', receiver);
    session.updateReceiveKeys([{ kid: 1n, key: firstKey }], []);
    assert.equal(ciphers.get('1:123'), receiver);
    assert.throws(() => session.updateReceiveKeys([{ kid: 1n, key: Buffer.alloc(1) }], [1n]));
    assert.equal(ciphers.get('1:123'), receiver);
    session.updateReceiveKeys([{ kid: 1n, key: nextKey }], []);
    assert.equal(ciphers.has('1:123'), false);
    assert.equal(retired, 1);
  } finally { await session.close(); }
});

test('HKSV3 closes the source after an in-flight native backchannel finishes opening', async () => {
  const source = { backchannelAudioCodec: 'PCMA' } as unknown as CameraDeviceSource;
  const session = new WebRtcSecureVideoSession(source);
  let finishOpening!: () => void;
  const opened = new Promise<void>(resolve => { finishOpening = resolve; });
  const events: string[] = [];
  session['stream'] = {
    startBackchannel() { events.push('opening'); return opened; },
    async stop() { events.push('stop'); },
    hasBackchannel: true,
  } as unknown as NonNullable<(typeof session)['stream']>;
  session['sourceReady'] = true;
  for (let n = 0; n < 16; n++) {
    session['receiveMicrophoneRtp'](new RtpPacket(new RtpHeader({
      ssrc: 100, payloadType: 111, sequenceNumber: n, timestamp: n * 960,
    }), Buffer.alloc(20)));
  }
  const closing = session.close();
  try {
    assert.deepEqual(events, ['opening']);
  } finally {
    finishOpening();
    await closing;
  }
  assert.deepEqual(events, ['opening', 'stop']);
  assert.equal(session['microphoneBackchannelReady'], false);
});


test('HKSV3 closes a source whose native backchannel never finishes opening', { timeout: 3000 }, async () => {
  const source = { backchannelAudioCodec: 'PCMA' } as unknown as CameraDeviceSource;
  const stages: string[] = [];
  const session = new WebRtcSecureVideoSession(source, stage => { stages.push(stage); });
  let stops = 0;
  session['stream'] = {
    async stop() { stops++; },
  } as unknown as NonNullable<(typeof session)['stream']>;
  session['microphoneBackchannelStart'] = new Promise<void>(() => undefined);

  const closing = session.close();
  assert.equal(session.close(), closing);
  await closing;
  assert.equal(stops, 1);
  assert.equal(session['pc'].connectionState, 'closed');
  assert.ok(stages.includes('microphone-backchannel-stop-timeout'));
});
