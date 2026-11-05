import type { ProbeStream } from '@camera.ui/sdk';
import type { EvidenceValue, VideoCodec, VideoSourceInspection, VideoSourceRole } from '../types/media.ts';

function codec(value: string | undefined): VideoCodec | undefined {
  if (!value) return undefined;
  // Camera.UI/FFmpeg can expose either a codec token or an RTP MIME label
  // such as "video/H264". Normalize the final MIME component and tolerate
  // profile/implementation suffixes without losing the underlying codec.
  const normalized = value.trim().toUpperCase().split('/').at(-1)!.replace(/[^A-Z0-9]/g, '');
  if (/^(?:H264|AVC1?|X264)/u.test(normalized)) return 'H264';
  if (/^(?:H265|HEVC|HVC1|HEV1|X265)/u.test(normalized)) return 'HEVC';
  if (/^VP8/u.test(normalized)) return 'VP8';
  if (/^VP9/u.test(normalized)) return 'VP9';
  if (/^AV1/u.test(normalized)) return 'AV1';
  if (/^(?:JPEG|MJPEG)/u.test(normalized)) return 'JPEG';
  if (/^(?:RAW|RAWVIDEO)/u.test(normalized)) return 'RAW';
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
class BitReader {
  private offset = 0;
  constructor(private readonly bytes: Uint8Array) {}
  readBit(): number {
    if (this.offset >= this.bytes.length * 8) throw new Error('SPS ended early');
    const value = (this.bytes[this.offset >>> 3]! >>> (7 - (this.offset & 7))) & 1;
    this.offset++;
    return value;
  }
  readBits(count: number): number {
    if (!Number.isSafeInteger(count) || count < 0 || count > 32) throw new Error('Invalid SPS bit count');
    let value = 0;
    for (let index = 0; index < count; index++) value = value * 2 + this.readBit();
    return value;
  }
  ue(): number {
    let leadingZeroBits = 0;
    while (this.readBit() === 0) {
      if (++leadingZeroBits > 31) throw new Error('Invalid SPS Exp-Golomb value');
    }
    return 2 ** leadingZeroBits - 1 + (leadingZeroBits ? this.readBits(leadingZeroBits) : 0);
  }
  se(): number { const value = this.ue(); return value % 2 ? (value + 1) / 2 : -(value / 2); }
}

function h264SpsDimensions(encoded: string | undefined): { width: number; height: number } | undefined {
  if (!encoded || encoded.length > 4096 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return undefined;
  try {
    const nal = Uint8Array.from(Buffer.from(encoded, 'base64'));
    if (nal.length < 4 || (nal[0]! & 0x1f) !== 7) return undefined;
    const rbsp: number[] = [];
    for (let index = 1; index < nal.length; index++) {
      if (index + 2 < nal.length && nal[index] === 0 && nal[index + 1] === 0 && nal[index + 2] === 3) {
        rbsp.push(0, 0); index += 2; continue;
      }
      rbsp.push(nal[index]!);
    }
    const bits = new BitReader(Uint8Array.from(rbsp));
    const profileIdc = bits.readBits(8);
    bits.readBits(16); // constraint flags and level_idc
    bits.ue(); // seq_parameter_set_id
    let chromaFormatIdc = 1;
    let separateColourPlane = 0;
    if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profileIdc)) {
      chromaFormatIdc = bits.ue();
      if (chromaFormatIdc > 3) return undefined;
      if (chromaFormatIdc === 3) separateColourPlane = bits.readBit();
      bits.ue(); bits.ue(); bits.readBit();
      if (bits.readBit()) {
        const count = chromaFormatIdc === 3 ? 12 : 8;
        for (let index = 0; index < count; index++) {
          if (!bits.readBit()) continue;
          let lastScale = 8; let nextScale = 8;
          const size = index < 6 ? 16 : 64;
          for (let scale = 0; scale < size; scale++) {
            if (nextScale !== 0) nextScale = (lastScale + bits.se() + 256) % 256;
            lastScale = nextScale === 0 ? lastScale : nextScale;
          }
        }
      }
    }
    bits.ue(); // log2_max_frame_num_minus4
    const picOrderCntType = bits.ue();
    if (picOrderCntType === 0) bits.ue();
    else if (picOrderCntType === 1) {
      bits.readBit(); bits.se(); bits.se();
      const count = bits.ue();
      if (count > 255) return undefined;
      for (let index = 0; index < count; index++) bits.se();
    } else if (picOrderCntType !== 2) return undefined;
    bits.ue(); // max_num_ref_frames
    bits.readBit(); // gaps_in_frame_num_value_allowed_flag
    const widthInMbs = bits.ue() + 1;
    const heightInMapUnits = bits.ue() + 1;
    const frameMbsOnly = bits.readBit();
    if (!frameMbsOnly) bits.readBit(); // mb_adaptive_frame_field_flag
    bits.readBit(); // direct_8x8_inference_flag
    let cropLeft = 0; let cropRight = 0; let cropTop = 0; let cropBottom = 0;
    if (bits.readBit()) { cropLeft = bits.ue(); cropRight = bits.ue(); cropTop = bits.ue(); cropBottom = bits.ue(); }
    const chromaArrayType = separateColourPlane ? 0 : chromaFormatIdc;
    const subWidth = chromaArrayType === 1 || chromaArrayType === 2 ? 2 : 1;
    const subHeight = chromaArrayType === 1 ? 2 : 1;
    const cropUnitX = chromaArrayType === 0 ? 1 : subWidth;
    const cropUnitY = chromaArrayType === 0 ? 2 - frameMbsOnly : subHeight * (2 - frameMbsOnly);
    const width = widthInMbs * 16 - (cropLeft + cropRight) * cropUnitX;
    const height = (2 - frameMbsOnly) * heightInMapUnits * 16 - (cropTop + cropBottom) * cropUnitY;
    return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 && width <= 16_384 && height <= 16_384
      ? { width, height } : undefined;
  } catch { return undefined; }
}

