export type H264VideoEncoder = 'h264_videotoolbox' | 'libx264';

export interface H264VideoPlan {
  mode: 'passthrough' | 'transcode-1080p';
  sourceWidth: number;
  sourceHeight: number;
  outputWidth: number;
  outputHeight: number;
  encoder?: H264VideoEncoder;
}

/** Choose H.264 video handling from measured source dimensions only. */
export function resolveH264VideoPlan(width: number, height: number, encoder?: H264VideoEncoder): H264VideoPlan {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('H.264 video plan requires positive measured source dimensions');
  }
  if (width <= 1920 && height <= 1080) {
    return { mode: 'passthrough', sourceWidth: width, sourceHeight: height, outputWidth: width, outputHeight: height };
  }
  if (!encoder) throw new Error(`H.264 source ${width}x${height} exceeds 1080p, but FFmpeg has no verified H.264 video encoder`);
  return { mode: 'transcode-1080p', sourceWidth: width, sourceHeight: height, outputWidth: 1920, outputHeight: 1080, encoder };
}

export function h264VideoFilter(width: number, height: number): string {
  return `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,format=yuv420p`;
}

export function h264VideoEncoderArgs(encoder: H264VideoEncoder, bitrateKbps: number, fps: number): string[] {
  const safeBitrate = Math.max(512, Math.min(12_000, Math.round(bitrateKbps)));
  const safeGop = Math.max(1, Math.min(120, Math.round(fps * 2)));
  return ['-c:v', encoder, '-b:v', `${safeBitrate}k`, '-g', String(safeGop), '-bf', '0', '-pix_fmt', 'yuv420p',
    ...(encoder === 'libx264' ? ['-preset', 'veryfast', '-tune', 'zerolatency'] : ['-realtime', '1'])];
}
