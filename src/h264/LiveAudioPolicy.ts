import type { CameraDeviceSource } from '@camera.ui/sdk';

export function isH264RingSource(cameraName: string, source: CameraDeviceSource): boolean {
  const metadata = source as CameraDeviceSource & Record<string, unknown>;
  const identity = [cameraName, metadata.name, metadata.id, metadata._id, metadata.plugin, metadata.provider,
    metadata.type, metadata.sourceName, metadata.url]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .toLowerCase();
  return /(^|[^a-z0-9])ring([^a-z0-9]|$)/u.test(identity) || /cui_ring/u.test(identity);
}

/** Keep Ring's validated route; use AAC-ELD where available and a safe Opus fallback otherwise. */
export function h264LiveAudioCodec(cameraName: string, source: CameraDeviceSource, aacEldAvailable = true): 'OPUS' | 'AAC_ELD' {
  if (isH264RingSource(cameraName, source)) return 'OPUS';
  return aacEldAvailable ? 'AAC_ELD' : 'OPUS';
}
