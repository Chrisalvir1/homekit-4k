import assert from 'node:assert/strict';
import test from 'node:test';
import { CAMERA_MEDIA_PROFILE_VERSION, mediaProfileDescription, modeForCameraMedia } from '../src/media/CameraMediaProfile.ts';

test('portable media profile selects HKSV3 only from HEVC evidence', () => {
  assert.equal(modeForCameraMedia({ probedCodec: 'HEVC' }), 'HKSV3_LOCAL_HEVC');
  assert.equal(modeForCameraMedia({ declaredCodec: 'h.265' }), 'HKSV3_LOCAL_HEVC');
  assert.equal(modeForCameraMedia({ probedCodec: 'UNKNOWN', declaredCodec: 'HEVC' }), 'HKSV3_LOCAL_HEVC');
  assert.equal(modeForCameraMedia({ declaredCodec: 'unknown' }), undefined);
});

test('portable media profile selects classic HKSV only from H.264 evidence', () => {
  assert.equal(modeForCameraMedia({ probedCodec: 'H264' }), 'CLASSIC_H264');
  assert.equal(modeForCameraMedia({ declaredCodec: 'avc' }), 'CLASSIC_H264');
  assert.equal(modeForCameraMedia({ probedCodec: 'unknown', declaredCodec: 'H264' }), 'CLASSIC_H264');
  assert.equal(modeForCameraMedia({ probedCodec: 'HEVC', declaredCodec: 'H264' }), 'HKSV3_LOCAL_HEVC');
  assert.equal(modeForCameraMedia({}), undefined);
});

test('portable HEVC policy is versioned and contains no camera identity', () => {
  assert.equal(CAMERA_MEDIA_PROFILE_VERSION, 1);
  assert.match(mediaProfileDescription('HKSV3_LOCAL_HEVC'), /HEVC\/HKSV3 profile v1/u);
  assert.doesNotMatch(mediaProfileDescription('HKSV3_LOCAL_HEVC'), /IPCAM|Vimtag|192\.168/u);
});
