import type { VideoMediaLabSample } from '../camera-ui/CameraUiAdapter.ts';
import type { VideoSourceInspection } from '../types/media.ts';

/** Adds only values actually parsed from a complete Camera.UI FMP4 observation. */
export function applyFmp4TierMeasurement(source: VideoSourceInspection, sample: VideoMediaLabSample,
  observedAt = new Date().toISOString()): VideoSourceInspection {
  const track = sample.fmp4Track;
  const fps = sample.measuredFps;
  if (source.probeStatus !== 'AVAILABLE' || source.codec?.value !== 'HEVC' || source.codec.provenance !== 'PROBED' ||
    sample.format !== 'FMP4' || sample.status !== 'COMPLETE' || !!sample.cleanupError ||
    sample.fmp4SampleCount === undefined || sample.fmp4SampleCount < 2 || track?.codec !== 'hevc' ||
    !['hvc1', 'hev1'].includes(track.sampleEntry) || !Number.isSafeInteger(track.width) || track.width <= 0 ||
    !Number.isSafeInteger(track.height) || track.height <= 0 || !Number.isFinite(fps) || fps! <= 0) {
    return { ...source, warnings: [...source.warnings, 'Bounded FMP4 measurement did not provide complete HEVC dimensions and frame timing.'] };
  }
  return { ...source,
    width: { value: track.width, provenance: 'OBSERVED', observedAt },
    height: { value: track.height, provenance: 'OBSERVED', observedAt },
    fps: { value: fps!, provenance: 'OBSERVED', observedAt },
    warnings: [...source.warnings, 'HEVC dimensions and frame rate measured from a bounded Camera.UI FMP4 session.'],
  };
}
