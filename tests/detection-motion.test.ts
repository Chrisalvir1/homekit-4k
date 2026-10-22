import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDetectionMotion, detectionCategories, encodeContributingSensors } from '../src/accessories/DetectionMotion.ts';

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
    assert.equal(active.size, 1, 'segment end is not the end of the aggregate SDK event');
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

test('encodeContributingSensors formats TLV list of sensor UUIDs for HomeKit Secure Video', () => {
  assert.equal(encodeContributingSensors([]).length, 0);
  assert.equal(encodeContributingSensors(['invalid-uuid']).length, 0);
  const encoded = encodeContributingSensors(['5019a1a4-d6e7-4e2c-b2ff-989d60219540']);
  assert.equal(encoded.toString('base64'), 'ARIBEFAZoaTW504ssv+YnWAhlUA=');
});
