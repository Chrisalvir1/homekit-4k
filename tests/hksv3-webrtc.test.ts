import assert from 'node:assert/strict';
import test from 'node:test';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import { WebRtcSecureVideoSession } from '../src/hksv3/WebRtcSecureVideoSession.ts';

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

test('WebRTC offer omits SFrame when HomeKit did not negotiate it', async () => {
  const source = {} as CameraDeviceSource;
  const session = new WebRtcSecureVideoSession(source, () => undefined, { sframeEnabled: false });
  try {
    const offer = await session.createOffer();
    assert.match(offer.sdpOffer, /m=video/u);
    assert.match(offer.sdpOffer, /H265/u);
    assert.match(offer.sdpOffer, /opus\/48000/u);
    assert.equal(offer.sframe, undefined);
    assert.ok(offer.sdpOffer.includes('a=fingerprint:'));
  } finally { await session.close(); }
});
