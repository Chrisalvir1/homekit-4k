import assert from 'node:assert/strict';
import test from 'node:test';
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

