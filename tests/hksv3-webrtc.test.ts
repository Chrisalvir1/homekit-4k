import assert from 'node:assert/strict';
import test from 'node:test';
import { MediaStreamTrack, RTCPeerConnection, RTCRtpCodecParameters } from 'werift';
import { SFrameRtpPacketizer } from '../src/hksv3/SFrameRtp.ts';
import { HomeKitSFrameCipher, HomeKitSFrameSuite, deriveHomeKitSFrameStreamBaseKey } from '../src/hksv3/SFrame.ts';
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


for (const [preferDtls13, remoteVersions] of [[false, ['1.2']], [true, ['1.2']], [true, ['1.3']]] as const) {
  test(`HKSV3 transports microphone SFrame RTP (prefer 1.3: ${preferDtls13}, remote: ${remoteVersions})`, { timeout: 20_000 }, async () => {
    const reports: Array<{ stage: string; error?: string }> = [];
    const noopEvent = { subscribe: () => ({ unsubscribe() {} }) };
    let sourceStarts = 0;
    let delivered: Buffer | undefined;
    let sourceStops = 0;
    const source = {
      backchannelAudioCodec: 'PCMA',
      createRtpSession: () => ({
        onVideoRtp: noopEvent, onAudioRtp: noopEvent, onError: noopEvent,
        async startStream() { sourceStarts++; },
        async startBackchannel() {},
        async sendAudioPacket(packet: Buffer) { delivered = packet; },
        async stop() { sourceStops++; },
      }),
    } as unknown as CameraDeviceSource;
    const camera = new WebRtcSecureVideoSession(source, (stage, error) => {
      reports.push({ stage, ...(error ? { error: error.message } : {}) });
    }, { preferDtls13 });
    const address = resolveLanIpv4Address();
    const remote = new RTCPeerConnection({
      dtls: { protocolVersions: remoteVersions },
      codecs: {
        video: [new RTCRtpCodecParameters({ mimeType: 'video/H265', clockRate: 90_000, payloadType: 99,
          parameters: 'profile-id=1;tier-flag=0;level-id=153;tx-mode=SRST' })],
        audio: [new RTCRtpCodecParameters({ mimeType: 'audio/opus', clockRate: 48_000,
          channels: 2, payloadType: 111 })],
      },
      iceUseIpv6: false,
      ...(address ? { iceInterfaceAddresses: { udp4: address } } : {}),
    });
    const remoteCandidates: Array<{ candidate: string; sdpMid?: string; sdpMLineIndex?: number }> = [];
    const candidateSub = remote.onIceCandidate.subscribe(candidate => {
      if (candidate?.candidate) remoteCandidates.push({
        candidate: candidate.candidate,
        ...(candidate.sdpMid != null ? { sdpMid: candidate.sdpMid } : {}),
        ...(candidate.sdpMLineIndex != null ? { sdpMLineIndex: candidate.sdpMLineIndex } : {}),
      });
    });
    try {
      const offer = await camera.createOffer();
      assert.match(offer.sdpOffer, /m=video/u);
      assert.match(offer.sdpOffer, /m=audio/u);
      assert.match(offer.sdpOffer, /H265/u);
      assert.match(offer.sdpOffer, /opus/u);
      assert.equal(offer.sframe?.key.length, 32);
      await remote.setRemoteDescription({ type: 'offer', sdp: offer.sdpOffer });
      for (const candidate of offer.candidates) await remote.addIceCandidate(candidate);
      const microphone = new MediaStreamTrack({ kind: 'audio' });
      const sender = remote.addTrack(microphone);
      const answer = await remote.createAnswer();
      await remote.setLocalDescription(answer);
      for (let n = 0; n < 10 && remoteCandidates.length === 0; n++) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      await camera.applyAnswer(remote.localDescription?.sdp ?? answer.sdp, remoteCandidates);
      for (let n = 0; n < 250 && (sourceStarts === 0 || remote.connectionState !== 'connected'); n++) {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.equal(remote.connectionState, 'connected');
      assert.equal(sourceStarts, 1, 'Camera.UI RTP source started exactly once');
      assert.equal(reports.some(r => r.stage === 'remote-candidate-rejected'), false,
        'No ICE candidate was rejected');
      const key = Buffer.alloc(32, 5);
      const kid = 0x777n;
      camera.updateReceiveKeys([{ kid, key }], []);
      const cipher = new HomeKitSFrameCipher(kid, deriveHomeKitSFrameStreamBaseKey(key, sender.ssrc), HomeKitSFrameSuite.AES_256_CTR_HMAC_SHA512_32);
      const payload = Buffer.from([0xf8, 0xff, 0xfe]);
      const packetizer = new SFrameRtpPacketizer({ ssrc: sender.ssrc, payloadType: 111 });
      try {
        for (const packet of packetizer.packetize(cipher.encrypt(payload), 960, true)) microphone.writeRtp(packet);
        for (let n = 0; n < 100 && !delivered; n++) await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(delivered?.subarray(12), payload);
      } finally { cipher.close(); }
    } finally {
      candidateSub.unSubscribe();
      await camera.close();
      await remote.close();
    }
    assert.equal(sourceStops, 1, 'Camera.UI RTP source stopped exactly once');
  });
}
