import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProbeStream } from '@camera.ui/sdk';
import { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
import { SourceInspector } from '../src/media/SourceInspector.ts';
import { SourceSelector } from '../src/media/SourceSelector.ts';
import { VideoCapabilityResolver } from '../src/media/VideoCapabilityResolver.ts';
import { VideoPolicy } from '../src/media/VideoPolicy.ts';
import { NativePassthroughVerifier } from '../src/media/NativePassthroughVerifier.ts';
import { NativeVideoEngine } from '../src/media/NativeVideoEngine.ts';
import { VideoEvidenceCollector } from '../src/media/VideoEvidenceCollector.ts';
import { VideoSessionManager } from '../src/media/VideoSessionManager.ts';
import { StreamProcessingMode, type VideoEvidence, type VideoRouteCapabilities, type VideoSourceInspection } from '../src/types/media.ts';
import { mockHost, temporary } from './helpers.ts';

const probe = (codec: 'H264' | 'H265', profile: string, level: number, resolution = '1920-1080'): ProbeStream => ({
  sdp: `v=0\r\nm=video 9 RTP/AVP 96\r\na=rtpmap:96 ${codec}/90000\r\na=framesize:96 ${resolution}\r\na=framerate:25\r\nb=AS:4000\r\na=fmtp:96 profile-level-id=640033`,
  audio: [], video: [{ codec, ffmpegCodec: codec === 'H264' ? 'h264' : 'hevc', direction: 'recvonly',
    properties: { clockRate: 90_000, payloadType: 96, profile, level } }],
});
const source = (codec: 'H264' | 'HEVC', role: VideoSourceInspection['role'], sourceId: string = role): VideoSourceInspection => ({
  sourceId, role, roles: [role], codec: { value: codec, provenance: 'PROBED', observedAt: '2026-01-01T00:00:00.000Z' },
  width: { value: 1920, provenance: 'PROBED' }, height: { value: 1080, provenance: 'PROBED' },
  inspectedAt: '2026-01-01T00:00:00.000Z', probeStatus: 'AVAILABLE', warnings: [],
});
const route: VideoRouteCapabilities = { route: 'CLASSIC_CAMERA', implementationReady: true, source: 'unit-test explicit contract', supportedCodecs: ['H264'] };

test('SourceInspector keeps Camera.UI declarations distinct from probed metadata and drops raw SDP', () => {
  const inspector = new SourceInspector();
  const declared = inspector.inspect({ sourceId: 'src', role: 'HIGH', declaredCodec: 'HEVC' });
  assert.equal(declared.codec?.provenance, 'DECLARED'); assert.equal(declared.width, undefined);
  const inspected = inspector.inspect({ sourceId: 'src', role: 'HIGH', declaredCodec: 'H264', probe: probe('H264', 'High', 51) });
  assert.equal(inspected.codec?.value, 'H264'); assert.equal(inspected.codec?.provenance, 'PROBED');
  assert.equal(inspected.width?.value, 1920); assert.equal(inspected.height?.value, 1080);
  assert.equal(inspected.fps?.value, 25); assert.equal(inspected.bitrate?.value, 4_000_000);
  assert.equal(inspected.profile?.value, 'High'); assert.equal(inspected.level?.value, '5.1');
  assert.equal(JSON.stringify(inspected).includes('sdp'), false);
});

test('SourceInspector derives H.264 dimensions from the probed SPS when Camera.UI omits framesize', () => {
  const result = new SourceInspector().inspect({ sourceId: 'lab', role: 'DEFAULT', probe: {
    sdp: 'v=0\r\nm=video 9 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\n', audio: [],
    video: [{ codec: 'H264', ffmpegCodec: 'h264', direction: 'recvonly', properties: {
      clockRate: 90_000, payloadType: 96, fmtpInfo: { payload: 96,
        config: 'packetization-mode=1;profile-level-id=42001f;sprop-parameter-sets=Z0IAH5WoFAFuQA==,aM4G4g==' },
    } }],
  } });
  assert.equal(result.width?.value, 1280);
  assert.equal(result.height?.value, 720);
  assert.equal(result.width?.provenance, 'PROBED');
  assert.equal(result.height?.provenance, 'PROBED');
});

test('SourceSelector records fallback and never invents route compatibility', () => {
  const selector = new SourceSelector();
  const high = source('HEVC', 'HIGH', 'high-src'); const low = source('H264', 'LOW', 'low-src');
  const result = selector.select([high, low], 'HIGH', route);
  assert.equal(result.selected?.sourceId, 'low-src');
  assert.match(result.reason, /fallback is explicit/);
  assert.deepEqual(result.alternatives, ['HIGH:high-src']);
  assert.equal(new VideoCapabilityResolver().resolve(high, undefined), 'UNKNOWN');
  assert.equal(new VideoCapabilityResolver().resolve(high, { ...route, supportedCodecs: ['H264', 'HEVC'] }), 'SUPPORTED');
});

test('VideoPolicy defaults unknown and rejects incompatible video without offering transcoding', () => {
  const policy = new VideoPolicy();
  const input = source('HEVC', 'HIGH');
  const noRoute = policy.decidePlan(input, { cameraId: 'cam', requestedRole: 'HIGH', requestedRoute: 'SECURE_VIDEO' });
  assert.equal(noRoute.processing, StreamProcessingMode.UNKNOWN_NOT_VERIFIED);
  assert.equal(noRoute.reasonCode, 'ROUTE_NOT_READY'); assert.equal(noRoute.allowed, false);
  const incompatible = policy.decidePlan(input, { cameraId: 'cam', requestedRole: 'HIGH', requestedRoute: 'CLASSIC_CAMERA',
    routeCapabilities: { ...route, supportedCodecs: ['H264'] } });
  assert.equal(incompatible.processing, StreamProcessingMode.UNKNOWN_NOT_VERIFIED);
  assert.equal(incompatible.allowed, false); assert.equal(incompatible.requiresConsent, false);
  assert.equal(incompatible.reasonCode, 'WHY_INCOMPATIBLE');
  assert.match(incompatible.reason, /only audio may be transcoded/);
  const compatible = policy.decidePlan(source('H264', 'HIGH'), { cameraId: 'cam', requestedRole: 'HIGH',
    requestedRoute: 'CLASSIC_CAMERA', routeCapabilities: route });
  assert.equal(compatible.processing, StreamProcessingMode.UNKNOWN_NOT_VERIFIED);
  assert.equal(compatible.allowed, false); assert.equal(compatible.reasonCode, 'EVIDENCE_INSUFFICIENT');
});

test('Passthrough verifier requires processing trace and matching normalized access-unit evidence', () => {
  const verifier = new NativePassthroughVerifier(); const now = new Date().toISOString();
  const digest = 'a'.repeat(64);
  const comparison: VideoEvidence = { sessionId: 's', observedAt: now, kind: 'BITSTREAM_COMPARISON',
    normalization: ['RTP_PACKETIZATION', 'TIMESTAMPS'], inputAccessUnitDigest: digest, outputAccessUnitDigest: digest, matchedAccessUnits: 3 };
  assert.equal(verifier.verify([comparison]).mode, StreamProcessingMode.UNKNOWN_NOT_VERIFIED);
  assert.equal(verifier.verify([comparison, { sessionId: 's', observedAt: now, kind: 'PROCESSING_TRACE', operation: 'PACKET_COPY' }]).mode,
    StreamProcessingMode.VERIFIED_PASSTHROUGH);
  assert.equal(verifier.verify([comparison, { sessionId: 's', observedAt: now, kind: 'PROCESSING_TRACE', operation: 'REMUX' }]).mode,
    StreamProcessingMode.REMUX_REPACKETIZATION);
  assert.equal(verifier.verify([{ ...comparison, outputAccessUnitDigest: 'b'.repeat(64) },
    { sessionId: 's', observedAt: now, kind: 'PROCESSING_TRACE', operation: 'PACKET_COPY' }]).mode,
  StreamProcessingMode.UNKNOWN_NOT_VERIFIED);
  assert.equal(verifier.verify([comparison,
    { sessionId: 'other', observedAt: now, kind: 'PROCESSING_TRACE', operation: 'PACKET_COPY' }]).mode,
  StreamProcessingMode.UNKNOWN_NOT_VERIFIED);
  assert.equal(verifier.verify([{ sessionId: 's', observedAt: now, kind: 'PROCESSING_TRACE', operation: 'ENCODER' }]).mode,
    StreamProcessingMode.VIDEO_TRANSCODING);
});

test('verifier classifies fixture-matched compressed output as repacketization without inventing a processing trace', () => {
  const verifier = new NativePassthroughVerifier(); const observedAt = new Date().toISOString();
  const evidence: VideoEvidence = { sessionId: 'capture-1', observedAt, kind: 'SOURCE_OUTPUT_COMPARISON', fixtureId: 'h264-720p',
    outputFormat: 'RTP', codec: 'H264', status: 'VERIFIED', sourceAuCount: 150, outputAuCount: 147,
    matchedAuCount: 147, mismatchedAuCount: 0, mismatchCount: 0, unmatchedAuCount: 0, incompleteAuCount: 0, lostPacketCount: 0, matchRatio: 0.98,
    consecutiveMatchCount: 147, matchDurationMs: 4900, distinctMatchedAuCount: 145, hasAlignedKeyframe: true,
    sourceSequenceDigest: 'a'.repeat(64), outputSequenceDigest: 'b'.repeat(64), processingTraceState: 'NOT_EXPOSED',
    reason: 'bounded source/output identity match' };
  assert.deepEqual(verifier.verify([evidence], 'capture-1'), {
    mode: StreamProcessingMode.REMUX_REPACKETIZATION, verified: true,
    reason: 'At least 30 consecutive normalized source/output AUs, including a keyframe, match for one correlated session. The compressed video content was preserved; internal processing trace is not exposed.',
  });
  assert.equal(verifier.verify([{ ...evidence, sessionId: 'other' }], 'capture-1').mode, StreamProcessingMode.UNKNOWN_NOT_VERIFIED);
  assert.equal(verifier.verify([{ ...evidence, status: 'OBSERVED', consecutiveMatchCount: 12 }], 'capture-1').mode, StreamProcessingMode.UNKNOWN_NOT_VERIFIED);
  const mismatchReason = 'Output contains VCL AU digests that do not occur in the selected fixture.';
  assert.deepEqual(verifier.verify([{ ...evidence, status: 'MISMATCHED', mismatchCount: 4, reason: mismatchReason }], 'capture-1'), {
    mode: StreamProcessingMode.UNKNOWN_NOT_VERIFIED, verified: false, reason: mismatchReason,
  });
  assert.equal(verifier.verify([evidence, { sessionId: 'capture-1', observedAt, kind: 'PROCESSING_TRACE', operation: 'ENCODER' }], 'capture-1').mode,
    StreamProcessingMode.VIDEO_TRANSCODING);
});

test('video evidence is bounded, correlated, and contains only metadata digests', () => {
  const collector = new VideoEvidenceCollector(2, 1); const observedAt = new Date().toISOString();
  const event: VideoEvidence = { sessionId: 's1', observedAt, kind: 'PROCESSING_TRACE', operation: 'PACKET_COPY' };
  collector.add(event); collector.add({ ...event, operation: 'REMUX' });
  assert.equal(collector.forSession('s1').length, 1);
  assert.deepEqual(collector.forSession('s1'), [event]);
  assert.throws(() => collector.add({ sessionId: 's2', observedAt, kind: 'BITSTREAM_COMPARISON', normalization: [],
    inputAccessUnitDigest: 'bad', outputAccessUnitDigest: 'bad', matchedAccessUnits: 1 }));
});

test('H.264 and HEVC resolution matrix is modeled without inferring capabilities from resolution', () => {
  const inspector = new SourceInspector(); const levels = [
    ['H264', 'H264', 'Baseline', 31, '1280-720'], ['H264', 'H264', 'High', 40, '1920-1080'],
    ['H264', 'H264', 'High', 51, '2560-1440'], ['HEVC', 'H265', 'Main', 40, '1920-1080'],
    ['HEVC', 'H265', 'Main', 51, '2560-1440'], ['HEVC', 'H265', 'Main 10', 60, '3840-2160'],
  ] as const;
  const rows = levels.map(([, actual, profile, level, dimensions], index) => inspector.inspect({
    sourceId: `fixture-${index}`, role: 'HIGH', probe: probe(actual, profile, level, dimensions),
  }));
  assert.deepEqual(rows.map(row => [row.codec?.value, row.width?.value, row.height?.value]), [
    ['H264', 1280, 720], ['H264', 1920, 1080], ['H264', 2560, 1440],
    ['HEVC', 1920, 1080], ['HEVC', 2560, 1440], ['HEVC', 3840, 2160],
  ]);
  assert.deepEqual(rows.map(row => row.codec?.value), levels.map(([expected]) => expected));
  assert.ok(rows.every(row => row.width?.provenance === 'PROBED' && row.level?.provenance === 'PROBED'));
  for (const routeName of ['CLASSIC_CAMERA', 'MULTI_TIER_RTP', 'WEBRTC', 'SECURE_VIDEO'] as const) {
    for (const row of rows) {
      const decision = new VideoPolicy().decidePlan(row, { cameraId: 'fixture-camera', requestedRole: 'HIGH', requestedRoute: routeName });
      assert.equal(decision.reasonCode, 'ROUTE_NOT_READY', `${routeName}:${row.codec?.value}:${row.width?.value} must stay unknown`);
      assert.equal(decision.processing, StreamProcessingMode.UNKNOWN_NOT_VERIFIED);
    }
  }
});

test('NativeVideoEngine plans video-only, isolates sources and caches only sanitized inspections', async () => {
  let now = 1_000; let probes = 0;
  const host = {
    videoSources: () => [{ sourceId: 'src', role: 'DEFAULT' as const, roles: ['DEFAULT' as const, 'HIGH' as const], declaredCodec: 'H264' }],
    probeVideoSource: async () => { probes++; return probe('H264', 'High', 51); },
    reportDiagnostic: () => undefined,
  } as unknown as CameraUiAdapter;
  const engine = new NativeVideoEngine(host, new SourceInspector(), new SourceSelector(), new VideoPolicy(), new VideoEvidenceCollector(), () => now);
  const plan = await engine.plan({ cameraId: 'cam', requestedRole: 'HIGH', route: 'CLASSIC_CAMERA' });
  assert.equal(plan.audioEnabled, false); assert.equal(plan.state, 'CREATED');
  assert.equal(plan.decision.processing, StreamProcessingMode.UNKNOWN_NOT_VERIFIED);
  assert.match(plan.warnings.join(' '), /does not open streams/);
  const inspected = await engine.inspectCamera('cam', { probeSourceId: 'src' });
  assert.equal(probes, 1); assert.equal(inspected[0]!.profile?.value, 'High');
  assert.deepEqual(inspected[0]!.roles, ['DEFAULT', 'HIGH']);
  await engine.inspectCamera('cam'); assert.equal(probes, 1);
  now += 301_000; await engine.inspectCamera('cam', { probeSourceId: 'src' }); assert.equal(probes, 2);
  engine.stopPlan(plan.sessionId); assert.equal(engine.snapshot()[0]!.state, 'STOPPED');
  engine.clear(); assert.deepEqual(engine.snapshot(), []);
});

test('NativeVideoEngine represents zero-source plans without fabricated source IDs', async () => {
  const host = { videoSources: () => [], probeVideoSource: async () => undefined } as unknown as CameraUiAdapter;
  const engine = new NativeVideoEngine(host);
  const plan = await engine.plan({ cameraId: 'empty-camera', requestedRole: 'DEFAULT', route: 'CLASSIC_CAMERA' });
  assert.equal(plan.sourceId, undefined);
  assert.equal(plan.decision.reasonCode, 'NO_SOURCE');
  assert.equal(plan.decision.allowed, false);
  engine.clear();
});

test('VideoSessionManager enforces isolated lifecycle transitions and idempotent cleanup', async () => {
  const manager = new VideoSessionManager();
  const host = { videoSources: () => [], probeVideoSource: async () => undefined } as unknown as CameraUiAdapter;
  const engine = new NativeVideoEngine(host);
  const plan = await engine.plan({ cameraId: 'camera-a', requestedRole: 'DEFAULT', route: 'CLASSIC_CAMERA' });
  manager.add(plan);
  assert.throws(() => manager.transition(plan.sessionId, 'STREAMING'), /Invalid video session transition/);
  assert.equal(manager.transition(plan.sessionId, 'PREPARING').state, 'PREPARING');
  assert.equal(manager.transition(plan.sessionId, 'READY').state, 'READY');
  assert.equal(manager.transition(plan.sessionId, 'STREAMING').state, 'STREAMING');
  assert.equal(manager.fail(plan.sessionId, { code: 'SOURCE_TIMEOUT', message: 'probe timed out rtsp://alice:secret@camera.local/live' }).state, 'FAILED');
  const failed = manager.snapshot()[0]!;
  assert.equal(failed.errors[0]!.code, 'SOURCE_TIMEOUT');
  assert.doesNotMatch(failed.errors[0]!.message, /alice|secret/);
  assert.match(failed.errors[0]!.message, /\[REDACTED\]/);
  assert.equal(failed.cameraId, 'camera-a');
  assert.equal(manager.stop(plan.sessionId)?.state, 'STOPPED');
  assert.equal(manager.stop(plan.sessionId)?.state, 'STOPPED');
  assert.equal(manager.stop('missing'), undefined);
  manager.clear(); engine.clear();
  assert.deepEqual(manager.snapshot(), []);
});

test('CameraUiAdapter probe wrapper is source-scoped, limited, bounded and cancellation aware', async () => {
  const t = await temporary();
  try {
    const host = mockHost(t.root); const adapter = new CameraUiAdapter(host.api, host.logger);
    let receivedConfig: unknown; let never = false; const resolvePending: Array<(value: ProbeStream) => void> = [];
    const src = { _id: 's', name: 'high', role: 'high-resolution', videoCodec: 'H264', backchannelAudioCodec: 'PCMA', backchannelDisabled: false,
      probeStream: async (config: unknown) => { receivedConfig = config; return never
        ? new Promise<ProbeStream>(resolve => { resolvePending.push(resolve); }) : probe('H264', 'High', 40); } };
    const camera = { id: 'cam', name: 'lab', connected: true, sources: [src], streamSource: src,
      highResolutionSource: src, midResolutionSource: undefined, lowResolutionSource: undefined };
    adapter.attach(camera as never);
    assert.deepEqual(adapter.videoSources('cam')[0]!.roles, ['DEFAULT', 'HIGH']);
    const microphone = await adapter.probeBackchannel('cam', 's', { refresh: true });
    assert.deepEqual(receivedConfig, { video: false, audio: false, microphone: true });
    assert.deepEqual(microphone, { supported: true, codec: 'PCMA', disabled: false });
    await adapter.probeVideoSource('cam', 's');
    assert.deepEqual(receivedConfig, { video: true, audio: false, microphone: false });
    never = true;
    await assert.rejects(adapter.probeVideoSource('cam', 's', { timeoutMs: 5 }), /deadline/i);
    await assert.rejects(adapter.probeVideoSource('cam', 's', { timeoutMs: 5 }), /deadline/i);
    await assert.rejects(adapter.probeVideoSource('cam', 's'), /capacity/i);
    for (const resolve of resolvePending) resolve(probe('H264', 'High', 40));
    await new Promise(resolve => setImmediate(resolve));
    const controller = new AbortController(); controller.abort(new Error('cancelled'));
    await assert.rejects(adapter.probeVideoSource('cam', 's', { signal: controller.signal }), /cancelled/);
    await assert.rejects(adapter.probeVideoSource('other', 's'), /Unknown camera source/);
    never = false; await adapter.probeVideoSource('cam', 's');
    adapter.clear();
  } finally { await t.close(); }
});

test('a fresh H.264 probe missing dimensions measures a decoded frame of the selected source', async () => {
  const measured: string[] = [];
  const host = {
    videoSources: () => [{ sourceId: 'p2p', role: 'HIGH', roles: ['HIGH'] }],
    probeVideoSource: async () => ({
      ...probe('H264', 'High', 40),
      sdp: 'v=0\r\nm=video 9 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\n',
    }),
    measureVideoFrame: async (_id: string, source: string) => {
      measured.push(source);
      return { width: 640, height: 360 };
    },
    reportDiagnostic: () => undefined,
  } as unknown as CameraUiAdapter;
  const engine = new NativeVideoEngine(host);
  const [result] = await engine.inspectCamera('ring', { probeSourceId: 'p2p', refresh: true });
  assert.deepEqual(measured, ['p2p']);
  assert.equal(result?.codec?.value, 'H264');
  assert.equal(result?.width?.value, 640);
  assert.equal(result?.height?.value, 360);
  assert.equal(result?.width?.provenance, 'PROBED');
});
