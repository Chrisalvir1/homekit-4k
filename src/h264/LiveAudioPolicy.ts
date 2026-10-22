import type { CameraDeviceSource } from '@camera.ui/sdk';
import type { CameraController } from '@homebridge/hap-nodejs';

export function isH264RingSource(cameraName: string, source: CameraDeviceSource): boolean {
  const metadata = source as CameraDeviceSource & Record<string, unknown>;
  const identity = [cameraName, metadata.name, metadata.id, metadata._id, metadata.plugin, metadata.provider,
    metadata.type, metadata.sourceName, metadata.url]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .toLowerCase();
  return /(^|[^a-z0-9])ring([^a-z0-9]|$)/u.test(identity) || /cui_ring/u.test(identity);
}

/** Keep Ring's validated route; all other H.264 cameras use normalized AAC-ELD. */
export function h264LiveAudioCodec(cameraName: string, source: CameraDeviceSource): 'OPUS' | 'AAC_ELD' {
  if (isH264RingSource(cameraName, source)) return 'OPUS';
  // Runtime availability is checked before AAC-ELD is offered. Falling back
  // to native Opus caused route-dependent audio, including buzzing over Wi-Fi.
  return 'AAC_ELD';
}

/** Refresh cached live capabilities once; keep recording/sensor/pairing identities stable. */
export function applyH264AudioServiceIdentity(controller: CameraController, codec: 'OPUS' | 'AAC_ELD'): void {
  if (codec !== 'AAC_ELD') return;
  // HAP's configuration hash omits characteristic values. Merely replacing
  // SupportedAudioStreamConfiguration can therefore leave an old Opus profile
  // cached on local controllers. Version only the RTP service identities so HAP
  // announces a changed service graph and clients read new audio capabilities.
  // This stable subtype is reused on every subsequent boot (not per release).
  for (const [index, management] of (controller.streamManagements ?? []).entries()) {
    management.service.subtype = `h264-aaceld-v1-${index}`;
  }
}