function fmtpValue(config: string | undefined, key: string): string | undefined {
  return config?.split(';').map(part => part.trim()).find(part => part.toLowerCase().startsWith(`${key.toLowerCase()}=`))?.slice(key.length + 1);
}
function parseSdp(sdp: string | undefined, payloadType: number | undefined, codecConfig?: string): { width?: number; height?: number; fps?: number; bitrate?: number } {
  const lines = sdp && payloadType !== undefined ? videoSdp(sdp, payloadType) : [];
  const frame = lines.find(line => line.startsWith(`a=framesize:${payloadType} `))?.match(/\s(\d+)-(\d+)$/);
  const fpsLine = lines.find(line => line.startsWith('a=framerate:'))?.match(/a=framerate:(\d+(?:\.\d+)?)/);
  const tias = lines.find(line => line.startsWith('b=TIAS:'))?.match(/b=TIAS:(\d+)/);
  const as = lines.find(line => line.startsWith('b=AS:'))?.match(/b=AS:(\d+)/);
  const sdpFmtp = lines.find(line => line.startsWith(`a=fmtp:${payloadType} `))?.replace(/^a=fmtp:\d+\s+/u, '');
  const sprop = fmtpValue(codecConfig, 'sprop-parameter-sets') ?? fmtpValue(sdpFmtp, 'sprop-parameter-sets');
  const spsDimensions = h264SpsDimensions(sprop?.split(',')[0]);
  const width = frame ? Number(frame[1]) : spsDimensions?.width;
  const height = frame ? Number(frame[2]) : spsDimensions?.height;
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
    const metadata = parseSdp(input.probe?.sdp, track?.properties.payloadType, track?.properties.fmtpInfo?.config);
    const isProbed = !!input.probe;
    const origin = isProbed ? 'PROBED' as const : 'DECLARED' as const;
    const directCodec = codec(track?.codec);
    const probedCodec = directCodec && directCodec !== 'UNKNOWN' ? directCodec : codec(track?.ffmpegCodec);
    const declared = codec(input.declaredCodec);
    const selectedCodec = probedCodec && probedCodec !== 'UNKNOWN' ? probedCodec : declared;
    const profile = track?.properties.profile;
    return {
      sourceId: input.sourceId,
      role: input.role,
      ...(input.roles ? { roles: [...new Set(input.roles)] } : {}),
      ...(selectedCodec ? { codec: evidence(selectedCodec, probedCodec && probedCodec !== 'UNKNOWN' ? 'PROBED' : 'DECLARED', inspectedAt) } : {}),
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
