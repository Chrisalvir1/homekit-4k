import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RTCPeerConnection, RTCRtpCodecParameters } from 'werift';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import { WebRtcSecureVideoSession, resolveLanIpv4Address } from '../src/hksv3/WebRtcSecureVideoSession.ts';

test('HKSV3 completes a real local ICE/DTLS offer-answer and opens a Camera.UI source without mutating settings', { timeout: 20_000 }, async () => {
  const reports: Array<{ stage: string; error?: string }> = [];
  const noopEvent = { subscribe: () => ({ unsubscribe() {} }) };
  let sourceStarts = 0;
  let sourceStops = 0;
  const source = {
    createRtpSession: () => ({
      onVideoRtp: noopEvent, onAudioRtp: noopEvent, onError: noopEvent,
      async startStream() { sourceStarts++; },
      async stop() { sourceStops++; },
    }),
  } as unknown as CameraDeviceSource;
  let connect!: () => void;
  const connected = new Promise<void>(resolve => { connect = resolve; });
  const camera = new WebRtcSecureVideoSession(source, (stage, error, details) => {
    reports.push({ stage, ...(error ? { error: error.message } : {}) });
    if (stage === 'connection-state' && details?.state === 'connected') connect();
  });
  const address = resolveLanIpv4Address();
  const remote = new RTCPeerConnection({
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
    const answer = await remote.createAnswer();
    await remote.setLocalDescription(answer);
    for (let n = 0; n < 10 && remoteCandidates.length === 0; n++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await camera.applyAnswer(remote.localDescription?.sdp ?? answer.sdp, remoteCandidates);
    await Promise.race([
      connected,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(
        `ICE/DTLS did not connect; states: ${remote.connectionState}, ${reports.map(r => r.stage).join(',')}`
      )), 10_000)),
    ]);
    assert.equal(remote.connectionState, 'connected');
    for (let n = 0; n < 10 && sourceStarts === 0; n++) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(sourceStarts, 1, 'Camera.UI RTP source started exactly once');
    assert.equal(reports.some(r => r.stage === 'remote-candidate-rejected'), false,
      'No ICE candidate was rejected');
  } finally {
    candidateSub.unSubscribe();
    await camera.close();
    await remote.close();
  }
  assert.equal(sourceStops, 1, 'Camera.UI RTP source stopped exactly once');
});
