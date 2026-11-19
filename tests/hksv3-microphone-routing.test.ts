import assert from 'node:assert/strict';
import test from 'node:test';
import { RtpHeader, RtpPacket } from 'werift';
import { installUnknownMicrophoneRoute, MicrophoneStreamSelector, clockRateFromDelta,
  type RtpRouterPort } from '../src/hksv3/MicrophoneRouting.ts';
import { SFrameRtpPacketizer, SFrameRtpDepacketizer } from '../src/hksv3/SFrameRtp.ts';

function packet(ssrc: number, payloadType: number, sequenceNumber: number, timestamp: number, payloadBytes: number): RtpPacket {
  return new RtpPacket(new RtpHeader({ version: 2, ssrc, payloadType, sequenceNumber, timestamp,
    marker: true }), Buffer.alloc(payloadBytes, ssrc & 255));
}

test('Camera.UI 2.5.1: undeclared Apple relay microphone RTP is not discarded by Werift SSRC router', () => {
  let normal = 0;
  const mic: number[] = [];
  let running = true;
  const router: RtpRouterPort = {
    ssrcTable: { 777: true },
    routeRtp(_packet) { normal++; },
  };
  const original = router.routeRtp;
  const restore = installUnknownMicrophoneRoute(router, 99, rtp => { mic.push(rtp.header.ssrc); }, () => running);
  router.routeRtp(packet(456, 111, 1, 960, 80)); // undeclared mic: bypass the SDP's SSRC table
  router.routeRtp(packet(457, 112, 2, 960, 20)); // second Apple relay mic stream
  router.routeRtp(packet(777, 111, 3, 960, 80)); // known audio remains with Werift
  router.routeRtp(packet(456, 99, 4, 960, 80));  // unknown VIDEO still routed by Werift
  router.routeRtp(packet(456, 111, 5, 960, 0));  // no payload, no talkback
  assert.deepEqual(mic, [456, 457]);
  assert.equal(normal, 3);
  running = false;
  router.routeRtp(packet(456, 111, 6, 960, 50));
  assert.equal(normal, 4);
  restore();
  assert.equal(router.routeRtp, original, 'the original Werift router must be restored after stream cleanup');
  router.routeRtp(packet(456, 111, 7, 960, 50));
  assert.equal(normal, 5);
});

test('Camera.UI 2.5.1: Apple duplicated mic streams select the primary voice and its real clock rate', () => {
  const selector = new MicrophoneStreamSelector();
  for (let n = 0; n < 4; n++) {
    assert.equal(selector.record(packet(100, 111, n, n * 480, 150)).newlySelected, false);
    assert.equal(selector.record(packet(200, 112, n, n * 480, 10)).newlySelected, false);
  }
  const chosen = selector.record(packet(100, 111, 4, 4 * 480, 150));
  assert.equal(chosen.newlySelected, false, 'wait to see both streams');
  const second = selector.record(packet(200, 112, 4, 4 * 480, 10));
  assert.equal(second.newlySelected, true);
  assert.equal(second.primary, false);
  assert.equal(second.ssrc, 100, 'choose voice, not the small low-bitrate duplicate');
  assert.equal(second.clockRate, 24_000, '20ms * 24kHz = 480 clock ticks');
  assert.equal(selector.record(packet(100, 111, 5, 5 * 480, 150)).primary, true);
  assert.equal(selector.record(packet(200, 112, 5, 5 * 480, 10)).primary, false);
  selector.reset();
  assert.equal(selector.record(packet(100, 111, 1, 960, 90)).newlySelected, false);
  assert.equal(clockRateFromDelta(160), 8_000);
  assert.equal(clockRateFromDelta(320), 16_000);
  assert.equal(clockRateFromDelta(480), 24_000);
  assert.equal(clockRateFromDelta(960), 48_000);
});

test('Apple relay SFrame fragments from distinct microphone SSRCs never corrupt each other', () => {
  const payloadA = Buffer.alloc(300, 0x41);
  const payloadB = Buffer.alloc(300, 0x42);
  const streamA = new SFrameRtpPacketizer({ ssrc: 100, payloadType: 111, maxPayload: 100 })
    .packetize(payloadA, 480);
  const streamB = new SFrameRtpPacketizer({ ssrc: 200, payloadType: 112, maxPayload: 100 })
    .packetize(payloadB, 480);
  const decoders = new Map<number, SFrameRtpDepacketizer>();
  const recovered = new Map<number, Buffer>();
  for (let n = 0; n < Math.max(streamA.length, streamB.length); n++) {
    for (const rtp of [streamA[n], streamB[n]]) {
      if (!rtp) continue;
      const id = rtp.header.ssrc;
      let decoder = decoders.get(id);
      if (!decoder) { decoder = new SFrameRtpDepacketizer(); decoders.set(id, decoder); }
      const frame = decoder.push(rtp);
      if (frame) recovered.set(id, frame);
    }
  }
  assert.deepEqual(recovered.get(100), payloadA);
  assert.deepEqual(recovered.get(200), payloadB);
});

test('a silent companion SSRC cannot block a live microphone indefinitely', () => {
  const selector = new MicrophoneStreamSelector();
  selector.record(packet(200, 112, 0, 0, 10));
  for (let n = 0; n < 13; n++) {
    assert.equal(selector.record(packet(100, 111, n, n * 320, 100)).newlySelected, false);
  }
  const chosen = selector.record(packet(100, 111, 13, 13 * 320, 100));
  assert.deepEqual(chosen, { primary: true, newlySelected: true, clockRate: 16_000, ssrc: 100 });
});

test('duplicates and reordered packets do not count toward the microphone probe', () => {
  const selector = new MicrophoneStreamSelector();
  for (const n of [65534, 65535, 0, 65535, 0, 1]) {
    assert.equal(selector.record(packet(100, 111, n, n * 160, 100)).newlySelected, false);
  }
  for (let n = 2; n < 12; n++) {
    assert.equal(selector.record(packet(100, 111, n, n * 160, 100)).newlySelected, false);
  }
  const chosen = selector.record(packet(100, 111, 12, 12 * 160, 100));
  assert.equal(chosen.newlySelected, true);
  assert.equal(chosen.clockRate, 8_000);
});


test('the initial microphone probe gives later primary voice time to arrive', () => {
  const selector = new MicrophoneStreamSelector();
  for (let n = 0; n < 5; n++) {
    assert.equal(selector.record(packet(100, 112, n, n * 960, 12)).newlySelected, false);
  }
  for (let n = 0; n < 4; n++) {
    assert.equal(selector.record(packet(200, 111, n, n * 480, 120)).newlySelected, false);
  }
  assert.deepEqual(selector.record(packet(200, 111, 4, 1920, 120)),
    { primary: true, newlySelected: true, clockRate: 24_000, ssrc: 200 });
});

test('a full microphone probe can admit a new sustained voice stream', () => {
  const selector = new MicrophoneStreamSelector();
  for (let ssrc = 1; ssrc <= 15; ssrc++) selector.record(packet(ssrc, 112, 0, 0, 8));
  for (let n = 0; n < 4; n++) {
    assert.equal(selector.record(packet(200, 111, n, n * 960, 120)).newlySelected, false);
  }
  assert.deepEqual(selector.record(packet(200, 111, 4, 3840, 120)),
    { primary: true, newlySelected: true, clockRate: 48_000, ssrc: 200 });
});
