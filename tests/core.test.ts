import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionManager } from '../src/sessions/SessionManager.ts';
import { backoff, withTimeout } from '../src/sessions/resilience.ts';
import { VideoPolicy } from '../src/media/VideoPolicy.ts';
import { AudioPolicy } from '../src/media/AudioPolicy.ts';
import { MediaPolicy } from '../src/media/MediaPolicy.ts';
import { NativePassthroughVerifier } from '../src/media/NativePassthroughVerifier.ts';
import { StreamProcessingMode } from '../src/types/media.ts';
import { AudioError, RecordingError, TimeoutError, HomeKit4KError } from '../src/errors/errors.ts';
import { StructuredLogger } from '../src/diagnostics/StructuredLogger.ts';
import { RateLimitedLogger } from '../src/diagnostics/RateLimitedLogger.ts';
import { DiagnosticModeStore } from '../src/diagnostics/DiagnosticModeStore.ts';
import { Diagnostics } from '../src/diagnostics/Diagnostics.ts';
import type { LogRecord } from '../src/types/diagnostics.ts';
import { CapabilityResolver } from '../src/capabilities/CapabilityResolver.ts';
import { ServiceMapper } from '../src/services/ServiceMapper.ts';
import { PairingPresenter } from '../src/pairing/PairingPresenter.ts';
test('sessions have unique IDs, generations and detached snapshots', () => {
  const manager = new SessionManager();
  const ids = new Set<string>();
  for (let i = 0; i < 100; i++) ids.add(manager.create('cam', 'main', 'LIVE_CLASSIC', 'SRTP').sessionId);
  assert.equal(ids.size, 100);
  assert.equal(manager.snapshot()[99]!.sessionGeneration, 100);
  const copy = manager.snapshot(); copy[0]!.cameraId = 'tampered';
  assert.equal(manager.snapshot()[0]!.cameraId, 'cam');
});
test('cleanup is idempotent and failing camera does not close another', async () => {
  const manager = new SessionManager();
  const a = manager.create('a', 'main', 'HKSV_RECORDING', 'FMP4');
  const b = manager.create('b', 'main', 'LIVE_WEBRTC', 'WEBRTC');
  const signal = manager.signal(a.sessionId);
  let cleaned = 0;
  manager.own(a.sessionId, () => { cleaned++; throw new Error('fixture failure'); });
  manager.own(a.sessionId, () => { cleaned++; });
  const result = await manager.closeCamera('a');
  assert.equal(result[0]!.status, 'rejected');
  assert.equal(cleaned, 2); assert.equal(signal.aborted, true);
  assert.equal(manager.signal(b.sessionId).aborted, false);
  await manager.close(a.sessionId); assert.equal(cleaned, 2);
  await manager.closeAll(); assert.equal(manager.snapshot().length, 0);
});
test('deadlines and parent cancellation propagate, backoff is bounded', async () => {
  await assert.rejects(withTimeout(() => new Promise(() => undefined), 10), TimeoutError);
  const parent = new AbortController(); parent.abort(new Error('cancelled'));
  await assert.rejects(withTimeout(async () => 'unexpected', 1000, parent.signal), /cancelled/);
  assert.equal(backoff(0), 1000); assert.equal(backoff(50), 30_000);
  assert.throws(() => backoff(-1));
});
test('hung cleanup has a deadline and other resources still close', async () => {
  const manager = new SessionManager(() => new Date(), 10, 10);
  const session = manager.create('a', 'main', 'LIVE_CLASSIC', 'SRTP');
  let released = false;
  manager.own(session.sessionId, () => new Promise(() => undefined));
  manager.own(session.sessionId, () => { released = true; });
  await assert.rejects(manager.close(session.sessionId), error => error instanceof HomeKit4KError &&
    error.context.sessionId === session.sessionId && error.cause instanceof AggregateError);
  assert.equal(released, true); assert.equal(manager.snapshot().length, 0);
});
test('rate limiter bounds distinct groups and rejects no camera by side effect', () => {
  const logger = new RateLimitedLogger(new StructuredLogger(() => undefined), Date.now, 30_000, 3);
  for (let i = 0; i < 20; i++) logger.log({ severity: 'WARN', component: 'test', stage: 'test', cameraId: `camera-${i}`, message: 'same' });
  assert.equal(logger.snapshot().length, 3);
});
test('audio and video default deny, verifier never promotes unvalidated evidence', () => {
  const source = { sourceId: 'main', videoCodec: 'H264', audioCodec: 'PCMA', provenance: 'HOST_DECLARATION' as const };
  assert.equal(new VideoPolicy().decide(source).allowed, false);
  assert.equal(new AudioPolicy().decide(source).allowed, false);
  const result = new MediaPolicy().decide(source);
  assert.notEqual(result.video, result.audio);
  assert.equal(new NativePassthroughVerifier().verify([{ sessionId: 'fixture', observedAt: new Date().toISOString(),
    kind: 'BITSTREAM_COMPARISON', detail: 'unvalidated input' }]).mode, StreamProcessingMode.UNKNOWN_NOT_VERIFIED);
});
test('capabilities remain declarations, service plans respect association and pairing stays unavailable', () => {
  const result = new CapabilityResolver().resolve([{ sourceId: 'source', videoCodec: 'H264', provenance: 'HOST_DECLARATION' }]);
  assert.equal(result[0]!.provenance, 'HOST_DECLARATION');
  const mapped = new ServiceMapper().plan('a', [{ id: 's1', type: 'motion', cameraIds: ['a'] }, { id: 's2', type: 'light', cameraIds: ['b'] }]);
  assert.deepEqual(mapped.map(s => s.id), ['s1']);
  assert.equal(new PairingPresenter().present().available, false);
});
test('error chains retain cause and correlation', () => {
  const cause = new Error('decoder failure');
  const audio = new AudioError('Conversion failed', { code: 'AUDIO_FAILURE', component: 'audio', stage: 'encode', cameraId: 'c', sessionId: 's', cause });
  const error = new RecordingError('Recording failed', { code: 'RECORDING_FAILURE', component: 'recording', stage: 'mux', cause: audio });
  assert.equal(error.cause, audio); assert.equal(audio.cause, cause); assert.equal(audio.context.sessionId, 's');
});
test('structured logger redacts and never assigns native messages to a camera', () => {
  const rows: LogRecord[] = []; const logger = new StructuredLogger(row => rows.push(row));
  logger.log({ severity: 'ERROR', component: 'audio', stage: 'decode', message: 'password=hidden', cameraId: 'c', sessionId: 's' });
  logger.native('native error');
  assert.ok(!JSON.stringify(rows).includes('hidden'));
  assert.equal(rows[0]!.sessionId, 's'); assert.ok(rows[0]!.timestamp);
  assert.equal(rows[1]!.origin, 'unknown'); assert.equal(rows[1]!.cameraId, undefined);
});
test('rate limiting preserves count/first/last and isolates cameras', () => {
  let now = 0; const rows: LogRecord[] = [];
  const logger = new RateLimitedLogger(new StructuredLogger(row => rows.push(row)), () => now);
  const input = { severity: 'ERROR' as const, message: 'Invalid sample 123', component: 'audio', stage: 'encode', errorCode: 'AAC_NON_FINITE_SAMPLE', cameraId: 'a' };
  for (let i = 0; i < 18_342; i++) logger.log(input);
  assert.equal(rows.length, 1); assert.equal(logger.snapshot()[0]!.occurrences, 18_342);
  now = 30_000; logger.log(input); assert.equal(rows.length, 2);
  for (let i = 0; i < 100; i++) logger.log(input);
  assert.equal(rows.length, 2);
  assert.equal(logger.snapshot()[0]!.first, new Date(0).toISOString());
  logger.log({ ...input, cameraId: 'b' }); assert.equal(rows.length, 3);
  logger.flush(); assert.equal(rows.length, 4);
});
test('diagnostic TRACE expires and returns to previous level per camera', () => {
  let now = 0; const modes = new DiagnosticModeStore(() => now);
  modes.set('VERBOSE', 'a'); modes.set('TRACE', 'a', 15);
  assert.equal(modes.get('a'), 'TRACE'); assert.equal(modes.get('b'), 'NORMAL');
  now = 900_000; assert.equal(modes.get('a'), 'VERBOSE');
  assert.throws(() => modes.set('TRACE'));
  modes.set('OFF'); assert.equal(modes.allows('ERROR', 'b'), false);
});
test('diagnostics is bounded and sink failures are isolated', () => {
  const d = new Diagnostics(() => { throw new Error('sink failed'); }, 3);
  for (let i = 0; i < 10; i++) d.logger.log({ severity: 'INFO', component: 'test', stage: 'fixture', message: String(i) });
  assert.equal(d.snapshot().length, 3); assert.equal(d.snapshot()[2]!.message, '9');
});
