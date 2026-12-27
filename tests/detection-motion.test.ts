import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDetectionMotion, detectionCategories, detectionSegmentSignature, freshVisualCue, observeMovingState } from '../src/accessories/DetectionMotion.ts';

test('diagnostics distinguish SDK vehicle/animal observations without retaining detector identities', () => {
  assert.deepEqual(detectionCategories({ types: ['motion'], segments: [{ detections: [
    { label: 'car' }, { label: 'dog' }, { label: 'person' }, { label: 'custom-name' },
  ] }] }), ['animal', 'person', 'vehicle']);
  assert.deepEqual(detectionCategories({ types: ['audio'] }), []);
});

test('visual SDK events accept detector labels without person-only filtering', () => {
  for (const label of ['person', 'car', 'truck', 'dog', 'cat', 'bird', 'custom-detector-object']) {
    const active = new Set<string>();
    assert.equal(applyDetectionMotion(active, 'segment-start', { id: 'event', types: [], segments: [{ detections: [{ label }] }] }), true);
    assert.equal(active.has('event'), true);
    applyDetectionMotion(active, 'segment-update', { id: 'event', segments: [{ detections: [{ label }] }] });
    assert.equal(active.size, 1);
    applyDetectionMotion(active, 'segment-end', { id: 'event', segments: [{ detections: [{ label }] }] });
    assert.equal(active.size, 0, 'segment-end releases motion so long-lived aggregate events do not saturate Apple TV slots');
    assert.equal(applyDetectionMotion(active, 'segment-start', { id: 'event', segments: [{ detections: [{ label }] }] }), true);
    applyDetectionMotion(active, 'end', { id: 'event', types: ['audio'] });
    assert.equal(active.size, 0, 'terminal event releases motion even without matching labels');
  }
});

test('motion event bridge isolates cameras, overlapping events and nonvisual triggers', () => {
  const first = new Set<string>(); const otherCamera = new Set<string>();
  applyDetectionMotion(first, 'start', { id: 'a', types: ['motion'] });
  applyDetectionMotion(first, 'start', { id: 'b', triggers: [{ type: 'line-crossing' }] });
  applyDetectionMotion(first, 'end', { id: 'a' });
  assert.deepEqual([...first], ['b']);
  assert.equal(applyDetectionMotion(otherCamera, 'start', { id: 'audio', types: ['audio'], triggers: [{ type: 'audio' }] }), false);
  assert.equal(otherCamera.size, 0);
  applyDetectionMotion(first, 'end', {});
  assert.equal(first.size, 0);
});

test('OpenCV and CoreML direct detections and specific animal/vehicle types trigger motion', () => {
  const active = new Set<string>();
  assert.equal(applyDetectionMotion(active, 'start', { id: 'dog-event', types: ['dog'] }), true);
  assert.equal(active.has('dog-event'), true);
  assert.equal(applyDetectionMotion(active, 'start', { id: 'car-event', types: ['opencv'], detections: [{ label: 'car' }] }), true);
  assert.equal(active.has('car-event'), true);
  assert.equal(applyDetectionMotion(active, 'start', { id: 'bird-event', types: ['coreml'], segments: [{ attributes: [{ type: 'bird', label: 'falcon' }] }] }), true);
  assert.equal(active.has('bird-event'), true);
  assert.deepEqual(detectionCategories({ detections: [{ label: 'cat' }], types: ['vehicle'] }), ['animal', 'vehicle']);
});

test('SDK trigger fallback requires a quiet interval, not a steady series of timestamps', () => {
  let last = 100_000;
  for (let i = 1; i <= 1650; i++) {
    const cue = freshVisualCue({ triggers: [{ type: 'motion', lastSeen: last + 1000 }] }, 100_000, last);
    assert.equal(cue.reason, undefined);
    last = cue.lastSeen;
  }
  assert.equal(freshVisualCue({ triggers: [{ type: 'motion', lastSeen: last + 5000 }] }, 100_000, last).reason, 'resumed-trigger');
  assert.equal(freshVisualCue({ triggers: [{ type: 'audio', firstSeen: last + 5000 }] }, 100_000, last).reason, undefined);
  assert.equal(freshVisualCue({ triggers: [{ type: 'motion', occurrences: [[500, last + 5000]],
    lastSeen: last + 5000 }] }, 100_000, last).reason, undefined);
  assert.equal(freshVisualCue({ triggers: [{ type: 'line-crossing', firstSeen: last + 1 }] }, 100_000, last).reason, 'occurrence');
});

test('a fresh object trigger can rearm a stale aggregate without replaying old occurrences', () => {
  for (const type of ['person', 'Vehicle', 'dog', 'animal']) {
    assert.equal(freshVisualCue({ triggers: [{ type, occurrences: [[101, 105]] }] }, 100, 100).reason, 'occurrence');
    assert.equal(freshVisualCue({ triggers: [{ type, occurrences: [[90, 105]] }] }, 100, 100).reason, undefined);
    // Out-of-order (newest-first) occurrences array must still detect the fresh burst > 100.
    assert.equal(freshVisualCue({ triggers: [{ type, occurrences: [[102, 106], [80, 95]] }] }, 100, 100).reason, 'occurrence');
  }
});

test('detectionSegmentSignature stays stable on repeated static updates and changes when attributes grow', () => {
  const baseEvent = {
    segmentIndex: 3,
    segments: [{
      detections: [{ label: 'vehicle', maxCount: 6, moving: false }],
      attributes: [{ type: 'clip', label: 'vehicle' }],
    }],
  };
  const sameEvent = {
    segmentIndex: 3,
    segments: [{
      detections: [{ label: 'vehicle', maxCount: 6, moving: false }],
      attributes: [{ type: 'clip', label: 'vehicle' }],
    }],
  };
  const newObjectAttr = {
    segmentIndex: 3,
    segments: [{
      detections: [{ label: 'vehicle', maxCount: 6, moving: false }],
      attributes: [{ type: 'clip', label: 'vehicle' }, { type: 'clip', label: 'person' }],
    }],
  };
  assert.equal(detectionSegmentSignature(baseEvent), detectionSegmentSignature(sameEvent));
  assert.notEqual(detectionSegmentSignature(baseEvent), detectionSegmentSignature(newObjectAttr));
});

test('observeMovingState distinguishes explicit true, explicit false, and absent moving metadata', () => {
  assert.equal(observeMovingState({}), undefined);
  assert.equal(observeMovingState({ types: ['person'], triggers: [{ type: 'motion', lastSeen: 100 }] }), undefined);
  assert.equal(observeMovingState({ segments: [{ detections: [{ label: 'person' }] }] }), undefined);
  assert.equal(observeMovingState({ segments: [{ detections: [{ label: 'person', moving: false }] }] }), false);
  assert.equal(observeMovingState({
    segments: [{ detections: [{ label: 'vehicle', moving: false }, { label: 'person', moving: true }] }],
  }), true);
});
