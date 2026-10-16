import { mkdir, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionManager } from '../dist/sessions/SessionManager.js';
import { Diagnostics } from '../dist/diagnostics/Diagnostics.js';
import { AudioError } from '../dist/errors/errors.js';
import { FeatureFlagStore } from '../dist/config/FeatureFlagStore.js';
import { VersionManager } from '../dist/version/VersionManager.js';
import { buildInfo } from '../dist/generated/build-info.js';
import { DiagnosticBundleExporter } from '../dist/diagnostics/DiagnosticBundleExporter.js';
const root = await mkdtemp(join(tmpdir(), 'homekit4k-examples-'));
try {
  const sessions = new SessionManager();
  const session = sessions.create('DEVELOPMENT-CAMERA', 'DEVELOPMENT-SOURCE', 'LIVE_CLASSIC', 'SRTP');
  const diagnostics = new Diagnostics();
  diagnostics.error(new AudioError('Development fixture: no real audio operation', {
    code: 'FIXTURE_AUDIO_ERROR', component: 'audio', stage: 'fixture', cameraId: session.cameraId,
    sessionId: session.sessionId, cause: new Error('Development fixture cause'),
  }));
  const flags = new FeatureFlagStore(root);
  const flag = { name: 'audio.classicTimestampFix', cameraId: session.cameraId,
    enabled: await flags.enabled('audio.classicTimestampFix', session.cameraId) };
  const version = new VersionManager(buildInfo).snapshot();
  const snapshot = { overview: { name: 'HOMEKIT 4K ADMIN', phase: 1, state: 'FOUNDATION_ONLY', cameraUiVersion: null,
    nodeVersion: process.version, platform: process.platform, architecture: process.arch, cameras: 0, activeSessions: 1 },
    cameras: [], sessions: sessions.snapshot(), diagnostics: diagnostics.snapshot(), versions: version, featureFlags: await flags.snapshot() };
  const bundle = await new DiagnosticBundleExporter(root).export(snapshot);
  await mkdir('examples', { recursive: true });
  await writeFile('examples/phase1-output.json', JSON.stringify({ evidence: 'DEVELOPMENT_FIXTURE_NOT_PRODUCTION',
    sessionContext: session, structuredLogAndError: diagnostics.snapshot()[0], featureFlag: flag,
    manifest: bundle.manifest, version }, null, 2) + '\n');
  await sessions.closeAll();
  console.log('Generated examples/phase1-output.json from actual foundation calls (development fixture).');
} finally { await rm(root, { recursive: true, force: true }); }
