import type { CameraDeviceSource } from '@camera.ui/sdk';

/** Keep Ring's validated live-audio route unchanged; use AAC-ELD for other H.264 cameras. */
export function h264LiveAudioCodec(cameraName: string, source: CameraDeviceSource): 'OPUS' | 'AAC_ELD' {
  const metadata = source as CameraDeviceSource & Record<string, unknown>;
  const identity = [cameraName, metadata.name, metadata.id, metadata._id, metadata.plugin, metadata.provider,
    metadata.type, metadata.sourceName, metadata.url]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .toLowerCase();
  return /(^|[^a-z0-9])ring([^a-z0-9]|$)/u.test(identity) || /cui_ring/u.test(identity) ? 'OPUS' : 'AAC_ELD';
}
