import assert from 'node:assert/strict';
import test from 'node:test';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import { HapWebRtcDelegate, type WebRtcSessionPort } from '../src/hksv3/HapWebRtcDelegate.ts';
import { WebRtcSecureVideoSession } from '../src/hksv3/WebRtcSecureVideoSession.ts';

function port(closed: string[], id: string, sframeEnabled = true): WebRtcSessionPort {
  return {
    async createOffer() { return { sdpOffer: `offer-${id}`, candidates: [{ candidate: `candidate-${id}` }],
      ...(sframeEnabled ? { sframe: { kid: 256n, key: Buffer.alloc(32, 9) } } : {}) }; },
    async applyAnswer(sdp) { assert.equal(sdp, `answer-${id}`); },
    async applyReoffer(sdp) { assert.equal(sdp, `reoffer-${id}`); return { sdpAnswer: `reanswer-${id}`, sframe: { kid: 256n, key: Buffer.alloc(32, 9) } }; },
    updateReceiveKeys(keys, kids) { assert.deepEqual(keys, []); assert.deepEqual(kids, []); },
    async close() { closed.push(id); },
  };
}

test('HAP WebRTC delegate binds offer, answer, reoffer, key-update and end-session lifecycle', async () => {
  const closed: string[] = [];
  const negotiated: boolean[] = [];
  const delegate = new HapWebRtcDelegate({} as CameraDeviceSource, 1, undefined,
    (_source, _report, options) => { negotiated.push(options?.sframeEnabled === true); return port(closed, 'session-a', options?.sframeEnabled === true); });
  const offer = await delegate.handleSolicitOffer({ sessionIdentifier: 'session-a', options: { sframeEnabled: true } });
  assert.equal(offer.sessionIdentifier, 'session-a'); assert.equal(offer.sdpOffer, 'offer-session-a');
  assert.equal(offer.sframe?.kid, 256n); assert.deepEqual(delegate.activeSessionIds, ['session-a']);
  await assert.rejects(delegate.handleSolicitOffer({ sessionIdentifier: 'session-b', options: { sframeEnabled: true } }), /capacity/);
  await assert.rejects(delegate.handleSolicitOffer({ sessionIdentifier: 'session-a', options: { sframeEnabled: true } }), /Duplicate/);
  await delegate.handleProvideAnswer({ sessionIdentifier: 'session-a', sdpAnswer: 'answer-session-a', candidates: [] });
  const answer = await delegate.handleReoffer({ sessionIdentifier: 'session-a', sdpOffer: 'reoffer-session-a' });
  assert.equal(answer.sdpAnswer, 'reanswer-session-a');
  await delegate.handleUpdateSession({ sessionIdentifier: 'session-a', receiveKeysToAdd: [], receiveKIDsToRemove: [] });
  await delegate.handleEndSession('session-a'); await delegate.handleEndSession('session-a');
  assert.deepEqual(closed, ['session-a']); assert.deepEqual(delegate.activeSessionIds, []);
  const nonSFrameOffer = await delegate.handleSolicitOffer({ sessionIdentifier: 'session-b', options: { sframeEnabled: false } });
  assert.ok(nonSFrameOffer.sframe, 'HKSV3 sender key remains present for a controller preference of false'); assert.deepEqual(negotiated, [true, true]);
  await delegate.handleEndSession('session-b');
  await delegate.close(); await delegate.handleEndSession('session-a');
});

test('failed offer cleans its WebRTC session and source can be retried', async () => {
  const closed: string[] = []; let attempts = 0;
  const delegate = new HapWebRtcDelegate({} as CameraDeviceSource, 1, undefined, (_source, _report) => {
    const base = port(closed, 'session-a'); return { ...base, async createOffer() { if (++attempts === 1) throw new Error('offer failed'); return base.createOffer(); } };
  });
  await assert.rejects(delegate.handleSolicitOffer({ sessionIdentifier: 'session-a', options: { sframeEnabled: true } }), /offer failed/);
  assert.deepEqual(delegate.activeSessionIds, []); assert.deepEqual(closed, ['session-a']);
  const offer = await delegate.handleSolicitOffer({ sessionIdentifier: 'session-a', options: { sframeEnabled: true } });
  assert.equal(offer.sdpOffer, 'offer-session-a'); await delegate.close();
  assert.deepEqual(closed, ['session-a', 'session-a']);
});

test('transport disconnect frees its HAP offer slot without EndSession', async () => {
  const transports: WebRtcSecureVideoSession[] = [];
  const delegate = new HapWebRtcDelegate({} as CameraDeviceSource, 1, undefined, (source, report, options) => {
    const transport = new WebRtcSecureVideoSession(source, report, options);
    transports.push(transport);
    return transport;
  });
  const offer = (sessionIdentifier: string) => delegate.handleSolicitOffer({ sessionIdentifier, options: { sframeEnabled: true } });
  try {
    await offer('before-disconnect');
    const first = transports[0]!;
    first['pc'].connectionStateChange.execute('disconnected');
    await first.close();
    assert.deepEqual(delegate.activeSessionIds, []);
    assert.equal((await offer('after-disconnect')).status, 0);
  } finally { await delegate.close(); }
});
