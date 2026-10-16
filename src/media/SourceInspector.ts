import type { ProbeStream } from '@camera.ui/sdk';
import type { EvidenceValue, VideoCodec, VideoSourceInspection, VideoSourceRole } from '../types/media.ts';

function codec(value: string | undefined): VideoCodec | undefined {
  if (!value) return undefined;
  const normalized = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (['H264', 'AVC', 'AVC1'].includes(normalized)) return 'H264';
  if (['H265', 'HEVC', 'HVC1', 'HEV1'].includes(normalized)) return 'HEVC';
  if (normalized === 'VP8') return 'VP8';
  if (normalized === 'VP9') return 'VP9';
  if (normalized === 'AV1') return 'AV1';
  if (['JPEG', 'MJPEG'].includes(normalized)) return 'JPEG';
  if (normalized === 'RAW' || normalized === 'RAWVIDEO') return 'RAW';
  return 'UNKNOWN';
}
function evidence<T>(value: T | undefined, provenance: EvidenceValue<T>['provenance'], observedAt: string): EvidenceValue<T> | undefined {
  return value === undefined ? undefined : { value, provenance, observedAt };
}
function videoSdp(sdp: string, payloadType: number): string[] {
  let inVideo = false;
  const lines: string[] = [];
  for (const line of sdp.slice(0, 64_000).split(/\r?\n/)) {
    if (line.startsWith('m=')) {
      if (inVideo) break;
      inVideo = line.startsWith('m=video ');
      continue;
    }
    if (inVideo && (line.startsWith('a=framesize:') || line.startsWith('a=framerate:') ||
      line.startsWith('b=AS:') || line.startsWith('b=TIAS:') || line.startsWith(`a=rtpmap:${payloadType} `) ||
      line.startsWith(`a=fmtp:${payloadType} `))) lines.push(line);
  }
  return lines;
}
function parseSdp(sdp: string | undefined, payloadType: number | undefined): { width?: number; height?: number; fps?: number; bitrate?: number } {
  if (!sdp || payloadType === undefined) return {};
  const lines = videoSdp(sdp, payloadType);
  const frame = lines.find(line => line.startsWith(`a=framesize:${payloadType} `))?.match(/\s(\d+)-(\d+)$/);
  const fpsLine = lines.find(line => line.startsWith('a=framerate:'))?.match(/a=framerate:(\d+(?:\.\d+)?)/);
  const tias = lines.find(line => line.startsWith('b=TIAS:'))?.match(/b=TIAS:(\d+)/);
  const as = lines.find(line => line.startsWith('b=AS:'))?.match(/b=AS:(\d+)/);
  const width = frame ? Number(frame[1]) : undefined;
  const height = frame ? Number(frame[2]) : undefined;
  const fps = fpsLine ? Number(fpsLine[1]) : undefined;
  const bitrate = tias ? Number(tias[1]) : as ? Number(as[1]) * 1000 : undefined;
  return {
    ...(Number.isSafeInteger(width) && width! > 0 ? { width } : {}),
    ...(Number.isSafeInteger(height) && height! > 0 ? { height } : {}),
    ...(Number.isFinite(fps) && fps! > 0 ? { fps } : {}),
    ...(Number.isSafeInteger(bitrate) && bitrate! > 0 ? { bitrate } : {}),
  };
}
function levelLabel(level: number | undefined): string | undefined {
  if (!Number.isFinite(level) || !level || level < 10 || level > 255) return undefined;
  return `${Math.floor(level / 10)}.${level % 10}`;
}

/** Sanitizes host declarations and on-demand Camera.UI probe output. Raw SDP/URLs are never retained. */
export class SourceInspector {
  inspect(input: { sourceId: string; role: VideoSourceRole; roles?: readonly VideoSourceRole[];
    declaredCodec?: string; probe?: ProbeStream; probedAt?: string }): VideoSourceInspection {
    const inspectedAt = input.probedAt ?? new Date().toISOString();
    const track = input.probe?.video[0];
    const metadata = parseSdp(input.probe?.sdp, track?.properties.payloadType);
    const isProbed = !!input.probe;
    const origin = isProbed ? 'PROBED' as const : 'DECLARED' as const;
    const probedCodec = codec(track?.codec ?? track?.ffmpegCodec);
    const declared = codec(input.declaredCodec);
    const selectedCodec = probedCodec ?? declared;
    const profile = track?.properties.profile;
    return {
      sourceId: input.sourceId,
      role: input.role,
      ...(input.roles ? { roles: [...new Set(input.roles)] } : {}),
      ...(selectedCodec ? { codec: evidence(selectedCodec, probedCodec ? 'PROBED' : 'DECLARED', inspectedAt) } : {}),
      ...(evidence(metadata.width, origin, inspectedAt) ? { width: evidence(metadata.width, origin, inspectedAt) } : {}),
      ...(evidence(metadata.height, origin, inspectedAt) ? { height: evidence(metadata.height, origin, inspectedAt) } : {}),
      ...(evidence(metadata.fps, origin, inspectedAt) ? { fps: evidence(metadata.fps, origin, inspectedAt) } : {}),
      ...(evidence(metadata.bitrate, origin, inspectedAt) ? { bitrate: evidence(metadata.bitrate, origin, inspectedAt) } : {}),
      ...(profile ? { profile: evidence(profile, 'PROBED', inspectedAt) } : {}),
      ...(levelLabel(track?.properties.level) ? { level: evidence(levelLabel(track?.properties.level)!, 'PROBED', inspectedAt) } : {}),
      inspectedAt,
      probeStatus: !isProbed ? 'NOT_REQUESTED' : input.probe!.video.length ? 'AVAILABLE' : 'UNAVAILABLE',
      warnings: input.probe && !input.probe.video.length ? ['Camera.UI probe returned no video tracks.'] : [],
    };
  }
}

export { codec as normalizeVideoCodec };
