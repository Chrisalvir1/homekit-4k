import type { CameraDeviceSource } from '@camera.ui/sdk';
import { readFile, mkdir, writeFile, realpath } from 'node:fs/promises';
import { dirname, join, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { AudioSourceInspector } from '../audio/AudioSourceInspector.ts';
import { AudioRtpInspector } from '../audio/AudioRtpInspector.ts';
import { AudioRecordingInspector } from '../audio/AudioRecordingInspector.ts';
import { muxSyntheticAacRecording } from '../audio/AudioRecordingMuxer.ts';
import { parseAacRtp } from '../audio/AacRtpPacket.ts';
import { isoBoxes } from '../audio/IsoBmff.ts';
import { syntheticOpusOgg } from '../audio/SyntheticOpusOgg.ts';
import { H264RtpAssembler } from '../media/H264RtpAssembler.ts';
import { HevcRtpAssembler } from '../media/HevcRtpAssembler.ts';
import { Fmp4Inspector } from '../media/Fmp4Inspector.ts';
import { SourceBitstreamExtractor } from '../media/SourceBitstreamExtractor.ts';
import { AccessUnitMatcher } from '../media/AccessUnitMatcher.ts';
import { verifyAudioFixture } from '../audio/AudioFixtureProvenance.ts';
import { audioFixtureManifestBase64, fixtureManifestBase64 } from '../generated/build-info.ts';
import { withTimeout } from '../sessions/resilience.ts';
import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';
import type { AudioCapturePort, AudioLabRequest } from '../audio/NativeAudioEngine.ts';
import type { AudioSessionEvidence } from '../audio/AudioSessionEvidence.ts';
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const end = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); resolve(); };
    const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
    const timer = setTimeout(end, ms); if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
  });
}
/** Explicit synthetic-only SDK captures. Never publishes HAP or changes a camera source. */
export class CameraUiAudioAdapter implements AudioCapturePort {
  constructor(private readonly source: (cameraId: string, sourceId: string) => CameraDeviceSource) {}
  async capture(request: AudioLabRequest, identity: { runId: string; attemptId: string; sessionId: string }, signal: AbortSignal): Promise<AudioSessionEvidence> {
    const started = performance.now(), cpu = process.cpuUsage();
    const target = request.target;
    const evidence: AudioSessionEvidence = { schemaVersion: 1, ...identity, cameraId: request.cameraId, sourceId: request.sourceId,
      provenanceState: 'NOT_CHECKED', fixture: request.fixture, route: target.route, transport: target.codec === 'OPUS' ? 'CAMERA_UI_RAW_RTP' : 'CAMERA_UI_FMP4',
      inputCodec: request.fixture.codec, inputSampleRate: request.fixture.sampleRate, inputChannels: request.fixture.channels,
      requestedCodec: target.codec, inputDuration: request.fixture.durationMs,
      resampling: request.fixture.sampleRate !== target.sampleRate ? 'REQUESTED' : 'NOT_REQUESTED',
      encoding: request.fixture.codec !== target.codec ? 'REQUESTED' : 'NOT_REQUESTED', videoProcessing: 'UNKNOWN_NOT_VERIFIED',
      classification: 'UNKNOWN_NOT_VERIFIED', result: 'UNKNOWN', startedAt: new Date().toISOString(), stages: [],
      signalAnalysis: 'PENDING_EXTERNAL_SYNTHETIC_DECODE', warnings: ['Synthetic raw RTP/FMP4 only. HomeKit transports and internal host processing trace are not exposed.'] };
    const stage = async <T>(name: string, operation: () => Promise<T>, timeout = 15000): Promise<T> => {
      const start = performance.now();
      try { const result = await withTimeout(operation, timeout, name === 'STOP_SESSION' ? undefined : signal);
        evidence.stages.push({ stage: name, status: 'COMPLETE', durationMs: performance.now() - start }); return result;
      } catch (error) { evidence.stages.push({ stage: name, status: 'FAILED', durationMs: performance.now() - start }); throw error; }
    };
    try {
      const directory = await realpath(request.labDirectory);
      if (basename(directory) !== 'audio' || basename(dirname(directory)) !== '.lab-artifacts') throw new Error('Audio lab directory is not the designated synthetic fixture directory');
      evidence.fixture = await stage('FIXTURE_PREFLIGHT', () => verifyAudioFixture(directory, request.fixture.fixtureId, Buffer.from(audioFixtureManifestBase64, 'base64')));
      evidence.provenanceState = 'VERIFIED';
      const videoManifest = JSON.parse(Buffer.from(fixtureManifestBase64, 'base64').toString('utf8'));
      const entry = videoManifest.fixtures.find((f: { fixtureId: string }) => f.fixtureId === request.videoFixtureId);
      if (!entry || basename(entry.filename) !== entry.filename) throw new Error('Unknown video fixture');
      const videoBytes = await readFile(join(dirname(directory), 'fixtures', entry.filename));
      if (hash(videoBytes) !== entry.sha256) throw new Error('Video fixture SHA mismatch');
      const original = SourceBitstreamExtractor.extract(entry.fixtureId, videoBytes, entry.fps);
      const videoCodec = original.codec;
      const source = this.source(request.cameraId, request.sourceId);
      const probe = await stage('INPUT_AUDIO_PROBE', () => source.probeStream({ video: false, audio: true, microphone: false }, true));
      const observedInput = new AudioSourceInspector().inspect(source._id, probe).find(a => a.codec === request.fixture.codec);
      if (!observedInput || observedInput.channels !== request.fixture.channels ||
        (request.fixture.codec !== 'OPUS' && observedInput.sampleRate !== request.fixture.sampleRate)) throw new Error('Input audio declaration does not match the selected synthetic fixture');
      const url = source.generateRTSPUrl({ video: true, audio: true, backchannel: false });
      let output: Buffer | undefined;
      const outputDigests: string[] = [], outputKeyframes: number[] = [];
      let lost = 0, incomplete = 0;
      const useAacRtp = target.codec === 'AAC' && request.recordingBackend !== 'HOST_FMP4_AAC_EXPERIMENTAL';
      if (target.codec === 'OPUS' || useAacRtp) {
        if (useAacRtp) evidence.transport = 'CAMERA_UI_RTP_TO_AUDIO_FMP4';
        const session = source.createRtpSession(url), audio = new AudioRtpInspector(target.codec, 48000, target.channels, useAacRtp ? 112 : 111, useAacRtp ? 1024 : undefined);
        const video = videoCodec === 'h264' ? new H264RtpAssembler() : new HevcRtpAssembler();
        const payloads: Buffer[] = []; let totalBytes = 0, captureError: unknown;
        const subscriptions = [session.onAudioRtp.subscribe(packet => {
          try { audio.push(packet); totalBytes += packet.payload.byteLength; if (totalBytes > 2_000_000 || payloads.length >= 1024) throw new Error('Synthetic audio sample exceeded memory limit'); payloads.push(...useAacRtp ? parseAacRtp(packet.payload).map(b => Buffer.from(b)) : [Buffer.from(packet.payload)]); }
          catch (error) { captureError = error; }
        }), session.onVideoRtp.subscribe(packet => {
          try { video.push({ payload: packet.payload, timestamp: packet.header.timestamp, sequenceNumber: packet.header.sequenceNumber, marker: packet.header.marker }); }
          catch (error) { captureError = error; }
        }), session.onError.subscribe(error => { captureError = error; })];
        try {
          await stage('RTP_START_STREAM', () => session.startStream({ video: { codec: videoCodec },
            audio: { codec: useAacRtp ? 'aac' : 'opus', sampleRate: target.sampleRate, channels: target.channels, frameDuration: target.packetDurationMs,
              payloadType: useAacRtp ? 112 : 111, encoderOptions: useAacRtp ? { profile: 'aac_low', b: String(target.bitrate) } : { b: String(target.bitrate), application: 'lowdelay' } } }));
          await stage('RTP_CAPTURE', () => wait(5000, signal), 6000); if (captureError) throw captureError;
          const result = audio.snapshot(); evidence.clock = result.clock; evidence.packetCount = result.packetCount;
          evidence.sequenceGaps = result.clock.sequenceGaps; evidence.timestampDelta = result.clock.observedTimestampDelta;
          evidence.outputClockRate = 48000; evidence.outputChannels = target.channels; evidence.packetDurationMs = target.packetDurationMs;
          evidence.outputCodec = target.codec; evidence.outputDuration = result.clock.payloadDurationMs;
          evidence.outputAudioSequenceDigest = result.payloadDigest;
          if (!result.packetCount) { evidence.classification = 'AUDIO_MISSING'; throw new Error('AUDIO_MISSING'); }
          if (result.clock.status === 'CLOCK_RATE_MISMATCH') { evidence.classification = 'CLOCK_RATE_MISMATCH'; throw new Error('CLOCK_RATE_MISMATCH'); }
          if (result.clock.status !== 'VERIFIED' || result.malformedPackets || result.unexpectedPayloadTypes || result.ssrcChanges || (target.channels === 1 && result.stereoPackets)) throw new Error('Audio RTP negotiation or continuity mismatch');
          output = useAacRtp ? muxSyntheticAacRecording(payloads, target.sampleRate, target.channels) : syntheticOpusOgg(payloads, target.channels);
          if (useAacRtp) {
            const boxes = isoBoxes(output), first = boxes.find(b => b.type === 'moof')!;
            const track = AudioRecordingInspector.inspectInit(output.subarray(0, first.start));
            let count = 0, duration = 0; const digest = createHash('sha256');
            for (let i = 0; i < boxes.length; i++) if (boxes[i]!.type === 'moof') {
              const mdat = boxes.slice(i + 1).find(b => b.type === 'mdat')!;
              const fragment = AudioRecordingInspector.inspectFragment(output.subarray(boxes[i]!.start, mdat.end), track); count += fragment.count; duration += fragment.durationMs; digest.update(fragment.sampleDigest);
            }
            evidence.recording = { sampleEntry: track.sampleEntry, trackId: track.trackId, timescale: track.timescale, audioSpecificConfig: track.audioSpecificConfig, profile: track.config.profile, sampleRate: track.config.sampleRate, channels: track.config.channels, sampleCount: count, durationMs: duration, continuityErrors: 0, digest: digest.digest('hex') };
            evidence.warnings.push('AAC mono uses the Camera.UI RTP encoder and an independent audio-only fMP4 mux; host FMP4 transcoding forces 44.1kHz stereo.');
          }
          const summary = video.finish(); outputDigests.push(...summary.accessUnitDigests); outputKeyframes.push(...summary.keyframeIndices);
          lost = summary.lostPackets; incomplete = summary.incompleteAccessUnits;
        } finally { subscriptions.forEach(s => s.dispose()); await stage('STOP_SESSION', () => session.stop(), 5000); }
      } else {
        const session = source.createFmp4Session(url); const controller = new AbortController();
        const initPromise = session.initSegment; void initPromise.catch(() => undefined);
        let iterator: AsyncGenerator<Buffer> | undefined; const captured: Buffer[] = [];
        try {
          const start = session.startStream({ supportedVideoCodecs: [videoCodec], supportedAudioCodecs: ['aac'], boxMode: true, fragDuration: 1_000_000 });
          iterator = session.streamBoxes(controller.signal); let pending = iterator.next(); void pending.catch(() => undefined);
          await stage('FMP4_START_STREAM', () => start);
          const init = await stage('WAIT_INIT_SEGMENT', () => initPromise); captured.push(init);
          const audioTrack = AudioRecordingInspector.inspectInit(init), videoTrack = Fmp4Inspector.inspectInit(init);
          const digest = createHash('sha256'); let count = 0, durationMs = 0, previousEnd: number | undefined, continuityErrors = 0, capturedBytes = init.length;
          const deadline = performance.now() + 6500;
          for (let fragment = 0; fragment < 5 && performance.now() < deadline; fragment++) {
            const next = await stage('FMP4_FRAGMENT', () => pending, 8000); if (next.done) break;
            capturedBytes += next.value.length; if (capturedBytes > 16_000_000) throw new Error('Synthetic FMP4 memory bound exceeded');
            captured.push(next.value);
            const a = AudioRecordingInspector.inspectFragment(next.value, audioTrack);
            if (previousEnd !== undefined && a.decodeTime !== previousEnd) continuityErrors++;
            previousEnd = a.endDecodeTime; count += a.count; durationMs += a.durationMs; digest.update(a.sampleDigest);
            const v = Fmp4Inspector.inspectFragment(next.value, videoTrack), offset = outputDigests.length;
            outputDigests.push(...v.accessUnitDigests); outputKeyframes.push(...v.keyframeIndices.map(i => i + offset));
            pending = iterator.next(); void pending.catch(() => undefined);
          }
          evidence.recording = { sampleEntry: audioTrack.sampleEntry, trackId: audioTrack.trackId, timescale: audioTrack.timescale,
            audioSpecificConfig: audioTrack.audioSpecificConfig, profile: audioTrack.config.profile, sampleRate: audioTrack.config.sampleRate,
            channels: audioTrack.config.channels, sampleCount: count, durationMs, continuityErrors, digest: digest.digest('hex') };
          evidence.outputCodec = 'AAC'; evidence.outputChannels = audioTrack.config.channels; evidence.outputDuration = durationMs;
          evidence.outputAudioSequenceDigest = evidence.recording.digest;
          if (!count || continuityErrors) throw new Error('Missing or discontinuous audio recording samples');
          output = Buffer.concat(captured);
        } finally { controller.abort(); await stage('STOP_SESSION', () => session.stop(), 5000); await iterator?.return(undefined); }
      }
      const compared = new AccessUnitMatcher().compare({ fixtureId: original.fixtureId, sessionId: identity.sessionId, codec: videoCodec,
        sourceDigests: original.accessUnits.map(a => a.digest), outputDigests, sourceKeyframeIndices: original.keyframeIndices,
        outputKeyframeIndices: outputKeyframes, fps: original.fps, incompleteAuCount: incomplete, lostPacketCount: lost });
      evidence.videoEvidence = { ...compared, fixtureSha256: entry.sha256 };
      if (compared.status === 'VERIFIED') evidence.videoProcessing = 'REMUX_REPACKETIZATION';
      else evidence.warnings.push('Combined audio capture did not establish video preservation.');
      if (output) {
        const outputFilename = `capture-${identity.attemptId}.${target.codec === 'OPUS' ? 'ogg' : 'mp4'}`;
        const captureDir = join(directory, 'captures'); await mkdir(captureDir, { recursive: true, mode: 0o700 });
        evidence.outputArtifactSha256 = hash(output);
        await writeFile(join(captureDir, outputFilename), output, { mode: 0o600 });
        await writeFile(join(captureDir, `capture-${identity.attemptId}.json`), JSON.stringify({ evidence, outputFilename, videoFixtureId: original.fixtureId }), { mode: 0o600 });
      }
    } catch (cause) {
      const redactor = new SecretRedactor(); const safeError = (value: string) => redactor.text(value).replace(/rtsps?:\/\/[^\s"']+/giu, '[STREAM_URL]').replace(/\/(?:Users|tmp|private)\/[^\s"']+/gu, '[LOCAL_PATH]');
      const message = safeError(cause instanceof Error ? cause.message : String(cause)).slice(0, 500);
      if (evidence.provenanceState === 'NOT_CHECKED') evidence.provenanceState = 'FAILED';
      evidence.result = signal.aborted ? 'ABORTED' : 'FAIL';
      evidence.error = { code: evidence.classification === 'CLOCK_RATE_MISMATCH' ? 'CLOCK_RATE_MISMATCH' : 'AUDIO_CAPTURE_FAILED', message,
        cause: cause instanceof Error && cause.cause instanceof Error ? safeError(cause.cause.message).slice(0, 200) : undefined };
    }
    evidence.completedAt = new Date().toISOString(); const usage = process.cpuUsage(cpu);
    evidence.performance = { wallMs: performance.now() - started, pluginCpuMs: (usage.user + usage.system) / 1000, pluginRssBytes: process.memoryUsage().rss };
    return evidence;
  }
}
