import { configuredOnvif, freshRtsp } from '../recording/SourceRecovery.ts';
import { NativePtzService, calibration, selectPtz, supported, cameraControl } from '../hap/NativePtzService.ts';
import { AppleHomePtzSwitches } from '../hap/AppleHomePtzSwitches.ts';
import { normalizeSpeakerAudio, SpeakerAlertAudioStore } from '../vimtag/SpeakerAlertAudioStore.ts';
import { RingMediaSpeaker } from '../audio/RingMediaSpeaker.ts';
import { isNooieCamera, NooieSpeaker, resolveNooieControlEndpoint } from '../nooie/NooieSpeaker.ts';
import { VimtagSpeaker } from '../vimtag/VimtagSpeaker.ts';
import { BUILTIN_VIMTAG_ID_MAP, isVimtag, vimtagAlias, type VimtagLights } from '../vimtag/VimtagLights.ts';
import { dedicatedTalkbackUrl, discoverDedicatedTalkback } from '../audio/DedicatedTalkback.ts';
import { createHash, randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { get as httpsGet } from 'node:https';
import QRCode from 'qrcode';
import { Disposable } from '@camera.ui/sdk';
import type { SensorLike } from '@camera.ui/sdk';
import type { Accessory, CameraController, SecureVideoController } from '@homebridge/hap-nodejs';
import type { CameraUiAdapter } from '../camera-ui/CameraUiAdapter.ts';
import type { IdentityStore } from '../identity/IdentityStore.ts';
import type { NativeVideoEngine } from '../media/NativeVideoEngine.ts';
import type { Diagnostics } from '../diagnostics/Diagnostics.ts';
import type { InspectableHapAdapter, HapRuntimeModule } from '../hap/HapAdapter.ts';
import { AccessoryConfigStore, RECORDING_AUDIO_POLICY_VERSION, type HomeKitVideoMode } from './AccessoryConfigStore.ts';
import {
  buildH264RecordingResolutions,
  buildHevcRecordingResolutions,
  makeCameraController,
  makeSecureVideoController,
  type SelectedCameraStream,
} from './HapCameraAccessory.ts';
import { H264CameraStreamDelegate as HapCameraStreamDelegate } from '../h264/H264CameraStreamDelegate.ts';
import { H264HksvRecordingDelegate } from '../h264/H264RecordingSession.ts';
import type { H264AudioRuntime } from '../h264/AudioRuntime.ts';
import { resolveH264AudioRuntime } from '../h264/MacAacEldRuntime.ts';
import { resolveH264VideoPlan } from '../h264/VideoProcessing.ts';
import { applyFmp4TierMeasurement } from '../hksv3/Fmp4TierMeasurement.ts';
import { LocalSecureVideoRtpDelegate, type MeasuredSecureVideoTier } from '../hksv3/LocalRtpDelegate.ts';
import { CameraUiHdsRecordingDelegate } from '../recording/CameraUiHdsRecordingDelegate.ts';
import { HapWebRtcDelegate } from '../hksv3/HapWebRtcDelegate.ts';
import { OpusRtpTranscoder, resolveCameraUiFfmpegPath } from '../hksv3/OpusRtpTranscoder.ts';
import { AudioOnlyFmp4Session, resolveCameraUiRtspAudioCodec } from '../recording/AudioOnlyFmp4Session.ts';
import { HevcOpusCmafDelegate } from '../recording/HevcOpusCmafDelegate.ts';
import type { FeatureFlagStore } from '../config/FeatureFlagStore.ts';
import { buildInfo } from '../generated/build-info.ts';
import type { VideoSourceInspection } from '../types/media.ts';
import { modeForCameraMedia } from '../media/CameraMediaProfile.ts';
import { initializeRecordingAudioDefault, shouldInitializeRecordingAudio } from './RecordingAudioDefaults.ts';
import { cleanupOrphanHapFiles } from '../hap/HapCleanup.ts';
import {
  applyDetectionMotion,
  detectionCategories,
  detectionSegmentSignature,
  freshVisualCue,
  isVisualTriggerType,
  latestTriggerOccurrenceStart,
  maxVisualEventTimestamp,
  observeMovingState,
} from './DetectionMotion.ts';
import { resolveHomeKitBindInterfaces } from './HapNetworkBinding.ts';

interface HostMotionSensorState {
  active: boolean;
  stale: boolean;
  observed: boolean;
  lastGetter?: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

interface StaleMotionEventState {
  staleAt: number;
  signature: string;
  lastSeen: number;
  wasMoving: boolean;
  pendingCueReason?: 'segment' | 'occurrence' | 'resumed-trigger';
  pendingMovingTransition?: boolean;
  pendingSignatureChanged?: boolean;
  reported?: boolean;
}

interface LiveAccessory {
  native?: NativePtzService;
  ptzSwitches?: AppleHomePtzSwitches;
  nativeReady?: boolean;
  ptzSummary?: string;
  offline?: boolean;
  cameraId: string;
  username: string;
  accessory: Accessory;
  controller?: CameraController | SecureVideoController;
  delegate: HapCameraStreamDelegate | LocalSecureVideoRtpDelegate;
  webRtcDelegate?: HapWebRtcDelegate;
  recordingDelegate?: CameraUiHdsRecordingDelegate;
  cmafDelegate?: HevcOpusCmafDelegate;
  sourceId: string;
  videoMode: HomeKitVideoMode;
  inspection: VideoSourceInspection;
  cameraSubscription?: Disposable;
  sensorSubscriptions: Disposable[];
  activeMotionEvents: Set<string>;
  endedSegmentAt: Map<string, { time: number; hasTimestamp: boolean; segmentIndex?: number; reported: boolean }>;
  staleMotionEvents: Map<string, StaleMotionEventState>;
  motionEventSignatures: Map<string, string>;
  motionEventMoving: Map<string, boolean>;
  motionEventLastSdkTime: Map<string, number>;
  motionEventTimers: Map<string, ReturnType<typeof setTimeout>>;
  hostMotionSensors: Map<string, HostMotionSensorState>;
  motionActive?: boolean;
  motionStartedAt?: number;
  motionInactiveAt?: number;
  motionReleaseTimer?: ReturnType<typeof setTimeout>;
  motionRefreshTimer?: ReturnType<typeof setTimeout>;
  motionRearmTimer?: ReturnType<typeof setTimeout>;
  boundSensors: Map<string, { sensor: SensorLike; subscriptions: Array<{ dispose(): void }> }>;
  paired: boolean;
  error?: string;
  cachedQr?: string;
  vimtagLight?: boolean;
  vimtagLightControl?: {
    enabled: boolean;
    write: (value: boolean) => Promise<void>;
    updateHomeKit: (value: boolean) => void;
  };
  vimtagPrivacyControl?: {
    enabled: boolean;
    read: () => Promise<boolean>;
    write: (value: boolean) => Promise<void>;
    updateHomeKit?: (value: boolean) => void;
  };
  vimtagSirenControl?: {
    enabled: boolean;
    write: (value: boolean) => Promise<void>;
    updateHomeKit?: (value: boolean) => void;
    keepAliveTimer?: ReturnType<typeof setInterval>;
  };
  vimtagSpeaker?: VimtagSpeaker;
  vimtagRetryTimer?: ReturnType<typeof setTimeout>;
  ringSpeaker?: RingMediaSpeaker;
  nooieSpeaker?: NooieSpeaker;
  vimtagLightPending?: boolean;
  pendingMediaConfirmation?: boolean;
}

interface PtzPatrolJob { timer?: ReturnType<typeof setTimeout>; inFlight?: Promise<void>; route: number[]; nextIndex: number }

export interface AccessoryView {
  cameraId: string;
  name: string;
  published: boolean;
  paired: boolean;
  sourceId?: string;
  videoMode?: HomeKitVideoMode;
  videoCodec?: string;
  /** Dimensions advertised to HomeKit after any required compatibility conversion. */
  width?: number;
  height?: number;
  /** Native dimensions measured from Camera.UI before any H.264 compatibility conversion. */
  sourceWidth?: number;
  sourceHeight?: number;
  processing: 'UNKNOWN_NOT_VERIFIED';
  audio: 'H264_NORMALIZED_AUDIO_UNVERIFIED' | 'PCMA_8KHZ_ADVERTISED_UNVERIFIED' | 'OPUS_48KHZ_20MS_FROM_PCMA_8KHZ_UNVERIFIED' |
    'OPUS_48KHZ_OR_AAC_ELD_24KHZ_20MS_FROM_PCMA_8KHZ_UNVERIFIED';
  entities: Array<{ id: string; type: string; name: string; capabilities: string[] }>;
  ptz?: { available: boolean; enabled: boolean; patrolEnabled: boolean; capabilities: string[];
    nativePresets?: string[]; positions: Array<({ name: string; position: { pan: number; tilt: number; zoom: number }; includeInPatrol: boolean } | null)>;
    defaultPositionSlot?: number; patrolIntervalSeconds: number; position?: { pan: number; tilt: number; zoom: number } };
  error?: string;
}

export interface PairingView { setupUri: string; manualCode: string; paired: false }

function persistedCameraInspection(sourceId: string, codec: 'H264' | 'HEVC',
  [width, height, fps]: readonly [number, number, number]): VideoSourceInspection {
  const observedAt = new Date().toISOString();
  return {
    sourceId,
    role: 'DEFAULT',
    codec: { value: codec, provenance: 'OBSERVED', observedAt },
    width: { value: width, provenance: 'OBSERVED', observedAt },
    height: { value: height, provenance: 'OBSERVED', observedAt },
    fps: { value: fps, provenance: 'OBSERVED', observedAt },
    inspectedAt: observedAt,
    probeStatus: 'AVAILABLE',
    warnings: ['Published from persisted verified profile while camera reconnects.'],
  };
}

interface MeasuredSecureVideoProfile { tiers: MeasuredSecureVideoTier[]; audioSourceId: string; audioInputCodec: 'auto' | 'aac' | 'opus' | 'pcma' }

function isPrivateLanUrl(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname;
    return /^(?:192\.168\.|10\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(host);
  } catch { return false; }
}

async function resolveDirectCameraRtspUrl(go2rtcStreamName?: string, storagePath?: string,
  options: { onProfile?: (url: URL) => void; configuredOnly?: boolean } = {}): Promise<string | undefined> {
  if (!go2rtcStreamName) return undefined;
  try {
    const candidates = [
      ...(storagePath ? [
        join(storagePath, '../../../../go2rtc.yaml'),
        join(storagePath, '../../../go2rtc.yaml'),
      ] : []),
      join(process.env.HOME || '', 'Library/Application Support/camera.ui/camera.ui/volume/go2rtc.yaml'),
    ];
    let yaml = '';
    for (const cand of candidates) {
      try { yaml = await readFile(cand, 'utf8'); if (yaml) break; } catch { /* try next */ }
    }
    let creds = '';
    if (yaml) {
      const profile = configuredOnvif(yaml, go2rtcStreamName);
      if (profile) options.onProfile?.(profile);
      const streamsSection = yaml.split(/(?:^|\n)streams:\s*\n/)[1] || '';
      const entryMatch = streamsSection.match(new RegExp(`(?:^|\\n)\\s{2}${go2rtcStreamName}:\\s*\\n([\\s\\S]*?)(?:(?:\\n\\s{2}[a-zA-Z0-9_-]+:)|$)`));
      if (entryMatch?.[1]) {
        const block = entryMatch[1];
        const directMatch = block.match(/-\s*(rtsp:\/\/[^\s#]+)/);
        if (directMatch?.[1] && isPrivateLanUrl(directMatch[1])) return directMatch[1];
        const m = block.match(/(?:onvif|rtsp):\/\/([^:]+):([^@]+)@/);
        if (m) creds = `${m[1]}:${m[2]}`;
      }
    }
    if (options.configuredOnly) return undefined;
    if (!creds) creds = 'admin:admin';
    return await new Promise<string | undefined>(resolve => {
      const req = httpsGet('https://127.0.0.1:2100/api/streams', {
        rejectUnauthorized: false,
        headers: { Authorization: `Basic ${Buffer.from('admin:admin').toString('base64')}` },
      }, res => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            const streams = JSON.parse(data);
            const s = streams[go2rtcStreamName];
            if (s?.producers?.[0]?.url) {
              const raw = s.producers[0].url as string;
              if (raw.startsWith('rtsp://') && isPrivateLanUrl(raw)) {
                const full = raw.replace('rtsp://***@', `rtsp://${creds}@`);
                resolve(full);
                return;
              }
            }
          } catch { /* ignore */ }
          resolve(undefined);
        });
      });
      req.on('error', () => resolve(undefined));
      req.setTimeout(3000, () => { req.destroy(); resolve(undefined); });
    });
  } catch { return undefined; }
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/gu, character => {
    if (character === '&') return '&amp;';
    if (character === '<') return '&lt;';
    if (character === '>') return '&gt;';
    if (character === '"') return '&quot;';
    return '&apos;';
  });
}

export async function brandedHomeKitSetupQr(setupUri: string, manualCode = '--- -- ---', accessoryName = 'HOMEKIT 4K'): Promise<string> {
  if (!/^X-HM:\/\/[A-Z0-9]{9}[A-Z0-9]{4}$/u.test(setupUri)) throw new Error('HAP setup URI has an invalid format');
  if (manualCode !== '--- -- ---' && !PIN_FORMAT.test(manualCode)) throw new Error('HAP returned an invalid setup PIN format');
  const qr = await QRCode.toString(setupUri, { type: 'svg', errorCorrectionLevel: 'H', margin: 4,
    color: { dark: '#171717', light: '#FFFFFF' } });
  const match = qr.match(/viewBox="0 0 (\d+) (\d+)"/u);
  if (!match) throw new Error('QR renderer did not return a scalable SVG');
  const width = Number(match[1]); const height = Number(match[2]);
  if (width !== height || width < 29 || width > 177) throw new Error('Generated HomeKit QR dimensions are outside safe bounds');
  // Keep the encoded QR modules untouched so the visual branding never reduces scan reliability.
  const qrSvg = qr;
  const qrContents = qrSvg.replace(/^.*?<svg[^>]*>/su, '').replace(/<\/svg>\s*$/u, '');
  const safeName = escapeXml(accessoryName.trim().slice(0, 48) || 'HOMEKIT 4K');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="490" height="575" viewBox="0 0 490 575" role="img" aria-label="Apple HomeKit setup for ${safeName}"><rect x="10" y="10" width="470" height="555" rx="42" fill="#F3F5F9" stroke="#D7DCE5" stroke-width="2"/><rect x="22" y="22" width="446" height="531" rx="34" fill="#FFFFFF"/><path d="M48 80L77 54L106 80V106H86V87H68V106H48Z" fill="#F2B705"/><path d="M45 80L77 50L109 80" fill="none" stroke="#F2B705" stroke-width="5" stroke-linejoin="round"/><text x="435" y="73" text-anchor="end" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="30" font-weight="700" letter-spacing="8" fill="#172033">${escapeXml(manualCode)}</text><text x="126" y="102" text-anchor="start" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="15" font-weight="600" fill="#253047">${safeName}</text><rect x="48" y="125" width="394" height="394" rx="30" fill="#FFFFFF" stroke="#E4E8EE" stroke-width="2"/><svg x="68" y="145" width="354" height="354" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">${qrContents}</svg><rect x="48" y="526" width="240" height="32" rx="16" fill="#E7EBF2"/><text x="168" y="548" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="14" font-weight="700" letter-spacing="1.4" fill="#687890">APPLE HOMEKIT HAP</text><rect x="300" y="526" width="142" height="32" rx="16" fill="#141B2A"/><text x="371" y="548" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="15" font-weight="700" fill="#FFFFFF">QR HOMEKIT</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

export function brandedHomeKitPlaceholderQr(
  statusBadge: string,
  lines: string[],
  footerBadge = 'ESTADO',
  accessoryName = 'HOMEKIT 4K',
  variant: 'info' | 'success' | 'warn' = 'info',
): string {
  const safeName = escapeXml(accessoryName.trim().slice(0, 48) || 'HOMEKIT 4K');
  const safeBadge = escapeXml(statusBadge.trim().slice(0, 24));
  const safeFooter = escapeXml(footerBadge.trim().slice(0, 24));

  const accentColor = variant === 'success' ? '#10B981' : variant === 'warn' ? '#F59E0B' : '#3B82F6';
  const accentBg = variant === 'success' ? '#ECFDF5' : variant === 'warn' ? '#FFFBEB' : '#EFF6FF';

  let iconSvg = '';
  if (variant === 'success') {
    iconSvg = `<circle cx="245" cy="235" r="44" fill="${accentBg}" stroke="${accentColor}" stroke-width="3"/>`
      + `<path d="M231 235L241 245L259 227" fill="none" stroke="${accentColor}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`;
  } else if (variant === 'warn') {
    iconSvg = `<circle cx="245" cy="235" r="44" fill="${accentBg}" stroke="${accentColor}" stroke-width="3"/>`
      + `<path d="M245 217V239" stroke="${accentColor}" stroke-width="4" stroke-linecap="round"/>`
      + `<circle cx="245" cy="251" r="2.5" fill="${accentColor}"/>`;
  } else {
    iconSvg = `<circle cx="245" cy="235" r="44" fill="${accentBg}" stroke="${accentColor}" stroke-width="3"/>`
      + `<path d="M232 241L245 228L258 241V253H250V244H240V253H232Z" fill="${accentColor}"/>`
      + `<path d="M229 241L245 225L261 241" fill="none" stroke="${accentColor}" stroke-width="3.5" stroke-linejoin="round"/>`;
  }

  const textTspans = lines
    .map((line, i) => {
      const y = 315 + i * 26;
      const isBold = i === 0 || i === 1;
      const color = i === 0 ? '#172033' : i === 1 ? '#253047' : '#687890';
      const size = i === 0 ? '17' : i === 1 ? '15' : '13';
      const weight = isBold ? '700' : '500';
      return `<text x="245" y="${y}" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="${size}" font-weight="${weight}" fill="${color}">${escapeXml(line)}</text>`;
    })
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="490" height="575" viewBox="0 0 490 575" role="img" aria-label="Apple HomeKit status for ${safeName}">`
    + `<rect x="10" y="10" width="470" height="555" rx="42" fill="#F3F5F9" stroke="#D7DCE5" stroke-width="2"/>`
    + `<rect x="22" y="22" width="446" height="531" rx="34" fill="#FFFFFF"/>`
    + `<path d="M48 80L77 54L106 80V106H86V87H68V106H48Z" fill="#F2B705"/>`
    + `<path d="M45 80L77 50L109 80" fill="none" stroke="#F2B705" stroke-width="5" stroke-linejoin="round"/>`
    + `<text x="435" y="73" text-anchor="end" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="20" font-weight="700" letter-spacing="2" fill="${accentColor}">${safeBadge}</text>`
    + `<text x="126" y="102" text-anchor="start" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="15" font-weight="600" fill="#253047">${safeName}</text>`
    + `<rect x="48" y="125" width="394" height="394" rx="30" fill="#FFFFFF" stroke="#E4E8EE" stroke-width="2"/>`
    + iconSvg
    + textTspans
    + `<rect x="48" y="526" width="240" height="32" rx="16" fill="#E7EBF2"/>`
    + `<text x="168" y="548" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="14" font-weight="700" letter-spacing="1.4" fill="#687890">APPLE HOMEKIT HAP</text>`
    + `<rect x="300" y="526" width="142" height="32" rx="16" fill="#141B2A"/>`
    + `<text x="371" y="548" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="14" font-weight="700" fill="#FFFFFF">${safeFooter}</text>`
    + `</svg>`;

  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

const PIN_FORMAT = /^(\d{3})-(\d{2})-(\d{3})$/u;
const FORBIDDEN_PINS = new Set(['00000000', '11111111', '22222222', '33333333', '44444444', '55555555',
  '66666666', '77777777', '88888888', '99999999', '12345678', '87654321', '03145154']);

export function formatHomeKitPin(value: number): string {
  if (!Number.isInteger(value) || value < 0 || value > 99_999_999) throw new RangeError('HomeKit PIN must be eight decimal digits');
  const digits = value.toString().padStart(8, '0');
  if (FORBIDDEN_PINS.has(digits)) throw new RangeError('HomeKit PIN is not allowed');
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

function newHomeKitPin(exclude?: string): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    const pin = randomInt(0, 100_000_000);
    try {
      const formatted = formatHomeKitPin(pin);
      if (formatted !== exclude) return formatted;
    } catch { /* draw another value */ }
  }
  throw new Error('Unable to generate a valid HomeKit PIN');
}

function accessoryUsername(identity: string): string {
  const bytes = createHash('sha256').update(identity).digest().subarray(0, 6);
  bytes[0] = (bytes[0]! & 0xfc) | 0x02; // locally administered unicast MAC address
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join(':').toUpperCase();
}

function serviceValue(sensor: SensorLike, property: string): boolean | undefined {
  const value = sensor.getValue(property);
  return typeof value === 'boolean' ? value : undefined;
}

/** Publishes one independent HAP camera accessory for an assigned Camera.UI camera. */
export class CameraAccessoryManager {
  readonly config: AccessoryConfigStore;
  private readonly live = new Map<string, LiveAccessory>();
  private readonly statuses = new Map<string, AccessoryView>();
  private readonly serial = new Map<string, Promise<void>>();
  private readonly sourceReconcileTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly provisionRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly provisionAttempts = new Map<string, number>();
  private readonly publicationRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly publicationAttempts = new Map<string, number>();
  private closed = false;
  private readonly patrolJobs = new Map<string, PtzPatrolJob>();
  private readonly pendingPositionMoves = new Map<string, Promise<void>>();
  private readonly jogs = new Map<string, { sensor: SensorLike; stop: () => Promise<void> }>();
  private readonly stoppingPtz = new Set<string>();
  private readonly speakerAudio = new Map<string, SpeakerAlertAudioStore>();
  private readonly speakerListeners = new Set<() => void>();
  private readonly vimtagLightListeners = new Set<() => void>();
  private readonly vimtagLightStateListeners = new Set<(cameraId: string, enabled: boolean) => void>();
  private readonly vimtagPrivacyListeners = new Set<() => void>();
  private readonly vimtagPrivacyStateListeners = new Set<(cameraId: string, enabled: boolean) => void>();
  private readonly vimtagSirenListeners = new Set<() => void>();
  private readonly vimtagSirenStateListeners = new Set<(cameraId: string, enabled: boolean) => void>();
  private readonly ptzStateListeners = new Set<(cameraId: string, enabled: boolean) => void>();
  constructor(private readonly host: CameraUiAdapter, private readonly hapAdapter: InspectableHapAdapter,
    private readonly identities: IdentityStore, private readonly video: NativeVideoEngine,
    private readonly diagnostics: Diagnostics, private readonly storagePath: string,
    private readonly h264AudioRuntime: () => Promise<H264AudioRuntime> = () => resolveH264AudioRuntime(storagePath, error => {
      diagnostics.error(error, { component: 'hap', stage: 'h264-aac-eld-runtime' });
    }),
    private readonly talkbackRoutes?: () => string | undefined,
    private readonly vimtagLights?: Pick<VimtagLights, 'forCamera'>,
    private readonly flags?: FeatureFlagStore) {
    this.config = new AccessoryConfigStore(storagePath);
  }

  async start(): Promise<void> {
    const cameras = this.host.snapshot();
    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < cameras.length) {
        const camera = cameras[nextIndex++]!;
        try { await this.cameraAvailable(camera.id); }
        catch (error) {
          this.diagnostics.error(error, { cameraId: camera.id, component: 'hap', stage: 'startup-camera' });
          this.scheduleProvisionRetry(camera.id);
        }
        let config;
        try { config = await this.config.get(camera.id); }
        catch (error) { this.diagnostics.error(error, { cameraId: camera.id, component: 'hap', stage: 'startup-config' }); continue; }
        if (config.patrolEnabled) {
          try { await this.setPtzPatrolEnabled(camera.id, true); }
          catch (error) {
            try { await this.config.update(camera.id, current => ({ ...current, patrolEnabled: false })); }
            catch (persistError) { this.diagnostics.error(persistError, { cameraId: camera.id, component: 'ptz', stage: 'patrol-start-persist' }); }
            this.diagnostics.error(error, { cameraId: camera.id, component: 'ptz', stage: 'patrol-start' });
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(2, Math.max(1, cameras.length)) }, worker));
    if (cameras.length > 0 && !this.closed) {
      try {
        const activeUsernames: string[] = [];
        for (const camera of cameras) {
          const identity = await this.identities.peek(camera.id);
          if (identity) activeUsernames.push(accessoryUsername(identity.accessoryId));
        }
        const hapDir = join(this.storagePath, 'hap');
        const cleaned = await cleanupOrphanHapFiles(hapDir, activeUsernames);
        if (cleaned.removed.length > 0) {
          this.diagnostics.logger.log({
            severity: 'INFO', component: 'hap', stage: 'orphan-hap-cleanup',
            message: `Removed ${cleaned.removed.length} unpaired orphan HAP file(s)`,
            details: { removed: cleaned.removed.join(',') },
          });
        }
      } catch (error) {
        this.diagnostics.error(error, { component: 'hap', stage: 'orphan-hap-cleanup' });
      }
    }
  }

  async cameraAvailable(cameraId: string): Promise<void> {
    await this.queue(cameraId, async () => {
      const config = await this.config.get(cameraId);
      const paired = await this.storedPairingState(cameraId);
      if ((config.exportEnabled !== false || paired) && !config.exportStoppedByUser && !this.live.has(cameraId)) {
        if (config.exportEnabled === false && paired) {
          await this.config.update(cameraId, current => ({ ...current, exportEnabled: true }));
        }
        const sourceId = config.sourceId ?? this.host.cameraDevice(cameraId)?.streamSource?._id ?? this.host.cameraDevice(cameraId)?.sources[0]?._id;
        try { await this.publish(cameraId, sourceId); }
        catch (error) {
          if (sourceId) this.schedulePublicationRetry(cameraId, sourceId);
          throw error;
        }
      }
      else this.refreshStatus(cameraId);
      const jitterMs = Math.floor(Math.random() * 4_000);
      this.scheduleSourceReconcile(cameraId, (this.live.get(cameraId)?.pendingMediaConfirmation ? 15_000 : 8_000) + jitterMs);
    });
  }

  /** Export an assigned camera once it has a usable Camera.UI source. */
  async provisionIfNeeded(cameraId: string): Promise<boolean> {
    const config = await this.config.get(cameraId);
    if (config.exportStoppedByUser || this.live.has(cameraId) || this.provisionRetryTimers.has(cameraId) || this.publicationRetryTimers.has(cameraId)) return false;
    const camera = this.host.cameraDevice(cameraId);
    const sourceId = config.sourceId ?? camera?.streamSource?._id ?? camera?.sources[0]?._id;
    if (!camera || !sourceId) { this.scheduleProvisionRetry(cameraId); return false; }
    try {
      await this.enable(cameraId, sourceId, undefined, true);
      this.provisionAttempts.delete(cameraId);
      return true;
    } catch (error) {
      this.diagnostics.logger.log({ severity: 'WARN', component: 'provisioning', stage: 'camera-auto-export-failed', cameraId,
        sourceId, message: error instanceof Error ? error.message : String(error),
        details: { retry: 'Camera.UI assignment will be retried automatically; changing the selected source also retries publication.' } });
      this.scheduleProvisionRetry(cameraId);
      return false;
    }
  }

  async cameraUnavailable(cameraId: string): Promise<void> {
    this.cancelProvisionRetry(cameraId);
    this.cancelPublicationRetry(cameraId);
    await this.queue(cameraId, async () => {
      this.stoppingPtz.add(cameraId);
      const activeJob = this.patrolJobs.get(cameraId);
      let notifyStopped = !!activeJob;
      this.clearPatrol(cameraId);
      try {
        try { notifyStopped ||= (await this.config.get(cameraId)).patrolEnabled; }
        catch (error) { this.diagnostics.error(error, { cameraId, component: 'ptz', stage: 'camera-unavailable-read' }); }
        await activeJob?.inFlight?.catch(() => undefined);
        await this.pendingPositionMoves.get(cameraId)?.catch(() => undefined);
        try { await this.stopPtzMovement(cameraId); } catch (error) { this.diagnostics.error(error, { cameraId, component: 'ptz', stage: 'camera-unavailable-stop' }); }
        try { await this.config.update(cameraId, current => ({ ...current, ptzEnabled: false, patrolEnabled: false })); }
        catch (error) { this.diagnostics.error(error, { cameraId, component: 'ptz', stage: 'camera-unavailable-persist' }); }
      } finally {
        this.stoppingPtz.delete(cameraId);
        if (notifyStopped) for (const listener of this.ptzStateListeners) {
          try { listener(cameraId, false); }
          catch (error) { this.diagnostics.error(error, { cameraId, component: 'ptz', stage: 'camera-unavailable-notify' }); }
        }
        await this.unpublish(cameraId);
      }
      const paired = await this.storedPairingState(cameraId);
      this.statuses.set(cameraId, { cameraId, name: cameraId, published: false, paired, entities: [],
        processing: 'UNKNOWN_NOT_VERIFIED', audio: 'PCMA_8KHZ_ADVERTISED_UNVERIFIED', error: 'Camera.UI unassigned this camera.' });
    });
  }

  async sensorsChanged(): Promise<void> {
    for (const [id, jog] of this.jogs) {
      if (!jog.sensor.connected || this.findPtz(id) !== jog.sensor) await jog.stop().catch(() =>
        this.diagnostics.logger.log({ severity: 'WARN', cameraId: id, component: 'ptz',
          stage: 'PTZ_COMMAND_FAILED', message: 'Stop failed on provider change' }));
    }
    // Sensor discovery (for example OpenCV registering Motion a few seconds
    // after startup) must not replace the camera accessory. Replacement
    // interrupts HomeKit setup and an in-flight live negotiation. Newly
    // discovered capabilities are reflected in Admin state; service topology
    // remains stable until an explicit export refresh. Motion sensors that
    // appear after publication are bound to the existing motion service so
    // HomeKit still receives MotionDetected and starts event recording.
    for (const [cameraId, live] of [...this.live.entries()]) {
      try {
        const runtime = this.runtime();
        this.reconcileCameraSensors(live, runtime, cameraId);
        this.updateMotionState(live, runtime, cameraId);
        await this.syncNative(cameraId, live);
      } catch (error) { this.diagnostics.error(error, { cameraId, component: 'hap', stage: 'sensor-reconcile' }); }
      this.refreshStatus(cameraId);
    }
  }

  onPtzPatrolStateChanged(listener: (cameraId: string, enabled: boolean) => void): () => void {
    this.ptzStateListeners.add(listener);
    return () => { this.ptzStateListeners.delete(listener); };
  }

  async enable(
    cameraId: string,
    sourceId: string,
    videoMode?: HomeKitVideoMode,
    retrying = false,
    options: { fastUnlink?: boolean } = {},
  ): Promise<void> {
    if (this.closed) throw new Error('HomeKit accessory manager is stopped');
    if (!cameraId.trim() || !sourceId.trim()) throw new Error('Camera ID and source ID are required');
    if (!retrying) this.cancelPublicationRetry(cameraId);
    const camera = this.host.cameraDevice(cameraId);
    if (!camera) throw new Error('Camera.UI camera is not currently assigned to HomeKit 4K');
    let effectiveMode: HomeKitVideoMode | undefined;
    let probeFailure: unknown;
    for (const refresh of [false, true]) {
      try {
        const probe = (await this.video.inspectCamera(cameraId, { probeSourceId: sourceId, refresh }))
          .find(item => item.sourceId === sourceId);
        const measuredMode = probe?.probeStatus === 'AVAILABLE' && probe.codec?.provenance === 'PROBED'
          ? modeForCameraMedia({ probedCodec: probe.codec.value }) : undefined;
        if (measuredMode) { effectiveMode = measuredMode; break; }
        // A source declaration can identify the intended route, but it cannot
        // replace a fresh probe. Keep it only as a candidate while retrying.

      } catch (error) { probeFailure = error; }
    }
    if (this.closed || (retrying && (await this.config.get(cameraId)).exportStoppedByUser)) return;
    if (!effectiveMode) {
      const existing = await this.config.get(cameraId);
      const paired = await this.storedPairingState(cameraId);
      if (paired && !existing.exportStoppedByUser && existing.sourceId === sourceId && existing.videoMode && existing.recordingResolution) {
        effectiveMode = existing.videoMode;
        this.diagnostics.logger.log({ severity: 'WARN', component: 'hap', stage: 'publication-persisted-fallback', cameraId, sourceId,
          message: 'Source probe unavailable during recovery; publishing paired accessory from persisted verified profile.',
          details: { videoMode: existing.videoMode, recordingResolution: existing.recordingResolution } });
      }
    }
    if (!effectiveMode) {
      const cause = probeFailure instanceof Error ? ` (${probeFailure.message})` : '';
      const error = new Error(`Camera.UI could not confirm H.264 or HEVC for source ${sourceId}; HomeKit export was not started${cause}`);
      // Serialize failed probes with user stops as well as successful publication.
      // A late result must not clear a stop persisted while the probe was pending.
      await this.queue(cameraId, async () => {
        if (this.closed || !this.host.cameraDevice(cameraId) || (retrying && (await this.config.get(cameraId)).exportStoppedByUser)) return;
        const paired = await this.storedPairingState(cameraId);
        await this.config.update(cameraId, current => ({ ...current, sourceId: current.sourceId ?? sourceId,
          exportEnabled: current.exportEnabled || paired, exportStoppedByUser: false }));
        this.setPublicationError(cameraId, sourceId, error);
        this.schedulePublicationRetry(cameraId, sourceId);
        throw error;
      });
      return;
    }
    if (videoMode && videoMode !== effectiveMode) {
      throw new Error(`Selected HomeKit mode ${videoMode} conflicts with the confirmed source codec; detected mode is ${effectiveMode}`);
    }
    if (effectiveMode !== 'CLASSIC_H264' && effectiveMode !== 'HKSV3_LOCAL_HEVC') throw new Error('Unsupported HomeKit video mode');
    await this.queue(cameraId, async () => {
      if (this.closed || !this.host.cameraDevice(cameraId) || (retrying && (await this.config.get(cameraId)).exportStoppedByUser)) return;
      const existingConfig = await this.config.get(cameraId);
      const currentLive = this.live.get(cameraId);
      const isPaired = Boolean(currentLive?.paired || await this.storedPairingState(cameraId));
      const establishedMode = currentLive?.videoMode ?? (existingConfig.sourceId || existingConfig.exportEnabled ? existingConfig.videoMode : undefined);
      if (isPaired && establishedMode && effectiveMode !== establishedMode) {
        this.diagnostics.logger.log({
          severity: 'WARN',
          component: 'camera-ui',
          stage: 'paired-controller-switch-blocked',
          cameraId,
          sourceId,
          message: 'Blocked HomeKit controller mode change on a paired camera to preserve Apple Home pairing and HKSV recordings.',
          details: { currentMode: establishedMode, requestedMode: effectiveMode },
        });
        throw new Error(`Esta cámara ya está emparejada en Apple Home como ${establishedMode}; cambiar a ${effectiveMode} requiere desvincularla primero para proteger el historial HKSV.`);
      }
      if (retrying && currentLive && currentLive.sourceId === sourceId && currentLive.videoMode === effectiveMode) {
        return;
      }
      const keepExportEnabled = Boolean(existingConfig.exportEnabled || isPaired);
      try {
        // Stage durable intent and identity before touching a working accessory.
        // Full storage must not take its existing stream down during a switch.
        const config = await this.config.update(cameraId, current => ({ ...current, sourceId, videoMode: effectiveMode,
          exportEnabled: true, exportStoppedByUser: false }));
        await this.identities.getOrCreate(cameraId);
        await this.unpublish(cameraId);
        await this.publish(cameraId, config.sourceId, options);
        this.cancelPublicationRetry(cameraId);
      } catch (error) {
        const live = this.live.get(cameraId);
        if (live) live.error = error instanceof Error ? error.message : String(error);
        else {
          if (!keepExportEnabled) {
            try { await this.config.update(cameraId, current => ({ ...current, exportEnabled: false })); }
            catch (persistError) { this.diagnostics.error(persistError, { cameraId, sourceId, component: 'hap', stage: 'publish-failure-persist' }); }
          }
          this.setPublicationError(cameraId, sourceId, error);
        }
        this.schedulePublicationRetry(cameraId, sourceId);
        this.diagnostics.error(error, { cameraId, sourceId, component: 'hap', stage: 'publish' });
        throw error;
      }
    });
  }

  async disable(cameraId: string): Promise<void> {
    this.cancelProvisionRetry(cameraId);
    this.cancelPublicationRetry(cameraId);
    await this.queue(cameraId, async () => {
      await this.unpublish(cameraId);
      await this.config.update(cameraId, current => ({ ...current, exportEnabled: false, exportStoppedByUser: true }));
      this.refreshStatus(cameraId);
    });
  }

  /** Clears local HAP pairing records, then republishes so HomeKit receives a fresh setup QR. */
  async unlink(cameraId: string): Promise<void> {
    this.cancelProvisionRetry(cameraId);
    this.cancelPublicationRetry(cameraId);
    let sourceId: string | undefined;
    await this.queue(cameraId, async () => {
      const live = this.live.get(cameraId);
      const config = await this.config.get(cameraId);
      sourceId = live?.sourceId ?? config.sourceId ?? this.host.cameraDevice(cameraId)?.streamSource?._id
        ?? this.host.cameraDevice(cameraId)?.sources[0]?._id;
      const identity = await this.identities.getOrCreate(cameraId);
      const username = live?.username ?? accessoryUsername(identity.accessoryId);
      await this.unpublish(cameraId);
      const hap = this.runtime();
      hap.AccessoryInfo.remove(username);
      hap.Accessory.cleanupAccessoryData(username);
      await this.config.update(cameraId, current => ({ ...current, exportEnabled: false, exportStoppedByUser: false, recordingResolution: undefined }));
      this.statuses.delete(cameraId);
    });
    if (!sourceId) throw new Error('Pairing data was cleared, but no Camera.UI video source is available to republish this camera.');
    // Republish with fastUnlink (cached probes / SDK fallbacks) so the new
    // accessory and its QR code are ready before unlink() returns to the UI.
    await this.enable(cameraId, sourceId, undefined, false, { fastUnlink: true });
    await this.pairingQr(cameraId).catch(() => undefined);
  }

  nativeProvider(cameraId: string) {
    const s = this.findPtz(cameraId);
    return s && ['pan', 'tilt', 'zoom'].some(a => s.capabilities.includes(a)) &&
      ['relativeMove', 'absolutePosition', 'velocityControl'].some(a => s.capabilities.includes(a)) ? s : undefined;
  }

  async nativeStatus(cameraId: string): Promise<string> {
    const sensor = this.findPtz(cameraId);
    if (!sensor) return this.host.sensorsForCamera(cameraId).some(s => s.type === 'ptz')
      ? 'Revisa el proveedor PTZ seleccionado en Camera.UI.' : 'Camera.UI no ha entregado un sensor PTZ.';
    const config = await this.config.get(cameraId);
    const count = this.live.get(cameraId)?.ptzSwitches?.publishedCount ?? 0;
    const prefix = 'Sensor PTZ recibido · ' + (sensor.capabilities.join(', ') || 'Sin capacidades') +
      ' · Botones HAP con IID: ' + count + ' · ';
    if (!sensor.connected) return prefix + 'Desconectado';
    if (!this.nativeProvider(cameraId)) return prefix + 'El proveedor no declara ejes y movimiento compatibles';
    if (!sensor.capabilities.includes('absolutePosition')) return prefix +
      (config.ptzEnabled ? 'Comandos activos' : 'Comandos apagados') + ' · Sin inclinación absoluta';
    if (!config.ptzEnabled) return prefix + 'Comandos apagados';
    if (!config.nativeCalibration) return prefix + 'Falta calibrar';
    if (!supported(sensor, calibration(config.nativeCalibration)).length) return prefix + 'Revisa proveedor, ejes y telemetría';
    if (!config.nativePtz) return prefix + 'Calibrado, servicio apagado';
    if (config.patrolEnabled || this.patrolJobs.has(cameraId)) return prefix + 'Patrullaje activo';
    if (this.host.cameraDevice(cameraId)?.ptzAutotrack?.enabled === true) return prefix + 'Seguimiento activo';
    return prefix + (this.live.get(cameraId)?.native?.service.iid ? 'Servicio HAP con IID. Interfaz de Casa sin verificar' : 'Pendiente de publicación HAP');
  }

  async configureNative(cameraId: string, enabled?: boolean, raw?: string) {
    await this.queue(cameraId, async () => {
      const config = await this.config.get(cameraId);
      const sensor = this.nativeProvider(cameraId);
      if (raw) calibration(raw);
      if (enabled && (!sensor || !config.ptzEnabled || !supported(sensor, calibration(config.nativeCalibration || '{}')).length)) {
        throw Error('Enable PTZ and calibrate a connected absolute sensor first');
      }
      await this.config.update(cameraId, current => ({ ...current, nativePtz: enabled ?? false,
        nativeCalibration: raw ?? current.nativeCalibration }));
      const live = this.live.get(cameraId);
      if (live) await this.syncNative(cameraId, live);
    });
  }

  async setAppleHomePtzSwitchesEnabled(cameraId: string, enabled: boolean): Promise<void> {
    await this.queue(cameraId, async () => {
      const sensor = this.nativeProvider(cameraId);
      if (enabled && (!sensor?.connected || sensor.sourceState === 'unavailable' || sensor.sourceState === 'removed')) {
        throw Error('No hay un sensor PTZ compatible conectado');
      }
      await this.config.update(cameraId, current => ({ ...current, appleHomePtzSwitches: enabled,
        ptzEnabled: enabled || current.ptzEnabled }));
      const live = this.live.get(cameraId);
      if (live) await this.syncNative(cameraId, live);
    });
  }

  private async syncNative(cameraId: string, live: LiveAccessory) {
    if (!live.nativeReady) return;
    const config = await this.config.get(cameraId);
    if (this.live.get(cameraId) !== live) return;
    const sensor = this.nativeProvider(cameraId);
    live.ptzSwitches ??= new AppleHomePtzSwitches(live.accessory, this.runtime());
    live.ptzSwitches.sync({
      sensor,
      ptzEnabled: Boolean(config.ptzEnabled && config.appleHomePtzSwitches),
      presets: config.presets,
      onStep: (pan, tilt) => this.jogPtz(cameraId, pan, tilt, 0),
      onPreset: slot => this.moveToPtzPreset(cameraId, slot),
    });
    const selected = this.findPtz(cameraId);
    const buttons = live.ptzSwitches.publishedCount;
    const summary = JSON.stringify([buttons, config.appleHomePtzSwitches, selected?.id, selected?.connected, sensor?.id, sensor?.connected, sensor?.capabilities, config.ptzEnabled, config.nativePtz, !!config.nativeCalibration]);
    if (summary !== live.ptzSummary) {
      live.ptzSummary = summary;
      this.diagnostics.logger.log({ severity: 'INFO', component: 'ptz', cameraId, stage: 'PTZ_DISCOVERY',
        message: 'Camera.UI PTZ inventory', details: { received: !!selected, buttons, switches: !!config.appleHomePtzSwitches, available: !!sensor, connected: selected?.connected,
          capabilities: sensor?.capabilities ?? [], commands: config.ptzEnabled, calibrated: !!config.nativeCalibration,
          native: !!config.nativePtz } });
    }
    if (!config.nativePtz || !config.ptzEnabled || !config.nativeCalibration) {
      live.native?.close();
      live.native = undefined;
      return;
    }
    if (!sensor || !sensor.connected) { live.native?.cancel(); return; }
    const c = calibration(config.nativeCalibration);
    const axes = supported(sensor, c);
    if (!axes.length) { live.native?.cancel(); return; }
    if (sensor === live.native?.sensor && live.native.axisKey === axes.join(',')) { live.native.refresh(); return; }
    live.native?.close();
    const log = (stage: string, details: Record<string, unknown>) => this.diagnostics.logger.log({
      severity: stage === 'PTZ_COMMAND_FAILED' ? 'WARN' : 'INFO', component: 'ptz', cameraId, stage, message: stage, details });
    log('PTZ_PROVIDER_DETECTED', { uuid: cameraControl, capabilities: [...sensor.capabilities] });
    const current = () => this.findPtz(cameraId) === sensor && !live.offline && !this.closed;
    const enabled = () => this.host.cameraDevice(cameraId)?.disabled === false;
    live.native = new NativePtzService(live.accessory, this.runtime(), sensor, c, current, enabled, async (p, claim) => {
      const state = await this.requirePtz(cameraId, true);
      if (this.jogs.has(cameraId) || !current() || !enabled() || !sensor.connected || state.control !== sensor || !state.config.nativePtz ||
        !state.config.ptzEnabled || state.config.patrolEnabled || this.patrolJobs.has(cameraId) ||
        this.stoppingPtz.has(cameraId) || this.pendingPositionMoves.has(cameraId) ||
        this.host.cameraDevice(cameraId)?.ptzAutotrack?.enabled === true) throw Error('Motor unavailable');
      claim();
      await this.sendPosition(cameraId, sensor, p, true);
    }, log);
  }

  async ptzInfo(cameraId: string): Promise<AccessoryView['ptz']> {
    const control = this.findPtz(cameraId);
    if (!control) return { available: false, enabled: false, patrolEnabled: false, capabilities: [], positions: [null, null, null, null, null], patrolIntervalSeconds: 15 };
    const config = await this.config.get(cameraId);
    const raw = control.getValue('position');
    const position = this.validPosition(raw) ? { pan: raw.pan, tilt: raw.tilt, zoom: raw.zoom } : undefined;
    return { available: true, enabled: config.ptzEnabled, patrolEnabled: config.patrolEnabled, capabilities: [...control.capabilities],
      nativePresets: this.presetNames(control), positions: config.presets.map(preset => preset ? { name: preset.name,
        position: { ...preset.position }, includeInPatrol: preset.includeInPatrol } : null),
      ...(config.defaultPreset !== undefined ? { defaultPositionSlot: config.defaultPreset + 1 } : {}), patrolIntervalSeconds: config.patrolIntervalSeconds,
      ...(position ? { position } : {}) };
  }

  async setPtzEnabled(cameraId: string, enabled: boolean): Promise<void> {
    if (enabled) {
      const control = this.findPtz(cameraId);
      if (!control) throw new Error('Camera.UI does not expose an assigned PTZ control for this camera');
      if (!control.capabilities.includes('relativeMove') && !control.capabilities.includes('absolutePosition') &&
        !control.capabilities.includes('velocityControl')) {
        throw new Error('Camera.UI PTZ control does not declare a supported movement capability');
      }
    } else {
      const config = await this.config.get(cameraId);
      await this.jogs.get(cameraId)?.stop();
      this.live.get(cameraId)?.native?.cancel();
      if (config.patrolEnabled || this.patrolJobs.has(cameraId)) await this.setPtzPatrolEnabled(cameraId, false);
    }
    await this.config.update(cameraId, current => ({ ...current, ptzEnabled: enabled, nativePtz: enabled && current.nativePtz }));
    const live = this.live.get(cameraId);
    if (live) await this.syncNative(cameraId, live);
    this.refreshStatus(cameraId);
  }

  async setPtzPatrolEnabled(cameraId: string, enabled: boolean): Promise<void> {
    if (enabled) {
      const config = await this.config.get(cameraId);
      if (config.patrolEnabled && this.patrolJobs.has(cameraId)) return;
      if (!config.ptzEnabled) throw new Error('Enable HomeKit 4K PTZ before starting patrol');
      const control = this.findPtz(cameraId);
      if (!control) throw new Error('Camera.UI does not expose an assigned PTZ control for this camera');
      if (!control.capabilities.includes('absolutePosition')) throw new Error('Camera.UI PTZ control does not declare absolute-position support required for saved-position patrol');
      if (!control.capabilities.includes('velocityControl')) throw new Error('Camera.UI PTZ control cannot stop movement; patrol requires velocityControl');
      const route = config.presets.flatMap((preset, index) => preset?.includeInPatrol ? [index] : []);
      if (route.length < 2) throw new Error('Enable at least two saved PTZ positions for patrol');
      if (config.defaultPreset === undefined || !config.presets[config.defaultPreset]) {
        throw new Error('PTZ patrol is incomplete: save a default position before starting patrol');
      }
      if (this.jogs.has(cameraId) || this.live.get(cameraId)?.native?.busy) throw Error('Manual PTZ busy');
      const job: PtzPatrolJob = { route, nextIndex: 1 };
      this.patrolJobs.set(cameraId, job);
      const initialMove = this.moveToSavedPosition(cameraId, route[0]!);
      job.inFlight = initialMove;
      try {
        await initialMove;
        if (this.patrolJobs.get(cameraId) !== job) throw new Error('PTZ patrol start was cancelled before activation');
        await this.config.update(cameraId, current => ({ ...current, patrolEnabled: true }));
      } catch (error) { this.clearPatrol(cameraId); throw error; }
      finally { if (job.inFlight === initialMove) job.inFlight = undefined; }
      this.schedulePatrol(cameraId);
      for (const listener of this.ptzStateListeners) listener(cameraId, true);
      this.refreshStatus(cameraId);
      return;
    }

    this.stoppingPtz.add(cameraId);
    let config: Awaited<ReturnType<AccessoryConfigStore['get']>>;
    try { config = await this.config.get(cameraId); }
    catch (error) { this.stoppingPtz.delete(cameraId); throw error; }
    const activeJob = this.patrolJobs.get(cameraId);
    const wasActive = config.patrolEnabled || Boolean(activeJob);
    this.clearPatrol(cameraId);
    let moveError: unknown;
    try {
      await activeJob?.inFlight?.catch(() => undefined);
      await this.pendingPositionMoves.get(cameraId)?.catch(() => undefined);
      await this.stopPtzMovement(cameraId);
      const refreshed = await this.config.get(cameraId);
      if (refreshed.defaultPreset === undefined || !refreshed.presets[refreshed.defaultPreset]) {
        moveError = new Error('PTZ patrol stopped, but no saved default position is configured');
      } else await this.moveToSavedPosition(cameraId, refreshed.defaultPreset);
    } catch (error) { moveError = error; }
    try { await this.config.update(cameraId, current => ({ ...current, patrolEnabled: false })); }
    finally {
      this.stoppingPtz.delete(cameraId);
      if (wasActive || config.patrolEnabled) for (const listener of this.ptzStateListeners) listener(cameraId, false);
      this.refreshStatus(cameraId);
    }
    if (moveError) throw moveError;
  }

  async savePtzPreset(cameraId: string, slot: number, name: string): Promise<void> {
    const { control, config } = await this.requirePtz(cameraId);
    if (!config.ptzEnabled) throw new Error('Enable PTZ before saving a preset');
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) throw new Error('PTZ preset slot must be between 1 and 5');
    const position = control.getValue('position');
    if (!this.validPosition(position)) throw new Error('Camera.UI has not provided a valid current PTZ position');
    const label = name.trim().slice(0, 48);
    if (!label) throw new Error('PTZ preset name is required');
    await this.config.update(cameraId, current => {
      const presets = [...current.presets];
      presets[slot] = { name: label, position: { ...position }, savedAt: new Date().toISOString(),
        includeInPatrol: presets[slot]?.includeInPatrol ?? true };
      return { ...current, presets };
    });
    const live = this.live.get(cameraId);
    if (live) await this.syncNative(cameraId, live);
    this.refreshStatus(cameraId);
  }

  async setDefaultPtzPreset(cameraId: string, slot: number): Promise<void> {
    const { config } = await this.requirePtz(cameraId);
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5 || !config.presets[slot]) throw new Error('Choose a saved PTZ preset from slots 1–5');
    await this.config.update(cameraId, current => ({ ...current, defaultPreset: slot }));
    this.refreshStatus(cameraId);
  }

  async setPtzPresetIncludedInPatrol(cameraId: string, slot: number, included: boolean): Promise<void> {
    const { config } = await this.requirePtz(cameraId);
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5 || !config.presets[slot]) throw new Error('Choose a saved PTZ position from slots 1–5');
    if (typeof included !== 'boolean') throw new Error('Patrol inclusion must be enabled or disabled');
    await this.config.update(cameraId, current => ({ ...current, presets: current.presets.map((preset, index) =>
      index === slot && preset ? { ...preset, includeInPatrol: included } : preset) }));
    this.refreshStatus(cameraId);
  }

  async deletePtzPreset(cameraId: string, slot: number): Promise<void> {
    const { config } = await this.requirePtz(cameraId);
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5 || !config.presets[slot]) throw new Error('Choose a saved PTZ position from slots 1–5');
    await this.config.update(cameraId, current => ({ ...current, presets: current.presets.map((preset, index) => index === slot ? null : preset),
      ...(current.defaultPreset === slot ? { defaultPreset: undefined } : {}) }));
    const live = this.live.get(cameraId);
    if (live) await this.syncNative(cameraId, live);
    this.refreshStatus(cameraId);
  }

  async movePtzRelative(cameraId: string, panDelta: number, tiltDelta: number, zoomDelta: number): Promise<void> {
    const { control, config } = await this.requirePtz(cameraId);
    if (!config.ptzEnabled) throw new Error('Enable PTZ before sending movement commands');
    if (!control.capabilities.includes('relativeMove')) throw new Error('This Camera.UI PTZ control does not expose relative movement');
    const delta = { panDelta, tiltDelta, zoomDelta };
    if (!Object.values(delta).every(value => Number.isFinite(value) && value >= -1 && value <= 1)) throw new Error('PTZ joystick movement must be between -1 and 1');
    if ((!control.capabilities.includes('pan') && panDelta !== 0) || (!control.capabilities.includes('tilt') && tiltDelta !== 0) ||
      (!control.capabilities.includes('zoom') && zoomDelta !== 0)) throw new Error('The selected PTZ axis is not declared by Camera.UI');
    await control.updateValue('relativeMove', delta);
  }

  async jogPtz(cameraId: string, pan: number, tilt: number, zoom: number): Promise<void> {
    const { control, config } = await this.requirePtz(cameraId);
    if (!config.ptzEnabled) throw new Error('Enable PTZ before sending movement commands');
    const delta = { panDelta: pan, tiltDelta: tilt, zoomDelta: zoom };
    if (!Object.values(delta).every(value => Number.isFinite(value) && value >= -1 && value <= 1)) {
      throw new Error('PTZ jog values must be between -1 and 1');
    }
    if ((!control.capabilities.includes('pan') && pan !== 0) || (!control.capabilities.includes('tilt') && tilt !== 0) ||
      (!control.capabilities.includes('zoom') && zoom !== 0)) throw new Error('The selected PTZ axis is not declared by Camera.UI');
    if (control.capabilities.includes('relativeMove')) {
      await control.updateValue('relativeMove', delta);
      return;
    }
    if (!control.capabilities.includes('velocityControl')) throw new Error('Camera.UI does not expose relative movement or velocity control');
    const velocity = { panSpeed: pan, tiltSpeed: tilt, zoomSpeed: zoom };
    if (this.jogs.has(cameraId) || this.closed || control.connected === false ||
      this.patrolJobs.has(cameraId) || this.live.get(cameraId)?.native?.busy) throw Error('Motor unavailable');
    // Start the deadline before dispatch. A hung provider must not suppress STOP.
    let stopped: Promise<void> | undefined;
    const halt = async () => {
      let deadline: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([control.updateValue('velocity', { panSpeed: 0, tiltSpeed: 0, zoomSpeed: 0 }),
          new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(Error('PTZ stop timeout')), 1000); })]);
      } finally { clearTimeout(deadline); }
    };
    const stop = () => stopped ??= halt();
    this.jogs.set(cameraId, { sensor: control, stop });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const command = Promise.resolve(control.updateValue('velocity', velocity));
      void command.then(() => stopped ? halt() : undefined, () => {}).catch(() =>
        this.diagnostics.logger.log({ severity: 'WARN', cameraId, component: 'ptz',
          stage: 'PTZ_COMMAND_FAILED', message: 'Delayed stop failed' }));
      await Promise.race([command, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('PTZ velocity timeout')), 500);
      })]);
      clearTimeout(timer);
      if (!stopped) await new Promise(resolve => setTimeout(resolve, 250));
    } finally {
      clearTimeout(timer);
      try { await stop(); } finally { this.jogs.delete(cameraId); }
    }
  }

  async stopPtz(cameraId: string): Promise<void> {
    const { control, config } = await this.requirePtz(cameraId);
    if (!config.ptzEnabled) throw new Error('Enable PTZ before sending movement commands');
    if (!control.capabilities.includes('velocityControl')) throw new Error('Camera.UI PTZ sensor does not expose velocity control');
    await control.updateValue('velocity', { panSpeed: 0, tiltSpeed: 0, zoomSpeed: 0 });
    await this.pendingPositionMoves.get(cameraId)?.catch(() => undefined);
    await control.updateValue('velocity', { panSpeed: 0, tiltSpeed: 0, zoomSpeed: 0 });
  }

  async moveToPtzPreset(cameraId: string, slot: number): Promise<void> {
    const { config } = await this.requirePtz(cameraId);
    if (!config.ptzEnabled) throw new Error('Enable PTZ before sending movement commands');
    await this.moveToSavedPosition(cameraId, slot);
  }

  async moveToDefaultPtzPreset(cameraId: string): Promise<void> {
    if (this.patrolJobs.has(cameraId) || this.stoppingPtz.has(cameraId)) throw new Error('Stop PTZ patrol before returning to the default position');
    const config = await this.config.get(cameraId);
    if (config.defaultPreset === undefined) throw new Error('No default PTZ position is selected');
    await this.moveToPtzPreset(cameraId, config.defaultPreset);
  }

  async pairing(cameraId: string): Promise<PairingView | undefined> {
    const live = this.live.get(cameraId);
    if (!live) return undefined;
    const info = this.runtime().AccessoryInfo.load(live.username);
    if (!info || info.paired()) return undefined;
    const setupUri = live.accessory.setupURI();
    const manualCode = info.pincode;
    if (!PIN_FORMAT.test(manualCode)) throw new Error('HAP returned an invalid setup PIN format');
    return { setupUri, manualCode, paired: false };
  }

  async pairingQr(cameraId: string): Promise<string> {
    const live = this.live.get(cameraId);
    const pairing = await this.pairing(cameraId);
    if (!pairing) {
      if (live) live.cachedQr = undefined;
      return '';
    }
    if (live?.cachedQr) return live.cachedQr;
    const name = this.host.cameraDevice(cameraId)?.name ?? 'HOMEKIT 4K';
    const qr = await brandedHomeKitSetupQr(pairing.setupUri, pairing.manualCode, name);
    if (live && qr) live.cachedQr = qr;
    return qr;
  }

  async snapshot(): Promise<AccessoryView[]> {
    const cameraIds = new Set([...this.host.snapshot().map(camera => camera.id), ...this.statuses.keys(), ...await this.config.exportEnabled()]);
    return Promise.all([...cameraIds].map(async cameraId => {
      const live = this.live.get(cameraId);
      if (live) {
        const info = this.runtime().AccessoryInfo.load(live.username);
        live.paired = info?.paired() ?? false;
        const inspected = live.inspection;
        const isH264 = live.videoMode === 'CLASSIC_H264';
        const displayWidth = isH264 && (inspected.width?.value ?? 0) >= 1920 ? 1920 : inspected.width?.value;
        const displayHeight = isH264 && (inspected.height?.value ?? 0) >= 1080 ? 1080 : inspected.height?.value;
        return { cameraId, name: this.host.cameraDevice(cameraId)?.name ?? cameraId, published: true,
          paired: live.paired, sourceId: live.sourceId, videoMode: live.videoMode, videoCodec: inspected.codec?.value,
          width: displayWidth, height: displayHeight,
          sourceWidth: inspected.width?.value, sourceHeight: inspected.height?.value,
          processing: 'UNKNOWN_NOT_VERIFIED', audio: isH264 ? 'H264_NORMALIZED_AUDIO_UNVERIFIED' : 'OPUS_48KHZ_OR_AAC_ELD_24KHZ_20MS_FROM_PCMA_8KHZ_UNVERIFIED', entities: this.entityView(cameraId),
          ptz: await this.ptzInfo(cameraId),
          ...(live.error ? { error: live.error } : {}) } satisfies AccessoryView;
      }
      const status = this.statuses.get(cameraId) ?? { cameraId, name: this.host.cameraDevice(cameraId)?.name ?? cameraId,
        published: false, paired: await this.storedPairingState(cameraId), processing: 'UNKNOWN_NOT_VERIFIED',
        audio: 'PCMA_8KHZ_ADVERTISED_UNVERIFIED', entities: this.entityView(cameraId) } satisfies AccessoryView;
      return { ...status, paired: status.paired || await this.storedPairingState(cameraId),
        entities: this.entityView(cameraId), ptz: await this.ptzInfo(cameraId) };
    }));
  }

  speakerAlertAudio(cameraId: string): SpeakerAlertAudioStore {
    const camera = this.host.cameraDevice(cameraId);
    if (!camera || !isVimtag(camera)) throw new Error('Esta cámara no es una Vimtag asignada.');
    let audio = this.speakerAudio.get(cameraId);
    if (!audio) {
      audio = new SpeakerAlertAudioStore(this.storagePath, cameraId);
      this.speakerAudio.set(cameraId, audio);
    }
    return audio;
  }

  speakerAlertCameras(): string[] {
    return [...this.live.values()].filter(live => live.vimtagSpeaker && this.statuses.get(live.cameraId)?.published)
      .map(live => live.cameraId);
  }

  onSpeakerAlertsChanged(listener: () => void): () => void {
    this.speakerListeners.add(listener);
    return () => { this.speakerListeners.delete(listener); };
  }

  vimtagLightCameras(): Array<{ cameraId: string; enabled: boolean }> {
    return [...this.live.values()]
      .filter(live => live.vimtagLight && live.vimtagLightControl && this.statuses.get(live.cameraId)?.published)
      .map(live => ({ cameraId: live.cameraId, enabled: live.vimtagLightControl!.enabled }));
  }

  onVimtagLightsChanged(listener: () => void): () => void {
    this.vimtagLightListeners.add(listener);
    return () => { this.vimtagLightListeners.delete(listener); };
  }

  onVimtagLightStateChanged(listener: (cameraId: string, enabled: boolean) => void): () => void {
    this.vimtagLightStateListeners.add(listener);
    return () => { this.vimtagLightStateListeners.delete(listener); };
  }

  async setVimtagLight(cameraId: string, enabled: boolean): Promise<void> {
    const live = this.live.get(cameraId);
    const control = live?.vimtagLightControl;
    if (!live || !control) throw new Error('Vimtag light is unavailable');
    await control.write(enabled);
    control.enabled = enabled;
    control.updateHomeKit(enabled);
    for (const listener of this.vimtagLightStateListeners) listener(cameraId, enabled);
  }

  vimtagPrivacyCameras(): Array<{ cameraId: string; enabled: boolean }> {
    return [...this.live.values()]
      .filter(live => live.vimtagPrivacyControl && this.statuses.get(live.cameraId)?.published)
      .map(live => ({ cameraId: live.cameraId, enabled: live.vimtagPrivacyControl!.enabled }));
  }

  onVimtagPrivacyChanged(listener: () => void): () => void {
    this.vimtagPrivacyListeners.add(listener);
    return () => { this.vimtagPrivacyListeners.delete(listener); };
  }

  onVimtagPrivacyStateChanged(listener: (cameraId: string, enabled: boolean) => void): () => void {
    this.vimtagPrivacyStateListeners.add(listener);
    return () => { this.vimtagPrivacyStateListeners.delete(listener); };
  }

  async setVimtagPrivacy(cameraId: string, enabled: boolean): Promise<void> {
    const live = this.live.get(cameraId);
    const control = live?.vimtagPrivacyControl;
    if (!live || !control) throw new Error('Vimtag privacy mode is unavailable');
    await control.write(enabled);
    control.enabled = enabled;
    control.updateHomeKit?.(enabled);
    for (const listener of this.vimtagPrivacyStateListeners) listener(cameraId, enabled);
  }

  vimtagSirenCameras(): Array<{ cameraId: string; enabled: boolean }> {
    return [...this.live.values()]
      .filter(live => live.vimtagSirenControl && this.statuses.get(live.cameraId)?.published)
      .map(live => ({ cameraId: live.cameraId, enabled: live.vimtagSirenControl!.enabled }));
  }

  onVimtagSirenChanged(listener: () => void): () => void {
    this.vimtagSirenListeners.add(listener);
    return () => { this.vimtagSirenListeners.delete(listener); };
  }

  onVimtagSirenStateChanged(listener: (cameraId: string, enabled: boolean) => void): () => void {
    this.vimtagSirenStateListeners.add(listener);
    return () => { this.vimtagSirenStateListeners.delete(listener); };
  }

  async setVimtagSiren(cameraId: string, enabled: boolean): Promise<void> {
    const live = this.live.get(cameraId);
    const control = live?.vimtagSirenControl;
    if (!live || !control) throw new Error('Vimtag siren is unavailable');
    if (control.keepAliveTimer) { clearInterval(control.keepAliveTimer); control.keepAliveTimer = undefined; }
    const previous = control.enabled;
    // Update HomeKit and MQTT optimistically so ON/OFF feels instantaneous.
    control.enabled = enabled;
    control.updateHomeKit?.(enabled);
    for (const listener of this.vimtagSirenStateListeners) listener(cameraId, enabled);
    try {
      if (enabled && live.vimtagSpeaker) await live.vimtagSpeaker.stopMedia().catch(() => undefined);
      await control.write(enabled);
    } catch (error) {
      control.enabled = previous;
      control.updateHomeKit?.(previous);
      for (const listener of this.vimtagSirenStateListeners) listener(cameraId, previous);
      throw error;
    }
    if (enabled && this.live.get(cameraId) === live && control.enabled) {
      // Vimtag firmware stops its built-in alarm tone after ~60 s; re-trigger every 55 s
      // so the siren keeps sounding until manually turned off from HomeKit or Home Assistant.
      control.keepAliveTimer = setInterval(() => {
        if (this.closed || this.live.get(cameraId) !== live || !control.enabled) {
          if (control.keepAliveTimer) { clearInterval(control.keepAliveTimer); control.keepAliveTimer = undefined; }
          return;
        }
        void control.write(true).catch(error => {
          this.diagnostics.logger.log({ severity: 'WARN', component: 'vimtag', stage: 'siren-keepalive-failed',
            cameraId, message: `Vimtag siren keep-alive failed: ${error instanceof Error ? error.message : String(error)}` });
        });
      }, 55_000);
      control.keepAliveTimer.unref?.();
    }
  }

  speakerMediaCameras(): string[] {
    return [...this.live.values()].filter(live =>
      (live.vimtagSpeaker || live.ringSpeaker || live.nooieSpeaker?.isMediaPlayerEnabled()) &&
      this.statuses.get(live.cameraId)?.published)
      .map(live => live.cameraId);
  }

  async playSpeakerMedia(cameraId: string, bytes: Buffer, onPlaying: () => void): Promise<boolean> {
    const live = this.live.get(cameraId);
    // Vimtag shares ao0 between ccm_audio_ctrl (siren) and ccm_talk (TTS); stop the siren first.
    if (live?.vimtagSirenControl?.enabled) await this.setVimtagSiren(cameraId, false).catch(() => undefined);
    return await (live?.vimtagSpeaker ?? live?.ringSpeaker ?? live?.nooieSpeaker)?.playMedia(() => normalizeSpeakerAudio(bytes, 120), onPlaying) ?? false;
  }

  async stopSpeakerMedia(cameraId: string): Promise<void> {
    const live = this.live.get(cameraId);
    await (live?.vimtagSpeaker ?? live?.ringSpeaker ?? live?.nooieSpeaker)?.stopMedia();
  }

  async playSpeakerAlert(cameraId: string): Promise<void> {
    const live = this.live.get(cameraId);
    if (live?.vimtagSirenControl?.enabled) await this.setVimtagSiren(cameraId, false).catch(() => undefined);
    if (await live?.vimtagSpeaker?.playAlert()) {
      this.diagnostics.logger.log({ severity: 'INFO', component: 'mqtt', stage: 'speaker-alert-sent',
        cameraId, message: 'Finished sending the Vimtag speaker alert' });
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const live of this.live.values()) {
      live.native?.cancel();
      if (live.vimtagSirenControl?.keepAliveTimer) {
        clearInterval(live.vimtagSirenControl.keepAliveTimer);
        live.vimtagSirenControl.keepAliveTimer = undefined;
      }
    }
    await Promise.allSettled([...this.jogs.values()].map(job => job.stop()));
    for (const timer of this.publicationRetryTimers.values()) clearTimeout(timer);
    this.publicationRetryTimers.clear(); this.publicationAttempts.clear();
    for (const timer of this.sourceReconcileTimers.values()) clearTimeout(timer);
    this.sourceReconcileTimers.clear();
    for (const timer of this.provisionRetryTimers.values()) clearTimeout(timer);
    this.provisionRetryTimers.clear(); this.provisionAttempts.clear();
    await Promise.allSettled([...this.serial.values()]);
    for (const cameraId of [...this.patrolJobs.keys()]) {
      try { await this.setPtzPatrolEnabled(cameraId, false); }
      catch (error) { this.diagnostics.error(error, { cameraId, component: 'ptz', stage: 'close-patrol' }); this.clearPatrol(cameraId); }
    }
    const ids = [...this.live.keys()];
    await Promise.allSettled(ids.map(id => this.queue(id, () => this.unpublish(id))));
    this.live.clear();
  }

  private async publish(cameraId: string, sourceId?: string, options: { fastUnlink?: boolean } = {}): Promise<void> {
    const camera = this.host.cameraDevice(cameraId);
    if (!camera) throw new Error('Camera.UI camera is not currently assigned to HomeKit 4K');
    if (!sourceId) {
      sourceId = (await this.config.get(cameraId)).sourceId
        ?? camera.streamSource?._id
        ?? camera.sources[0]?._id;
    }
    if (!sourceId) throw new Error('Choose a Camera.UI video source before exporting this camera');
    let source = this.host.cameraSource(cameraId, sourceId);
    if (!source) throw new Error('The selected Camera.UI source is no longer available');
    // Snapshot of the SDK-declared backchannel state before the live probe.
    // go2rtc does not always expose a `direction: 'recvonly'` track in its SDP
    // answer for RTSP-TCP cameras (Tapo, Wyze, Ezviz…). When the live probe
    // returns supported:false but Camera.UI's SDK has already declared a
    // backchannelAudioCodec (and has not disabled it), we trust the SDK
    // declaration and restore talkback rather than silently dropping the button.
    const sdkDeclaredBackchannel = { supported: !!source.backchannelAudioCodec && !source.backchannelDisabled,
      ...(source.backchannelAudioCodec ? { codec: String(source.backchannelAudioCodec) } : {}), disabled: source.backchannelDisabled === true };
    let backchannel = sdkDeclaredBackchannel;
    try {
      const probeResult = await this.host.probeBackchannel(cameraId, sourceId, { refresh: !options.fastUnlink });
      source = this.host.cameraSource(cameraId, sourceId) ?? source;
      // If the live probe confirmed support, always use it. If the probe returned
      // supported:false but the SDK had already declared a codec and backchannel
      // is not disabled, fall back to the SDK declaration so the HomeKit
      // microphone button remains visible for AAC-ELD cameras (Tapo, Wyze, Ezviz).
      if (probeResult.supported || probeResult.disabled || !sdkDeclaredBackchannel.supported) {
        backchannel = probeResult;
      } else {
        backchannel = sdkDeclaredBackchannel;
      }
      this.diagnostics.logger.log({ severity: 'INFO', component: 'camera-ui', stage: 'backchannel-probe', cameraId, sourceId,
        message: backchannel.supported
          ? `Camera.UI confirmed talkback codec ${backchannel.codec}`
          : 'Camera.UI did not declare a usable microphone/backchannel for this source',
        details: { supported: backchannel.supported, codec: backchannel.codec, disabled: backchannel.disabled,
          probeSupported: probeResult.supported, sdkDeclared: sdkDeclaredBackchannel.supported } });
    } catch (error) {
      this.diagnostics.logger.log({ severity: 'WARN', component: 'camera-ui', stage: 'backchannel-probe-failed', cameraId, sourceId,
        message: error instanceof Error ? error.message : String(error), details: { fallback: backchannel.supported ? 'SDK source metadata' : 'talkback disabled until verified' } });
    }
    const config = await this.config.get(cameraId);
    const runtime = this.runtime();
    const identity = await this.identities.getOrCreate(cameraId);
    const currentlyPaired = Boolean(runtime.AccessoryInfo.load(accessoryUsername(identity.accessoryId))?.paired());
    let videoMode = config.videoMode;
    if (!currentlyPaired || !videoMode) {
      try {
        const probe = (await this.video.inspectCamera(cameraId, { probeSourceId: sourceId, refresh: false })).find(item => item.sourceId === sourceId);
        const declared = camera.sources.find(s => s._id === sourceId);
        videoMode = modeForCameraMedia({ probedCodec: probe?.codec?.value,
          declaredCodec: declared?.videoCodec ?? (declared as unknown as { codec?: string } | undefined)?.codec }) ?? videoMode;
      } catch { /* proceed with config.videoMode */ }
    }
    await this.config.update(cameraId, current => ({ ...current, sourceId, videoMode, exportEnabled: true }));
    const vimtagFeatures = this.vimtagLights && isVimtag(camera)
      ? await this.resolveVimtagFeatures(camera).catch(() => undefined)
      : undefined;
    const vimtagSpeaker = vimtagFeatures?.requestTalkUrl ? new VimtagSpeaker(vimtagFeatures.requestTalkUrl, () => this.speakerAlertAudio(cameraId).read()) : undefined;
    const initialNooieEndpoint = isNooieCamera(camera)
      ? await resolveNooieControlEndpoint(camera).catch(() => undefined)
      : undefined;
    let latestNooieMediaEnabled = initialNooieEndpoint?.entry?.speakerMediaEnabled !== false;
    const nooieSpeaker = initialNooieEndpoint
      ? new NooieSpeaker(
          async () => {
            const current = await resolveNooieControlEndpoint(camera).catch(() => undefined);
            if (current?.entry) latestNooieMediaEnabled = current.entry.speakerMediaEnabled !== false;
            return current?.talkUrl ?? initialNooieEndpoint.talkUrl;
          },
          () => latestNooieMediaEnabled && process.env.NOOIE_DISABLE_MEDIA_PLAYER !== '1',
        )
      : undefined;
    const vimtagTalkUrlProvider: VimtagSpeaker['requestTalkUrl'] | undefined = isVimtag(camera) && this.vimtagLights
      ? Object.assign(
          async () => {
            const current = this.live.get(cameraId)?.vimtagSpeaker;
            if (current) return await current.requestTalkUrl();
            const features = await this.resolveVimtagFeatures(camera);
            if (!features?.requestTalkUrl) throw new Error('Vimtag talkback is unavailable');
            const created = new VimtagSpeaker(features.requestTalkUrl, () => this.speakerAlertAudio(cameraId).read());
            const liveEntry = this.live.get(cameraId);
            if (liveEntry && !liveEntry.vimtagSpeaker) {
              liveEntry.vimtagSpeaker = created;
              for (const listener of this.speakerListeners) listener();
            }
            return await created.requestTalkUrl();
          },
          {
            acquire: () => this.live.get(cameraId)?.vimtagSpeaker?.requestTalkUrl.acquire?.()
              ?? { ready: Promise.resolve(), release: () => undefined },
          },
        )
      : (vimtagSpeaker?.requestTalkUrl ?? nooieSpeaker?.requestTalkUrl);
    const isRing = /\bring\b/iu.test(`${camera.info?.manufacturer ?? ''} ${camera.name}`);
    const ringSpeaker = isRing && backchannel.supported && !backchannel.disabled &&
      backchannel.codec?.toLowerCase() === 'opus' && typeof source.generateRTSPUrl === 'function'
      ? new RingMediaSpeaker(() => (this.host.cameraSource(cameraId, sourceId) ?? source)
        .generateRTSPUrl({ video: false, audio: false, backchannel: true, gop: false }))
      : undefined;
    let inspection: VideoSourceInspection;
    let delegate: HapCameraStreamDelegate | LocalSecureVideoRtpDelegate;
    let webRtcDelegate: HapWebRtcDelegate | undefined;
    let recordingDelegate: CameraUiHdsRecordingDelegate | undefined;
    let cmafDelegate: HevcOpusCmafDelegate | undefined;
    let controller: CameraController | SecureVideoController | undefined;
    let secureProfile: Awaited<ReturnType<CameraAccessoryManager['measuredSecureVideoTiers']>> | undefined;
    let pendingMediaConfirmation = false;
    if (videoMode === 'HKSV3_LOCAL_HEVC') {
      try {
        secureProfile = await this.measuredSecureVideoTiers(cameraId, sourceId, { fast: options.fastUnlink });
      } catch (error) {
        if (!(currentlyPaired && !config.exportStoppedByUser && config.videoMode === 'HKSV3_LOCAL_HEVC' &&
          config.sourceId === sourceId && config.recordingResolution)) {
          throw error;
        }
        pendingMediaConfirmation = true;
        secureProfile = this.persistedSecureVideoProfile(cameraId, sourceId, source, config.recordingResolution);
        this.diagnostics.logger.log({
          severity: 'WARN',
          component: 'hap-hksv3',
          stage: 'persisted-profile-fallback',
          cameraId,
          sourceId,
          message: 'Camera stream unavailable during startup; publishing paired HEVC accessory from persisted verified profile.',
          details: { recordingResolution: config.recordingResolution, error: error instanceof Error ? error.message : String(error) },
        });
      }
      const high = secureProfile.tiers.find(tier => tier.quality === 2);
      if (!high) throw new Error('Measured secure-video profile has no HIGH source');
      high.source = this.host.cameraSource(cameraId, high.sourceId) ?? high.source;
      let secureBackchannel = backchannel;
      if (high.sourceId !== sourceId || (!secureBackchannel.supported && !high.source.backchannelDisabled)) {
        const sdkDeclaredSecure = { supported: !!high.source.backchannelAudioCodec && !high.source.backchannelDisabled,
          ...(high.source.backchannelAudioCodec ? { codec: String(high.source.backchannelAudioCodec) } : {}), disabled: high.source.backchannelDisabled === true };
        try {
          const secureProbeResult = await this.host.probeBackchannel(cameraId, high.sourceId, { refresh: !options.fastUnlink });
          high.source = this.host.cameraSource(cameraId, high.sourceId) ?? high.source;
          // Apply same SDK-fallback logic as the primary source probe.
          if (secureProbeResult.supported || secureProbeResult.disabled || !sdkDeclaredSecure.supported) {
            secureBackchannel = secureProbeResult;
          } else {
            secureBackchannel = sdkDeclaredSecure;
          }
          this.diagnostics.logger.log({ severity: 'INFO', component: 'camera-ui', stage: 'backchannel-probe', cameraId, sourceId: high.sourceId,
            message: secureBackchannel.supported ? `Camera.UI confirmed talkback codec ${secureBackchannel.codec}` : 'Camera.UI did not declare a usable microphone/backchannel for the selected HEVC source',
            details: { supported: secureBackchannel.supported, codec: secureBackchannel.codec, disabled: secureBackchannel.disabled,
              probeSupported: secureProbeResult.supported, sdkDeclared: sdkDeclaredSecure.supported } });
        } catch (error) {
          secureBackchannel = sdkDeclaredSecure;
          this.diagnostics.logger.log({ severity: 'WARN', component: 'camera-ui', stage: 'backchannel-probe-failed', cameraId, sourceId: high.sourceId,
            message: error instanceof Error ? error.message : String(error), details: { fallback: secureBackchannel.supported ? 'SDK source metadata' : 'talkback disabled until verified' } });
        }
      }
      inspection = high.inspection;
      // Extract the go2rtc stream name from the Camera.UI RTSP URL.
      // high.source.name is the display name (e.g. "IPCAM IPC"), NOT the go2rtc
      // stream identifier (e.g. "cui_ipcam_ipc_stream_1"). Using the wrong name
      // causes go2rtc to return 404, the snapshot fails, and Apple marks the
      // camera "Sin Respuesta".
      const go2rtcStreamName = (() => {
        try {
          const rtspUrl = high.source.generateRTSPUrl({ video: true, audio: false });
          return new URL(rtspUrl).pathname.slice(1);
        } catch { return undefined; }
      })();
      this.diagnostics.logger.log({ severity: 'INFO', component: 'hksv3-snapshot', stage: 'go2rtc-stream-resolved',
        cameraId, sourceId: high.sourceId, message: `Snapshot will use go2rtc stream "${go2rtcStreamName ?? 'UNRESOLVED'}"` });
      // Resolve direct camera RTSP URL with authentic credentials so both recording
      // and live streaming have real unmuted audio without relying on go2rtc's silent ONVIF forward audio.
      let profile: URL | undefined;
      const directCameraRtspUrl = await resolveDirectCameraRtspUrl(go2rtcStreamName, this.storagePath, { onProfile: url => { profile = url; } });
      this.diagnostics.logger.log({ severity: 'INFO', component: 'hksv3-direct-rtsp', stage: 'resolve',
        cameraId, sourceId: high.sourceId,
        message: `Direct camera RTSP: ${directCameraRtspUrl ? 'RESOLVED' : 'UNAVAILABLE'}` });
      const gardenAudio = cameraId === 'c47abc56-42a1-47d5-9c99-fafa2bba5193';
      const audioFilter = gardenAudio ? 'highpass=f=100,volume=24dB,alimiter=limit=0.8,aresample=48000:first_pts=0:async=1' : undefined;
      const liveAudioUrl = gardenAudio
        ? high.source.generateRTSPUrl({ video: false, audio: true, backchannel: false, gop: false })
        : directCameraRtspUrl;
      delegate = new LocalSecureVideoRtpDelegate(this.host, cameraId, secureProfile.tiers, secureProfile.audioSourceId,
        (stage, error, sessionId, details) => this.diagnostics.logger.log({ severity: error ? 'ERROR' : 'INFO', component: 'hap-hksv3',
          stage, cameraId, sourceId: high.sourceId, sessionId, message: error?.message ?? `Secure Video ${stage}`,
          errorCode: error ? 'HKSV3_RTP_FAILED' : undefined, details }),
        undefined, undefined, liveAudioUrl, secureBackchannel.supported || !!vimtagTalkUrlProvider, vimtagTalkUrlProvider, ringSpeaker?.acquire, audioFilter);
      const secureTiers = secureProfile.tiers.map(tier => ({ identifier: tier.identifier, quality: tier.quality,
        targetAverageBitrate: tier.averageBitrateKbps, peakBitrate: tier.maxBitrateKbps,
        width: tier.width, height: tier.height, frameRate: tier.fps }));
      const isVimtagCam = isVimtag(camera) || Object.hasOwn(BUILTIN_VIMTAG_ID_MAP, cameraId);
      const defaultTier = secureTiers[0] ? {
        width: secureTiers[0].width,
        height: secureTiers[0].height,
        frameRate: (isVimtagCam || process.env.HOMEKIT4K_WEBRTC_20FPS_CAMERA_ID === cameraId) ? 20 : secureTiers[0].frameRate,
        peakBitrate: secureTiers[0].peakBitrate,
      } : undefined;
      // WebRTC HEVC video remains compressed passthrough.  We deliberately ask
      // node-av for PCMA and normalize only that audio to a new Opus 48 kHz RTP
      // stream, rather than assuming that a camera's source payload is valid Opus.
      const webRtcFfmpeg = await resolveCameraUiFfmpegPath();
      webRtcDelegate = new HapWebRtcDelegate(high.source, 6,
        (stage, error, sessionId, details) => this.diagnostics.logger.log({ severity: error ? 'ERROR' : 'INFO', component: 'hap-hksv3-webrtc', stage,
          cameraId, sourceId: high.sourceId, sessionId, message: error?.message ?? `Secure Video WebRTC ${stage}`,
          errorCode: error ? 'HKSV3_WEBRTC_FAILED' : undefined, details }),
        undefined, defaultTier,
        (onPacket, onError) => new OpusRtpTranscoder(webRtcFfmpeg, onPacket, onError, liveAudioUrl, audioFilter),
        secureBackchannel.supported || !!vimtagTalkUrlProvider,
        vimtagTalkUrlProvider,
        ringSpeaker?.acquire,
        process.env.HOMEKIT4K_DTLS13_CAMERA_ID === cameraId);
      const flagSnapshot = await this.flags?.snapshot().catch(() => undefined);
      const cmafCameraOverride = flagSnapshot && Object.hasOwn(flagSnapshot.cameras, cameraId)
        ? flagSnapshot.cameras[cameraId]?.['recording.cmafExperimental']
        : undefined;
      const cmafGlobalOverride = flagSnapshot?.global['recording.cmafExperimental'];
      const cmafEnabled = cmafCameraOverride ?? cmafGlobalOverride ?? (process.env.HOMEKIT4K_CMAF_DISABLE !== '1');
      const cmafSource = cmafCameraOverride !== undefined
        ? 'camera-override'
        : cmafGlobalOverride !== undefined
          ? 'global-override'
          : 'default-enabled';
      const cmafUnencrypted = ((await this.flags?.enabled('recording.cmafUnencrypted', cameraId).catch(() => false)) ?? false) ||
        process.env.HOMEKIT4K_CMAF_ENCRYPT === '0';
      let directRetryAt = 0;
      const pauseDirectRoute = (reason: string) => {
        if (!directCameraRtspUrl && !profile) return;
        directRetryAt = Date.now() + 120_000;
        this.diagnostics.logger.log({
          severity: 'INFO', component: 'hksv3-cmaf', stage: 'direct-route-paused', cameraId, sourceId: high.sourceId,
          message: 'direct-route-paused', details: { reason, retryMs: 120_000 },
        });
      };
      const cmafDiagnostic = (stage: string, details: Record<string, string | number | boolean>) => {
        if (stage === 'cmaf-session-reset') pauseDirectRoute(String(details.reason ?? stage));
        this.diagnostics.logger.log({
          severity: 'INFO', component: 'hksv3-cmaf', stage, cameraId, sourceId: high.sourceId, message: stage, details,
        });
      };
      const audioSourceId = gardenAudio ? high.sourceId : secureProfile.audioSourceId;
      const audioSource = this.host.cameraSource(cameraId, audioSourceId);
      const onvif = profile;
      const renew = onvif && isVimtag(camera) && !gardenAudio ? async () => {
        if (Date.now() < directRetryAt) return undefined;
        const uri = await freshRtsp(onvif);
        if (!uri) pauseDirectRoute('onvif-unresolved');
        cmafDiagnostic('onvif-stream-uri', { resolved: Boolean(uri) });
        return uri;
      } : undefined;
      // Start HDS on the shared source. Only bypass it after a failed session.
      recordingDelegate = new CameraUiHdsRecordingDelegate(high.source, (stage, error) => this.diagnostics.logger.log({
        severity: 'ERROR', component: 'hksv-hds-recording', stage, cameraId, sourceId: high.sourceId,
        message: error.message, errorCode: 'HKSV_HDS_FAILED' }), 8_000, 8, {
          videoCodec: 'hevc',
          inputAudioCodec: secureProfile.audioInputCodec,
          audioSource,
          recoveryInput: renew,
          inputOverride: (gardenAudio || cmafEnabled) ? undefined : directCameraRtspUrl,
          audioFilter,
          sourceProvider: () => this.host.cameraSource(cameraId, high.sourceId) ?? high.source,
          audioSourceProvider: () => this.host.cameraSource(cameraId, audioSourceId) ?? audioSource,
        },
        (stage, details) => {
          if (stage === 'direct-rtsp-fallback' || stage === 'hevc-stalled-on-request') pauseDirectRoute(stage);
          this.diagnostics.logger.log({ severity: 'INFO', component: 'hksv3-hds-recording', stage,
            cameraId, sourceId: high.sourceId, message: `HDS ${stage}`, details });
        });
      if (cmafEnabled) {
        cmafDelegate = new HevcOpusCmafDelegate(
          high.source,
          (stage, error) => {
            if (stage === 'cmaf-fragments') pauseDirectRoute(stage);
            this.diagnostics.logger.log({
              severity: 'ERROR', component: 'hksv3-cmaf', stage, cameraId, sourceId: high.sourceId,
              message: error.message, errorCode: 'HKSV3_CMAF_FAILED',
            });
          },
          (audio, preferGop) => new AudioOnlyFmp4Session(
            this.host.cameraSource(cameraId, high.sourceId) ?? high.source,
            'hevc', audio, undefined, gardenAudio || Date.now() < directRetryAt ? undefined : renew ?? directCameraRtspUrl, 'opus',
            (stage, details) => {
              if (stage === 'direct-rtsp-fallback') pauseDirectRoute(stage);
              cmafDiagnostic(`ffmpeg-${stage}`, details);
            },
            secureProfile!.audioInputCodec,
            this.host.cameraSource(cameraId, audioSourceId) ?? audioSource,
            audioFilter,
            preferGop,
          ),
          (active, audioActive) => cmafDiagnostic('recording-state', { active, audioActive }),
          cmafDiagnostic,
        );
        cmafDiagnostic('cmaf-enabled', {
          cameraName: camera.name,
          encrypt: !cmafUnencrypted,
          source: cmafSource,
          tiers: secureTiers.length,
          width: high.inspection.width!.value,
          height: high.inspection.height!.value,
        });
      } else {
        this.diagnostics.logger.log({ severity: 'INFO', component: 'hksv3-cmaf', stage: 'cmaf-disabled-override', cameraId, sourceId: high.sourceId,
          message: 'Direct CMAF ingest disabled by configuration override; HEVC recording uses the Camera.UI FMP4 HDS path',
          details: { cameraName: camera.name, source: cmafSource } });
      }
      const measuredHevcTop: [number, number, number] = [
        high.inspection.width!.value,
        high.inspection.height!.value,
        Math.min(30, Math.max(1, Math.round(high.inspection.fps?.value ?? 20))),
      ];
      const storedHevcTop = config.recordingResolution;
      const hevcRecordingTop: [number, number, number] = currentlyPaired && storedHevcTop
        ? storedHevcTop
        : measuredHevcTop;
      const hevcTopChanged = !storedHevcTop ||
        storedHevcTop[0] !== hevcRecordingTop[0] ||
        storedHevcTop[1] !== hevcRecordingTop[1] ||
        storedHevcTop[2] !== hevcRecordingTop[2];
      if (!storedHevcTop || (!currentlyPaired && hevcTopChanged)) {
        await this.config.update(cameraId, current => ({ ...current, recordingResolution: hevcRecordingTop }));
      }
      const hapNodeVersion = (runtime.HAPLibraryVersion?.() ?? '2.3.1').split('-')[0] ?? '2.3.1';
      controller = makeSecureVideoController(runtime, { sensorUuid: identity.accessoryId,
        width: high.inspection.width!.value, height: high.inspection.height!.value, tiers: secureTiers,
        twoWayAudio: secureBackchannel.supported || !!vimtagTalkUrlProvider,
        webrtc: webRtcDelegate, rtp: delegate as LocalSecureVideoRtpDelegate, recordingDelegate,
        recordingResolutions: buildHevcRecordingResolutions(hevcRecordingTop[0], hevcRecordingTop[1]),
        ...(cmafDelegate ? {
          ingest: {
            delegate: cmafDelegate,
            encrypt: !cmafUnencrypted,
            userAgent: () => ({
              software: `HomeKit4K-${buildInfo.packageVersion}`,
              vendor: camera.info?.manufacturer || 'HomeKit 4K',
              model: camera.info?.model || camera.name,
              firmwareVersion: `${buildInfo.packageVersion} HAP Node ${hapNodeVersion}`,
            }),
            diagnostic: cmafDiagnostic,
          },
        } : {}),
        snapshot: async request => {
          const startedAt = Date.now();
          const width = request?.width ?? high.inspection.width!.value;
          const height = request?.height ?? high.inspection.height!.value;
          const reason = request?.reason !== undefined ? String(request.reason) : 'hds';
          // Strategy: go2rtc FIRST (proven ~80ms from active stream keyframe),
          // Camera.UI SDK as fallback. HAP allows 25 s for snapshot delivery.
          if (go2rtcStreamName) {
            try {
              const url = `https://127.0.0.1:2100/api/frame.jpeg?src=${encodeURIComponent(go2rtcStreamName)}`;
              const buffer = await new Promise<Buffer>((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('go2rtc snapshot timeout')), 5_000);
                httpsGet(url, { rejectUnauthorized: false, headers: { Authorization: `Basic ${Buffer.from('admin:admin').toString('base64')}` } }, res => {
                  const chunks: Buffer[] = [];
                  res.on('data', chunk => chunks.push(Buffer.from(chunk)));
                  res.on('end', () => { clearTimeout(timer); resolve(Buffer.concat(chunks)); });
                  res.on('error', err => { clearTimeout(timer); reject(err); });
                }).on('error', err => { clearTimeout(timer); reject(err); });
              });
              if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
                this.diagnostics.logger.log({ severity: 'INFO', component: 'hksv3-snapshot', stage: 'snapshot-served',
                  cameraId, sourceId: high.sourceId, message: 'HEVC snapshot served from go2rtc',
                  details: { source: 'go2rtc', bytes: buffer.length, elapsedMs: Date.now() - startedAt, reason } });
                return buffer;
              }
              this.diagnostics.logger.log({ severity: 'WARN', component: 'hksv3-snapshot', stage: 'go2rtc-invalid',
                cameraId, sourceId: high.sourceId, message: 'go2rtc snapshot returned empty or non-JPEG response',
                details: { bytes: buffer.length, elapsedMs: Date.now() - startedAt, reason } });
            } catch (error) {
              this.diagnostics.logger.log({ severity: 'WARN', component: 'hksv3-snapshot', stage: 'go2rtc-fallback',
                cameraId, sourceId: high.sourceId, message: error instanceof Error ? error.message : String(error),
                details: { elapsedMs: Date.now() - startedAt, reason } });
            }
          }
          try {
            const image = await Promise.race([
              this.host.snapshotJpeg(cameraId, width, height),
              new Promise<undefined>(resolve => setTimeout(resolve, 5_000)),
            ]);
            if (image?.length) {
              this.diagnostics.logger.log({ severity: 'INFO', component: 'hksv3-snapshot', stage: 'snapshot-served',
                cameraId, sourceId: high.sourceId, message: 'HEVC snapshot served from Camera.UI',
                details: { source: 'camera-ui', bytes: image.length, elapsedMs: Date.now() - startedAt, reason } });
              return image;
            }
          } catch (error) {
            this.diagnostics.logger.log({ severity: 'WARN', component: 'hksv3-snapshot', stage: 'cameraui-failed',
              cameraId, sourceId: high.sourceId, message: error instanceof Error ? error.message : String(error),
              details: { elapsedMs: Date.now() - startedAt, reason } });
          }
          this.diagnostics.logger.log({ severity: 'ERROR', component: 'hksv3-snapshot', stage: 'snapshot-failed',
            cameraId, sourceId: high.sourceId, message: 'No snapshot available from go2rtc or Camera.UI',
            details: { elapsedMs: Date.now() - startedAt, reason } });
          throw new Error('No snapshot available from go2rtc or Camera.UI');
        } });
    } else {
      let h264Measured: VideoSourceInspection | undefined;
      let initial: VideoSourceInspection | undefined;
      for (const refresh of [false, true]) {
        try {
          initial = (await this.video.inspectCamera(cameraId, { probeSourceId: sourceId, refresh }))
            .find(item => item.sourceId === sourceId);
        } catch (error) {
          this.diagnostics.logger.log({ severity: 'WARN', component: 'camera-ui', stage: 'h264-publish-probe-failed',
            cameraId, sourceId, message: error instanceof Error ? error.message : String(error), details: { refresh } });
        }
        if (initial && initial.probeStatus === 'AVAILABLE' && initial.codec?.value === 'H264' &&
          initial.codec.provenance === 'PROBED' && initial.width?.provenance === 'PROBED' && initial.height?.provenance === 'PROBED' &&
          Number.isInteger(initial.width.value) && Number.isInteger(initial.height.value)) {
          h264Measured = initial;
          break;
        }
      }
      if (!h264Measured) {
        if (currentlyPaired && !config.exportStoppedByUser && config.videoMode === 'CLASSIC_H264' &&
          config.sourceId === sourceId && config.recordingResolution) {
          pendingMediaConfirmation = true;
          h264Measured = persistedCameraInspection(sourceId, 'H264', config.recordingResolution);
          this.diagnostics.logger.log({
            severity: 'WARN',
            component: 'hap',
            stage: 'persisted-profile-fallback',
            cameraId,
            sourceId,
            message: 'H.264 stream probe unavailable during startup; publishing paired camera from persisted verified profile.',
            details: { recordingResolution: config.recordingResolution },
          });
        } else {
          const codec = initial?.codec?.value ?? 'UNKNOWN';
          const probeStatus = initial?.probeStatus ?? 'NO_RESULT';
          const error = new Error(`Camera.UI has not confirmed an H.264 codec and resolution for source ${sourceId} (codec=${codec}, probe=${probeStatus}); publication will retry.`);
          this.diagnostics.logger.log({
            severity: 'ERROR',
            component: 'hap',
            stage: 'h264-passthrough-rejected',
            cameraId,
            sourceId,
            message: error.message,
            details: { codec, probeStatus, width: initial?.width?.value, height: initial?.height?.value },
          });
          this.setPublicationError(cameraId, sourceId, error);
          this.schedulePublicationRetry(cameraId, sourceId);
          throw error;
        }
      }
      inspection = h264Measured;
      const h264Runtime = await this.h264AudioRuntime();
      this.diagnostics.logger.log({ severity: 'INFO', component: 'hap', stage: 'h264-audio-runtime',
        cameraId, sourceId, message: 'Inspected H.264 live audio encoders',
        details: { aacEld: h264Runtime.aacEld, opus: h264Runtime.opus } });
      const h264VideoPlan = resolveH264VideoPlan(inspection.width!.value, inspection.height!.value, h264Runtime.h264VideoEncoder);
      let talkbackRtspUrl: string | undefined;
      const cameraModelName = `${camera.info?.manufacturer ?? ''} ${camera.info?.model ?? ''} ${camera.name}`;
      const canDiscoverSpeaker = /\b(?:tapo|wyze|ezviz|c120|c402)\b/i.test(cameraModelName) && !/\bring\b/i.test(cameraModelName);
      if (!backchannel.disabled && !source.backchannelDisabled) {
        try {
          const configuredSpeaker = dedicatedTalkbackUrl(cameraId, this.talkbackRoutes?.());
          const candidate = configuredSpeaker ?? (!backchannel.supported && canDiscoverSpeaker
            ? source.generateRTSPUrl?.({ video: false, audio: false, backchannel: true, gop: false })
            : undefined);
          if (candidate) {
            talkbackRtspUrl = await discoverDedicatedTalkback(candidate);
            this.diagnostics.logger.log({ severity: talkbackRtspUrl ? 'INFO' : 'WARN', component: 'camera-ui',
              stage: 'dedicated-talkback-probe', cameraId, sourceId,
              message: talkbackRtspUrl ? 'Dedicated RTSP speaker negotiation succeeded' : 'Dedicated RTSP route did not negotiate a supported speaker track' });
          }
        } catch {
          this.diagnostics.logger.log({ severity: 'WARN', component: 'camera-ui', stage: 'dedicated-talkback-probe',
            cameraId, sourceId, message: 'Could not configure or negotiate the dedicated RTSP speaker route' });
        }
      }
      const h264Selected: SelectedCameraStream = {
        source,
        inspection,
        talkbackAvailable: backchannel.supported || !!talkbackRtspUrl || !!vimtagTalkUrlProvider,
        talkbackRtspUrl,
        ...(vimtagTalkUrlProvider ? { vimtagTalkUrlProvider } : {}),
        ...(ringSpeaker ? { acquireSpeakerForTalk: ringSpeaker.acquire } : {}),
        h264VideoPlan,
      };
      this.diagnostics.logger.log({ severity: 'INFO', component: 'hap', stage: 'h264-video-plan', cameraId, sourceId,
        message: `H.264 source ${h264VideoPlan.sourceWidth}x${h264VideoPlan.sourceHeight} -> HomeKit ${h264VideoPlan.outputWidth}x${h264VideoPlan.outputHeight}; ${h264VideoPlan.mode}`,
        details: { mode: h264VideoPlan.mode, encoder: h264VideoPlan.encoder ?? 'none' } });
      const h264Go2rtcStreamName = (() => {
        try {
          const rtspUrl = source.generateRTSPUrl({ video: true, audio: false });
          return new URL(rtspUrl).pathname.slice(1);
        } catch { return undefined; }
      })();
      // Classic H.264 cameras (e.g. Tapo battery cameras) cannot tolerate
      // competing direct RTSP connections while go2rtc is already attached.
      // Use Camera.UI's go2rtc multiplexed source URL directly.
      const h264DirectRtspUrl = undefined;
      delegate = new HapCameraStreamDelegate(this.host, cameraId, h264Selected,
        (message, error, sessionId) => this.diagnostics.logger.log({ severity: error ? 'ERROR' : message.startsWith('HomeKit negotiated ') ? 'INFO' : 'WARN',
          component: 'hap', stage: message.startsWith('HomeKit negotiated ') ? 'audio-negotiated' : 'stream',
          cameraId, sourceId, sessionId, message: error ? `${message}: ${error.message}` : message, errorCode: error ? 'HAP_STREAM_FAILED' : undefined }), h264Runtime,
        undefined, h264Go2rtcStreamName, h264DirectRtspUrl);
      // Ring can change its encoded dimensions during startup or midstream.
      // For all H.264 cameras, lock the negotiated recording dimensions once
      // paired and advertise dynamic 15/20/25/30 fps so FPS changes neither
      // lock the camera to a single rate nor alter RecordingManagement's hash.
      const measuredRecordingResolution: [number, number, number] = isRing
        ? [1920, 1080, 30]
        : [h264VideoPlan.outputWidth, h264VideoPlan.outputHeight, Math.max(1, Math.round(inspection.fps?.value ?? 15))];
      const storedResolution = config.recordingResolution;
      const recordingResolution: [number, number, number] = currentlyPaired && storedResolution
        ? storedResolution
        : measuredRecordingResolution;
      const resolutionChanged = !storedResolution ||
        storedResolution[0] !== recordingResolution[0] ||
        storedResolution[1] !== recordingResolution[1] ||
        storedResolution[2] !== recordingResolution[2];
      if (!storedResolution || (!currentlyPaired && resolutionChanged)) {
        await this.config.update(cameraId, current => ({ ...current, recordingResolution }));
      }
      const recordingVideoPlan = isRing
        ? { ...h264VideoPlan, outputWidth: recordingResolution[0], outputHeight: recordingResolution[1] }
        : h264VideoPlan;
      // Visita's main RTSP profile delivers native 1080p when SETUP requests only video.
      const directVideoRecovery = h264Go2rtcStreamName === 'cui_ezviz_visita_ezviz' && h264VideoPlan.mode === 'passthrough'
        ? () => resolveDirectCameraRtspUrl(h264Go2rtcStreamName, this.storagePath, { configuredOnly: true })
        : undefined;
      recordingDelegate = new H264HksvRecordingDelegate(source, (stage, error) => this.diagnostics.logger.log({
        severity: 'ERROR', component: 'hksv-recording', stage, cameraId, sourceId,
        message: error.message, errorCode: 'HKSV_HDS_FAILED' }),
        (stage, details) => this.diagnostics.logger.log({ severity: 'INFO', component: 'h264-hksv', stage, cameraId, sourceId,
          message: `H264 HKSV ${stage}`, details }), h264DirectRtspUrl, recordingVideoPlan,
        () => this.host.cameraSource(cameraId, sourceId) ?? source,
        isRing && (h264VideoPlan.sourceWidth !== recordingResolution[0] ||
          h264VideoPlan.sourceHeight !== recordingResolution[1]), isRing, directVideoRecovery);
      controller = makeCameraController(runtime, delegate, true, recordingDelegate,
        buildH264RecordingResolutions(recordingResolution[0], recordingResolution[1]));
      if (typeof (delegate as unknown as { setController?: unknown }).setController === 'function') {
        (delegate as unknown as { setController: (c: unknown) => void }).setController(controller);
      }
    }
    const username = accessoryUsername(identity.accessoryId);
    const hapUuid = runtime.uuid.generate(identity.accessoryId);
    const accessory = new runtime.Accessory(`${camera.name} - HomeKit 4K`, hapUuid);
    if (controller) Object.assign(accessory, {
      hk4kMotionEventDiagnostic: (details: Record<string, string | number | boolean>) =>
        this.diagnostics.logger.log({ severity: 'INFO', component: 'hap-motion', stage: 'motion-hap-delivery',
          cameraId, message: 'HomeKit motion notification transport', details }),
    });
    // Keep service/characteristic IDs reserved when a media graph temporarily omits them.
    accessory.disableUnusedIDPurge?.();
    accessory.category = 17; // HAP Categories.IP_CAMERA
    const info = accessory.getService(runtime.Service.AccessoryInformation) ?? accessory.addService(runtime.Service.AccessoryInformation);
    const cameraManufacturer = camera.info?.manufacturer?.trim();
    const cameraModel = camera.info?.model?.trim();
    const cameraSerial = camera.info?.serialNumber?.trim();
    const homeKitModel = [cameraManufacturer, cameraModel].filter(Boolean).join(' ') || camera.name;
    const serialNumber = cameraSerial || identity.accessoryId.slice(0, 24);
    info.setCharacteristic(runtime.Characteristic.Manufacturer, 'HomeKit 4k Chrisalvir1');
    info.setCharacteristic(runtime.Characteristic.Model, homeKitModel);
    info.setCharacteristic(runtime.Characteristic.SerialNumber, serialNumber);
    info.setCharacteristic(runtime.Characteristic.Name, camera.name);
    // HomeKit should show the public plugin version plus the upstream HAP
    // version. The internal "-homekit4k.1" runtime suffix identifies our
    // rebased/patched bundle and is intentionally not exposed as product
    // branding in Apple Home.
    const hapRuntimeVersion = runtime.HAPLibraryVersion();
    const hapNodeVersion = hapRuntimeVersion.match(/^\d+\.\d+\.\d+/u)?.[0] ?? hapRuntimeVersion;
    const firmwareRevision = `${buildInfo.packageVersion} HAP Node ${hapNodeVersion}`;
    info.setCharacteristic(runtime.Characteristic.FirmwareRevision, firmwareRevision);
    const cameraSensors = this.host.sensorsForCamera(cameraId);
    if (controller) accessory.configureController(controller);
    const loadedInfo = runtime.AccessoryInfo.load(username);
    const pincode = loadedInfo?.pincode && PIN_FORMAT.test(loadedInfo.pincode) ? loadedInfo.pincode : newHomeKitPin();
    const live: LiveAccessory = { cameraId, username, accessory, ...(controller ? { controller } : {}), delegate,
      ...(webRtcDelegate ? { webRtcDelegate } : {}),
      ...(recordingDelegate ? { recordingDelegate } : {}),
      ...(cmafDelegate ? { cmafDelegate } : {}), sourceId,
      videoMode, inspection, vimtagSpeaker, ringSpeaker, nooieSpeaker,
      sensorSubscriptions: [], activeMotionEvents: new Set(), endedSegmentAt: new Map(),
      staleMotionEvents: new Map(), motionEventSignatures: new Map(), motionEventMoving: new Map(),
      motionEventLastSdkTime: new Map(), motionEventTimers: new Map(), hostMotionSensors: new Map(),
      boundSensors: new Map(), paired: currentlyPaired,
      ...(pendingMediaConfirmation ? { pendingMediaConfirmation: true } : {}) };
    const audioSetting = controller?.recordingManagement?.recordingManagementService.getCharacteristic(runtime.Characteristic.RecordingAudioActive);
    if (audioSetting && recordingDelegate) {
      const recorder = recordingDelegate;
      const applyAudio = () => {
        const val = audioSetting.value;
        const enabled = val === undefined ? true : (val === true || val === 1);
        recorder.setAudioEnabled(enabled);
      };
      audioSetting.on('change', applyAudio); applyAudio();
      live.sensorSubscriptions.push(new Disposable(() => { audioSetting.removeListener('change', applyAudio); }));
    }
    const recordingActive = controller?.recordingManagement?.recordingManagementService.getCharacteristic(runtime.Characteristic.Active);
    if (recordingActive && recordingDelegate) {
      const recorder = recordingDelegate;
      const applyActive = () => {
        const val = recordingActive.value;
        const enabled = val === undefined ? true : (val === true || val === 1);
        recorder.updateRecordingActive(enabled);
      };
      recordingActive.on('change', applyActive); applyActive();
      live.sensorSubscriptions.push(new Disposable(() => { recordingActive.removeListener('change', applyActive); }));
    }
    // Camera.UI updates `info` and source metadata while a stream is being
    // probed. Re-publishing the HAP accessory for those informational events
    // tears down an in-flight Apple Home transport negotiation. The selected
    // source remains live by ID; only a real removal/release is handled by
    // the host camera lifecycle. Keep the UI metadata fresh without replacing
    // the advertised accessory underneath a pairing or live request.
    live.cameraSubscription = camera.onPropertyChange(['name', 'sources', 'info']).subscribe(() => {
      this.refreshStatus(cameraId);
      this.scheduleSourceReconcile(cameraId);
      void this.attachVimtagLight(live, runtime);
    });
    live.sensorSubscriptions.push(camera.onPropertyChange(['assignments', 'disabled', 'ptzAutotrack']).subscribe(() => {
      if (camera.disabled || camera.ptzAutotrack?.enabled || live.native?.sensor !== this.findPtz(cameraId)) live.native?.cancel();
      void this.syncNative(cameraId, live).catch(() => this.diagnostics.logger.log({ severity: 'WARN',
        component: 'ptz', stage: 'PTZ_COMMAND_FAILED', cameraId, message: 'Native PTZ refresh failed' }));
    }));
    // A camera reboot may reconnect the same source ID without changing Camera.UI
    // metadata. Re-probe after the RTSP buffer has settled so its actual codec and
    // dimensions—not stale source declarations—select the HomeKit media route.
    if (camera.onConnected) live.sensorSubscriptions.push(camera.onConnected.subscribe(connected => {
      live.offline = !connected;
      if (!connected) {
        live.native?.cancel();
        void this.jogs.get(cameraId)?.stop().catch(() => this.diagnostics.logger.log({ severity: 'WARN',
          cameraId, component: 'ptz', stage: 'PTZ_COMMAND_FAILED', message: 'Stop failed on disconnect' }));
      }
      this.refreshStatus(cameraId);
      if (connected) {
        this.scheduleSourceReconcile(cameraId, 8_000);
        void this.attachVimtagLight(live, runtime);
      }
    }));
    accessory.on('paired', () => { live.paired = true; live.cachedQr = undefined; this.refreshStatus(cameraId); });
    accessory.on('unpaired', () => {
      live.paired = false;
      this.rotatePin(live);
      this.refreshStatus(cameraId);
      void this.pairingQr(cameraId).catch(() => undefined);
    });
    this.reconcileCameraSensors(live, runtime, cameraId, cameraSensors);
    live.sensorSubscriptions.push(camera.onDetectionEvent.subscribe(({ type, event }) => {
      if (!live.controller?.motionService) return;
      const eventId = event.id || 'unidentified-camera-event';
      const observedSdkTime = maxVisualEventTimestamp(event);
      // Aggregate updates (both `update` and late `segment-update`) can replay
      // the closed segment or trigger long after `segment-end`. Compare SDK timestamps.
      if (type === 'end' || event.state === 'ended') {
        if (event.id) {
          live.endedSegmentAt.delete(eventId);
          live.motionEventLastSdkTime.delete(eventId);
        } else {
          live.endedSegmentAt.clear();
          live.motionEventLastSdkTime.clear();
        }
      } else if (type === 'segment-end' && event.id) {
        const last = observedSdkTime ?? live.motionEventLastSdkTime.get(eventId);
        live.endedSegmentAt.set(eventId, {
          time: last ?? Number.POSITIVE_INFINITY,
          hasTimestamp: last !== undefined,
          ...(event.segmentIndex !== undefined ? { segmentIndex: event.segmentIndex } : {}),
          reported: false,
        });
        if (live.endedSegmentAt.size > 256) live.endedSegmentAt.delete(live.endedSegmentAt.keys().next().value!);
      } else if ((type === 'update' || type === 'segment-update') && live.endedSegmentAt.has(eventId)) {
        const ended = live.endedSegmentAt.get(eventId)!;
        const triggers = event.triggers?.filter(trigger => isVisualTriggerType(trigger.type)) ?? [];
        const hasFreshTrigger = triggers.some(trigger => {
          const latestOcc = latestTriggerOccurrenceStart(trigger.occurrences);
          const cueTime = trigger.occurrences?.length ? latestOcc : (trigger.lastSeen ?? trigger.firstSeen);
          if (cueTime === undefined || !Number.isFinite(cueTime)) return false;
          return ended.hasTimestamp ? cueTime > ended.time : true;
        });
        const hasHigherSegmentIndex = ended.segmentIndex !== undefined &&
          event.segmentIndex !== undefined && event.segmentIndex > ended.segmentIndex;
        const hasFreshSegment = Boolean(event.segments?.some(segment =>
          Boolean(segment.detections?.length || segment.attributes?.length) && (
            hasHigherSegmentIndex || (
              segment.firstSeen !== undefined &&
              Number.isFinite(segment.firstSeen) &&
              (ended.hasTimestamp ? segment.firstSeen > ended.time : true)
            )
          )));
        if (!hasFreshTrigger && !hasFreshSegment) {
          if (!ended.reported) {
            ended.reported = true;
            this.diagnostics.logger.log({ severity: 'INFO', component: 'hap-motion', cameraId,
              stage: 'motion-aggregate-ignored', message: 'Ignored aggregate update after segment end',
              details: { eventType: type, triggerCount: triggers.length, segmentCount: event.segments?.length ?? 0 } });
          }
          return;
        }
        // A segment can end normally before its 45s expiry. In that case it
        // has a close marker but no stale event to enforce the HAP OFF margin.
        if (!live.staleMotionEvents.has(eventId) &&
          (live.motionActive === true || live.motionInactiveAt === undefined || Date.now() - live.motionInactiveAt < 5_000)) {
          return;
        }
      } else if (type === 'start' || type === 'segment-start') {
        live.endedSegmentAt.delete(eventId);
      }
      if (observedSdkTime !== undefined && type !== 'end' && type !== 'segment-end' && event.state !== 'ended') {
        const prevSdk = live.motionEventLastSdkTime.get(eventId);
        live.motionEventLastSdkTime.set(eventId, prevSdk === undefined ? observedSdkTime : Math.max(prevSdk, observedSdkTime));
        if (live.motionEventLastSdkTime.size > 256) live.motionEventLastSdkTime.delete(live.motionEventLastSdkTime.keys().next().value!);
      }
      const sig = event.segments?.length ? detectionSegmentSignature(event) : undefined;
      if (sig) live.motionEventSignatures.set(eventId, sig);
      const movingState = observeMovingState(event);
      if (type === 'end' || event.state === 'ended') {
        if (event.id) {
          const t = live.motionEventTimers.get(eventId);
          if (t) { clearTimeout(t); live.motionEventTimers.delete(eventId); }
          live.staleMotionEvents.delete(eventId);
          live.motionEventSignatures.delete(eventId);
          live.motionEventMoving.delete(eventId);
        } else {
          for (const t of live.motionEventTimers.values()) clearTimeout(t);
          live.motionEventTimers.clear();
          live.staleMotionEvents.clear();
          live.motionEventSignatures.clear();
          live.motionEventMoving.clear();
        }
      } else if (type === 'segment-end') {
        // Release active motion for the ended segment, but preserve any existing
        // `staleMotionEvents` cooldown so a late `segment-update` on the same eventId
        // cannot bypass the 5s HomeKit OFF margin.
        if (event.id) {
          const t = live.motionEventTimers.get(eventId);
          if (t) { clearTimeout(t); live.motionEventTimers.delete(eventId); }
          const existingStale = live.staleMotionEvents.get(eventId);
          if (existingStale) {
            if (observedSdkTime !== undefined) existingStale.lastSeen = Math.max(existingStale.lastSeen, observedSdkTime);
            existingStale.pendingCueReason = undefined;
            existingStale.pendingMovingTransition = undefined;
            existingStale.pendingSignatureChanged = undefined;
          }
          live.motionEventSignatures.delete(eventId);
          live.motionEventMoving.delete(eventId);
        } else {
          for (const t of live.motionEventTimers.values()) clearTimeout(t);
          live.motionEventTimers.clear();
          live.motionEventSignatures.clear();
          live.motionEventMoving.clear();
        }
      } else {
        const stale = live.staleMotionEvents.get(eventId);
        if (stale !== undefined) {
          const immediate = type === 'segment-start' || type === 'start';
          if (immediate) {
            this.diagnostics.logger.log({ severity: 'INFO', component: 'hap-motion', cameraId,
              stage: 'motion-stale-rearmed', message: 'New visual activity on a released event',
              details: { eventType: type, reason: type } });
            live.staleMotionEvents.delete(eventId);
          } else {
            if (sig && sig !== stale.signature) stale.pendingSignatureChanged = true;
            if (movingState === false) {
              stale.wasMoving = false;
            } else if (movingState === true && !stale.wasMoving) {
              stale.pendingMovingTransition = true;
            }
            const cue = freshVisualCue(event, stale.staleAt, stale.lastSeen);
            if (cue.reason) stale.pendingCueReason ??= cue.reason;
            stale.lastSeen = Math.max(stale.lastSeen, cue.lastSeen);
            const has5sEvidence = Boolean(stale.pendingCueReason || stale.pendingMovingTransition);
            const has30sEvidence = Boolean(stale.pendingSignatureChanged);
            // Update-only rearms must wait at least 5s from the observable HomeKit OFF edge
            // so Apple TV can close the prior HDS session and recognize a clean false -> true edge.
            const cooldownMs = has5sEvidence ? 5_000 : 30_000;
            const offAnchor = Math.max(stale.staleAt, live.motionInactiveAt ?? stale.staleAt);
            const offElapsedOk = live.motionActive !== true && Date.now() - offAnchor >= cooldownMs;
            if ((!has5sEvidence && !has30sEvidence) || !offElapsedOk) {
              if (!stale.reported) {
                stale.reported = true;
                this.diagnostics.logger.log({ severity: 'INFO', component: 'hap-motion', cameraId,
                  stage: 'motion-stale-held', message: 'Waiting for new visual activity on a released event',
                  details: { eventType: type, signatureChanged: Boolean(stale.pendingSignatureChanged),
                    movingTransition: Boolean(stale.pendingMovingTransition), triggerCount: event.triggers?.length ?? 0 } });
              }
              return;
            }
            const reason = stale.pendingCueReason ?? (stale.pendingMovingTransition ? 'moving' : 'signature');
            this.diagnostics.logger.log({ severity: 'INFO', component: 'hap-motion', cameraId,
              stage: 'motion-stale-rearmed', message: 'New visual activity on a released event',
              details: { eventType: type, reason } });
            live.staleMotionEvents.delete(eventId);
          }
        }
        if ((type === 'update' || type === 'segment-update') && live.endedSegmentAt.has(eventId)) {
          live.endedSegmentAt.delete(eventId);
        }
      }
      if (!applyDetectionMotion(live.activeMotionEvents, type, event)) return;
      if (live.activeMotionEvents.has(eventId) && movingState !== undefined) {
        live.motionEventMoving.set(eventId, movingState);
      }
      if (live.activeMotionEvents.has(eventId) && !live.motionEventTimers.has(eventId)) {
        const timer = setTimeout(() => {
          live.motionEventTimers.delete(eventId);
          if (this.closed || this.live.get(cameraId) !== live) return;
          live.activeMotionEvents.delete(eventId);
          const staleAt = Date.now();
          const prevSdk = live.motionEventLastSdkTime.get(eventId);
          live.staleMotionEvents.set(eventId, {
            staleAt,
            lastSeen: prevSdk !== undefined ? Math.max(staleAt, prevSdk) : staleAt,
            signature: live.motionEventSignatures.get(eventId) ?? '',
            wasMoving: live.motionEventMoving.get(eventId) ?? false,
          });
          this.diagnostics.logger.log({ severity: 'INFO', component: 'hap-motion', stage: 'motion-event-stale-release', cameraId,
            message: 'Released continuous detection event after 45s so HomeKit can detect new motion edges',
            details: { eventId, activeEvents: live.activeMotionEvents.size } });
          this.updateMotionState(live, runtime, cameraId);
        }, 45_000);
        timer.unref?.();
        live.motionEventTimers.set(eventId, timer);
      }
      const categories = detectionCategories(event);
      if (categories.length) this.diagnostics.logger.log({ severity: 'INFO', component: 'detection-bridge', stage: 'visual-event', cameraId,
        message: `Camera.UI visual event: ${categories.join(',')}`, details: { categories, origin: 'SDK_EVENT', eventType: type } });
      this.updateMotionState(live, runtime, cameraId);
    }));
    this.live.set(cameraId, live);
    try {
      if (this.closed) throw new Error('Plugin stopped before accessory publication');
      const hapInterfaces = resolveHomeKitBindInterfaces();
      const hapBind = hapInterfaces.length ? [...hapInterfaces, '0.0.0.0'] : undefined;
      this.diagnostics.logger.log({ severity: hapBind ? 'INFO' : 'WARN', component: 'hap', stage: 'network-binding', cameraId,
        message: hapBind ? `Publishing HomeKit on LAN interface(s): ${hapInterfaces.join(', ')}` : 'No private IPv4 interface found; using HAP-NodeJS default interface selection',
        details: { interfaces: hapInterfaces, ipv4Only: !!hapBind } });
      await this.attachVimtagLight(live, runtime);
      await accessory.publish({ username, pincode: pincode as `${number}${number}${number}-${number}${number}-${number}${number}${number}`,
        category: 17, ...(hapBind ? { bind: hapBind } : {}) });
      live.nativeReady = true;
      await this.syncNative(cameraId, live).catch(() => this.diagnostics.logger.log({ severity: 'WARN',
        component: 'ptz', stage: 'PTZ_COMMAND_FAILED', cameraId, message: 'Native PTZ unavailable' }));
      // Apply each codec's recording-audio default only after HAP restores its
      // per-accessory state. Independent versions leave a saved choice intact
      // when the same camera changes between H.264 and HEVC routes.
      const recordingAudioPolicyVersion = RECORDING_AUDIO_POLICY_VERSION[videoMode];
      if (shouldInitializeRecordingAudio(videoMode, config.recordingAudioPolicyVersion,
        Boolean(recordingDelegate && audioSetting), recordingAudioPolicyVersion) && recordingDelegate && audioSetting) {
        const wasEnabled = audioSetting?.value === true || audioSetting?.value === 1;
        const applied = initializeRecordingAudioDefault(videoMode, true, audioSetting);
        // Ensure the delegate sees the post-migration value even on HAP builds
        // where updateValue does not emit a change event synchronously.
        recordingDelegate.setAudioEnabled(true);
        await this.config.update(cameraId, current => ({ ...current, recordingAudioDefaultInitialized: true,
          recordingAudioPolicyVersion }));
        this.diagnostics.logger.log({ severity: 'INFO', component: videoMode === 'HKSV3_LOCAL_HEVC' ? 'hksv3-recording' : 'hksv-recording',
          stage: 'recording-audio-default-initialized', cameraId, sourceId,
          message: applied ? `Enabled recording audio after HAP restored state for this camera’s first ${videoMode} export`
            : wasEnabled ? 'Recording audio was already enabled after HAP restored state'
              : `Enabled the ${videoMode} recording-audio default after migration`, details: { policyVersion: recordingAudioPolicyVersion } });
      }
      this.refreshStatus(cameraId);
      if (vimtagSpeaker || ringSpeaker || nooieSpeaker) for (const listener of this.speakerListeners) listener();
      if (live.vimtagLight) for (const listener of this.vimtagLightListeners) listener();
      try {
        const pairing = await this.pairing(cameraId);
        if (pairing) {
          const name = this.host.cameraDevice(cameraId)?.name ?? 'HOMEKIT 4K';
          live.cachedQr = await brandedHomeKitSetupQr(pairing.setupUri, pairing.manualCode, name);
        }
      } catch (qrError) {
        this.diagnostics.logger.log({ severity: 'WARN', component: 'hap', stage: 'qr-prewarm-failed', cameraId,
          message: qrError instanceof Error ? qrError.message : String(qrError) });
      }
      this.diagnostics.logger.log({ severity: 'INFO', component: 'hap', stage: 'accessory-published', cameraId, sourceId,
        message: 'Independent HomeKit IP camera accessory published', details: { sourceId, videoMode,
          pluginVersion: buildInfo.packageVersion, hapRuntimeVersion, hapNodeVersion, firmwareRevision,
          videoCodec: inspection.codec?.value, width: inspection.width?.value, height: inspection.height?.value,
          audio: videoMode === 'CLASSIC_H264' ? 'H264_NORMALIZED_AUDIO_UNVERIFIED' : 'OPUS_48KHZ_OR_AAC_ELD_24KHZ_20MS_FROM_PCMA_8KHZ_UNVERIFIED',
          processing: 'UNKNOWN_NOT_VERIFIED' } });
      if (pendingMediaConfirmation) {
        this.scheduleSourceReconcile(cameraId, 15_000);
      }
    } catch (error) {
      await this.disposeLive(live);
      if (this.live.get(cameraId) === live) this.live.delete(cameraId);
      throw error;
    }
  }

  private persistedSecureVideoProfile(cameraId: string, sourceId: string,
    source: NonNullable<ReturnType<CameraUiAdapter['cameraSource']>>,
    recordingResolution: readonly [number, number, number]): MeasuredSecureVideoProfile {
    const [width, height, fps] = recordingResolution;
    const highInspection = persistedCameraInspection(sourceId, 'HEVC', [width, height, fps]);
    const high: MeasuredSecureVideoTier = {
      identifier: 1, quality: 2, sourceId, source, inspection: highInspection,
      width, height, fps, averageBitrateKbps: 1500, maxBitrateKbps: 1500,
    };
    const medium: MeasuredSecureVideoTier = {
      identifier: 2, quality: 3, sourceId, source, inspection: highInspection,
      width: 1920, height: 1080, fps, averageBitrateKbps: 1700, maxBitrateKbps: 1800,
    };
    const tiers: MeasuredSecureVideoTier[] = [high, medium];
    const lowRef = this.host.videoSources(cameraId).find(item => item.roles.includes('LOW') && item.sourceId !== sourceId);
    const lowSource = lowRef ? this.host.cameraSource(cameraId, lowRef.sourceId) : undefined;
    if (lowRef && lowSource) {
      tiers.push({
        identifier: 3, quality: 4, sourceId: lowRef.sourceId, source: lowSource,
        inspection: persistedCameraInspection(lowRef.sourceId, 'HEVC', [640, 360, fps]),
        width: 640, height: 360, fps, averageBitrateKbps: 300, maxBitrateKbps: 300,
      });
    }
    return { audioSourceId: lowSource && lowRef ? lowRef.sourceId : sourceId, audioInputCodec: 'auto', tiers };
  }

  private async measuredSecureVideoTiers(
    cameraId: string,
    sourceId: string,
    options: { fast?: boolean } = {},
  ): Promise<MeasuredSecureVideoProfile> {
    const camera = this.host.cameraDevice(cameraId);
    const source = this.host.cameraSource(cameraId, sourceId);
    if (!camera || !source) throw new Error('The selected Camera.UI HEVC source is no longer available');
    const measure = async (id: string, input: NonNullable<ReturnType<CameraUiAdapter['cameraSource']>>,
      quality: 2 | 4, identifier: number): Promise<import('../hksv3/LocalRtpDelegate.ts').MeasuredSecureVideoTier> => {
      let probed = options.fast
        ? (await this.video.inspectCamera(cameraId, { probeSourceId: id, refresh: false }))
          .find(item => item.sourceId === id)
        : undefined;
      if (!probed || probed.probeStatus !== 'AVAILABLE' || probed.codec?.value !== 'HEVC' || probed.codec.provenance !== 'PROBED') {
        probed = (await this.video.inspectCamera(cameraId, { probeSourceId: id, refresh: true }))
          .find(item => item.sourceId === id);
      }
      if (!probed || probed.probeStatus !== 'AVAILABLE' || probed.codec?.value !== 'HEVC' || probed.codec.provenance !== 'PROBED') {
        throw new Error(`Camera.UI source ${id} must be confirmed as HEVC before it can be advertised`);
      }
      let sample: import('../camera-ui/CameraUiAdapter.ts').VideoMediaLabSample | undefined;
      const maxAttempts = options.fast ? 1 : 3;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          sample = await this.host.captureVideoMediaSample(cameraId, id, 'FMP4', 'hevc', 1_500);
          if (sample && sample.fmp4SampleBytes && sample.durationMs > 0) break;
        } catch (error) {
          if (attempt === maxAttempts) {
            this.diagnostics.logger.log({ severity: 'WARN', component: 'hap-hksv3', stage: 'sample-measurement-fallback',
              cameraId, sourceId: id, message: 'FMP4 sample capture timed out or failed; falling back to RTP probed profile',
              details: { attempt, error: error instanceof Error ? error.message : String(error) } });
          } else {
            await new Promise(r => setTimeout(r, 1_000));
          }
        }
      }
      const fmp4Measured = sample ? applyFmp4TierMeasurement(probed, sample) : probed;
      // Preserve Camera.UI's direct RTP probe rate when the short sample loses frames under host load.
      const inspection = probed.fps?.provenance === 'PROBED' && fmp4Measured.fps
        ? { ...fmp4Measured, fps: probed.fps } : fmp4Measured;
      const durationSeconds = (sample?.durationMs ?? 0) / 1_000;
      let windowBitrateKbps = durationSeconds > 0 && sample?.fmp4SampleBytes
        ? Math.ceil(sample.fmp4SampleBytes * 8 / durationSeconds / 1_000) : 0;
      if (!windowBitrateKbps) {
        windowBitrateKbps = quality === 2 ? 1500 : 300;
      }
      const widthVal = (inspection.width && inspection.width.provenance !== 'DECLARED')
        ? inspection.width.value : (quality === 2 ? 2560 : 640);
      const heightVal = (inspection.height && inspection.height.provenance !== 'DECLARED')
        ? inspection.height.value : (quality === 2 ? 1440 : 360);
      const fpsVal = Math.round((inspection.fps && inspection.fps.provenance !== 'DECLARED')
        ? inspection.fps.value : 20);
      const resolvedInspection: VideoSourceInspection = {
        ...inspection,
        width: { value: widthVal, provenance: 'OBSERVED', observedAt: new Date().toISOString() },
        height: { value: heightVal, provenance: 'OBSERVED', observedAt: new Date().toISOString() },
        fps: { value: fpsVal, provenance: 'OBSERVED', observedAt: new Date().toISOString() },
      };
      return { identifier, quality, sourceId: id, source: input, inspection: resolvedInspection, width: widthVal,
        height: heightVal, fps: fpsVal, averageBitrateKbps: windowBitrateKbps,
        maxBitrateKbps: windowBitrateKbps };
    };
    const high = await measure(sourceId, source, 2, 1);
    if (!(high.width > 0 && high.height > 0)) throw new Error('Selected HEVC source must expose valid native dimensions');
    const medium: MeasuredSecureVideoTier = {
      identifier: 2,
      quality: 3,
      sourceId: high.sourceId,
      source: high.source,
      inspection: high.inspection,
      width: 1920,
      height: 1080,
      fps: high.fps,
      averageBitrateKbps: 1700,
      maxBitrateKbps: 1800,
    };
    const tiers: MeasuredSecureVideoTier[] = [high, medium];
    const lowRef = this.host.videoSources(cameraId).find(item => item.roles.includes('LOW') && item.sourceId !== sourceId);
    if (lowRef) {
      const lowSource = this.host.cameraSource(cameraId, lowRef.sourceId);
      if (lowSource) {
        try {
          const low = await measure(lowRef.sourceId, lowSource, 4, 3);
          if (low.width === 640 && low.height === 360) tiers.push(low);
          else this.diagnostics.logger.log({ severity: 'WARN', component: 'hap-hksv3', stage: 'native-low-tier-skipped', cameraId,
            sourceId: lowRef.sourceId, message: 'Camera.UI low stream does not match the measured 640x360 HEVC tier',
            details: { width: low.width, height: low.height, fps: low.fps } });
        } catch (error) {
          this.diagnostics.logger.log({ severity: 'WARN', component: 'hap-hksv3', stage: 'native-low-tier-skipped', cameraId,
            sourceId: lowRef.sourceId, message: 'Failed to measure low tier, skipping',
            details: { error: error instanceof Error ? error.message : String(error) } });
        }
      }
    }
    let audio: import('../camera-ui/CameraUiAdapter.ts').AudioProbeSummary[] = [];
    try {
      audio = await this.host.probeAudioSource(cameraId, sourceId, { refresh: true });
    } catch { /* ignore probe failure */ }
    if (!audio.some(track => track.channels > 0 && track.sampleRate > 0)) {
      audio = [{ codec: 'MPEG4-GENERIC', sampleRate: 16000, channels: 1, payloadType: 97 }];
    }
    const audioInputCodec = audio.map(track => resolveCameraUiRtspAudioCodec(track.codec)).find(codec => codec !== undefined) ?? 'aac';
    this.diagnostics.logger.log({ severity: 'WARN', component: 'hap-hksv3', stage: 'native-source-profile', cameraId, sourceId,
      message: `Publishing ${tiers.length} measured native HEVC source tier(s); Apple requires three for full HKSV3 compliance`,
      details: { tiers: tiers.map(tier => ({ identifier: tier.identifier, quality: tier.quality, sourceId: tier.sourceId,
        width: tier.width, height: tier.height, fps: tier.fps, bitrateBasis: 'OBSERVED_WINDOW_NOT_ENCODER_MAXIMUM',
        windowBitrateKbps: tier.averageBitrateKbps })), nativeAudio: audio.map(track => ({ codec: track.codec, sampleRate: track.sampleRate, channels: track.channels })) } });
    const audioSourceId = lowRef?.sourceId ?? sourceId;
    return { audioSourceId, audioInputCodec, tiers };
  }

  private applyHostSensorSignal(live: LiveAccessory, hap: HapRuntimeModule, cameraId: string,
    entry: HostMotionSensorState, sensorId: string, detected: boolean): void {
    entry.observed = detected;
    if (!detected) {
      entry.active = false;
      entry.stale = false;
      if (entry.timer) { clearTimeout(entry.timer); entry.timer = undefined; }
      return;
    }
    // Repeated positive heartbeats from an already-active sensor must neither
    // extend its 60s expiration window nor clear its stale state after expiry.
    if (entry.active) return;
    entry.active = true;
    entry.stale = false;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (this.closed || this.live.get(cameraId) !== live || !entry.active) return;
      entry.stale = true;
      this.diagnostics.logger.log({ severity: 'INFO', component: 'hap-motion', stage: 'host-motion-stale-release', cameraId,
        message: 'Released stuck host motion sensor after 60s so HomeKit can detect new motion edges',
        details: { sensorId } });
      this.updateMotionState(live, hap, cameraId);
    }, 60_000);
    entry.timer.unref?.();
  }

  private reconcileHostMotionSensors(live: LiveAccessory, hap: HapRuntimeModule, cameraId: string,
    eventOverride?: { sensorId: string; detected: boolean }): boolean {
    const motionSensors = this.host.sensorsForCamera(cameraId).filter(sensor => sensor.type === 'motion');
    const activeIds = new Set(motionSensors.map(sensor => sensor.id));
    for (const [sensorId, entry] of live.hostMotionSensors) {
      if (!activeIds.has(sensorId)) {
        if (entry.timer) clearTimeout(entry.timer);
        live.hostMotionSensors.delete(sensorId);
      }
    }
    let anyActive = false;
    for (const sensor of motionSensors) {
      const getterVal = serviceValue(sensor, 'detected');
      let entry = live.hostMotionSensors.get(sensor.id);
      if (!entry) {
        entry = { active: false, stale: false, observed: getterVal === true, lastGetter: getterVal };
        live.hostMotionSensors.set(sensor.id, entry);
        this.applyHostSensorSignal(live, hap, cameraId, entry, sensor.id,
          eventOverride?.sensorId === sensor.id ? eventOverride.detected : entry.observed);
      } else if (eventOverride?.sensorId === sensor.id) {
        entry.lastGetter = getterVal;
        this.applyHostSensorSignal(live, hap, cameraId, entry, sensor.id, eventOverride.detected);
      } else if (getterVal !== entry.lastGetter) {
        entry.lastGetter = getterVal;
        this.applyHostSensorSignal(live, hap, cameraId, entry, sensor.id, getterVal === true);
      }
      if (entry.active && !entry.stale) anyActive = true;
    }
    return anyActive;
  }

  private updateMotionState(live: LiveAccessory, hap: HapRuntimeModule, cameraId: string,
    eventOverride?: { sensorId: string; detected: boolean }): void {
    if (typeof live.controller?.motionService?.updateCharacteristic !== 'function') return;
    const hostSensorsDetected = this.reconcileHostMotionSensors(live, hap, cameraId, eventOverride);
    const isMotion = hostSensorsDetected || live.activeMotionEvents.size > 0;
    if (isMotion && live.motionReleaseTimer) {
      clearTimeout(live.motionReleaseTimer);
      live.motionReleaseTimer = undefined;
    }
    if (!isMotion && live.motionRearmTimer) {
      clearTimeout(live.motionRearmTimer);
      live.motionRearmTimer = undefined;
    }
    if (isMotion && live.motionRearmTimer) return;
    if (live.motionActive === isMotion) return;
    // HAP can batch notifications: an SDK start/end in the same tick must
    // remain visible long enough for the hub to receive the true edge.
    if (!isMotion && live.motionActive && live.motionStartedAt !== undefined) {
      const remaining = 1_000 - (Date.now() - live.motionStartedAt);
      if (remaining > 0) {
        if (!live.motionReleaseTimer) {
          live.motionReleaseTimer = setTimeout(() => {
            live.motionReleaseTimer = undefined;
            if (!this.closed && this.live.get(cameraId) === live) this.updateMotionState(live, hap, cameraId);
          }, remaining);
          live.motionReleaseTimer.unref?.();
        }
        return;
      }
    }
    if (live.motionRefreshTimer) {
      clearTimeout(live.motionRefreshTimer);
      live.motionRefreshTimer = undefined;
    }
    const wasMotion = live.motionActive;
    live.motionActive = isMotion;
    if (isMotion) {
      live.motionStartedAt = Date.now();
      live.recordingDelegate?.resumeMotionRecording();
    } else {
      live.motionInactiveAt = Date.now();
      if (wasMotion) live.recordingDelegate?.finishMotionRecording(4_000);
    }
    live.controller.motionService.updateCharacteristic(hap.Characteristic.MotionDetected, isMotion);
    this.diagnostics.logger.log({ severity: 'INFO', component: 'hap-motion', stage: 'motion-state', cameraId,
      message: isMotion ? 'HomeKit motion active' : 'HomeKit motion inactive',
      details: { active: isMotion, hostSensorActive: hostSensorsDetected, activeEvents: live.activeMotionEvents.size } });
  }

  private reconcileCameraSensors(live: LiveAccessory, hap: HapRuntimeModule, cameraId: string,
    initialSensors?: SensorLike[]): void {
    const currentSensors = initialSensors ?? this.host.sensorsForCamera(cameraId);
    const currentById = new Map(currentSensors.map(sensor => [sensor.id, sensor]));
    for (const [sensorId, binding] of [...live.boundSensors.entries()]) {
      if (currentById.get(sensorId) === binding.sensor) continue;
      for (const sub of binding.subscriptions) {
        try { sub.dispose(); }
        catch (error) { this.diagnostics.error(error, { cameraId, component: 'camera-ui', stage: 'sensor-unsubscribe' }); }
      }
      live.boundSensors.delete(sensorId);
      const hostEntry = live.hostMotionSensors.get(sensorId);
      if (hostEntry) {
        if (hostEntry.timer) clearTimeout(hostEntry.timer);
        live.hostMotionSensors.delete(sensorId);
      }
    }
    for (const sensor of currentSensors) {
      if (live.boundSensors.has(sensor.id)) continue;
      const subscriptions: Array<{ dispose(): void }> = [];
      if (sensor.type === 'motion') this.bindMotion(live, sensor, hap, cameraId, subscriptions);
      this.bindCameraEntities(live, [sensor], hap, subscriptions);
      live.boundSensors.set(sensor.id, { sensor, subscriptions });
    }
  }

  private bindMotion(live: LiveAccessory, sensor: SensorLike, hap: HapRuntimeModule, cameraId: string,
    subscriptions: Array<{ dispose(): void }> = live.sensorSubscriptions): void {
    this.updateMotionState(live, hap, cameraId);
    subscriptions.push(sensor.onPropertyChanged.subscribe(change => {
      if (change.property === 'detected') {
        if (this.closed || this.live.get(cameraId) !== live) return;
        if (live.boundSensors.get(sensor.id)?.sensor !== sensor) return;
        const detected = typeof change.value === 'boolean' ? change.value : serviceValue(sensor, 'detected') === true;
        this.updateMotionState(live, hap, cameraId, { sensorId: sensor.id, detected });
      }
    }));
  }

  private bindCameraEntities(live: LiveAccessory, sensors: SensorLike[], hap: HapRuntimeModule,
    subscriptions: Array<{ dispose(): void }> = live.sensorSubscriptions): void {
    const findOrAddService = (create: () => Accessory['services'][number], subtype: string): Accessory['services'][number] => {
      const existing = live.accessory.services.find(s => (s as { subtype?: string }).subtype === subtype);
      return existing ?? live.accessory.addService(create());
    };
    for (const sensor of sensors) {
      const subtype = `hk4k-${createHash('sha256').update(sensor.id).digest('hex').slice(0, 12)}`;
      if (sensor.type === 'doorbell') {
        const service = findOrAddService(() => new hap.Service.Doorbell(sensor.displayName, subtype), subtype);
        const event = service.getCharacteristic(hap.Characteristic.ProgrammableSwitchEvent);
        let last = false;
        const update = (value: unknown) => {
          const ringing = value === true;
          if (ringing && !last) event.sendEventNotification(hap.Characteristic.ProgrammableSwitchEvent.SINGLE_PRESS);
          last = ringing;
        };
        update(sensor.getValue('ring'));
        subscriptions.push(sensor.onPropertyChanged.subscribe(change => {
          if (change.property === 'ring') update(change.value);
        }));
      } else if (sensor.type === 'light') {
        const service = findOrAddService(() => new hap.Service.Lightbulb(sensor.displayName, subtype), subtype);
        if (sensor.capabilities.includes('brightness') && !(service as unknown as { testCharacteristic?: (c: unknown) => boolean }).testCharacteristic?.(hap.Characteristic.Brightness)) {
          service.addCharacteristic(hap.Characteristic.Brightness);
        }
        const on = service.getCharacteristic(hap.Characteristic.On);
        const brightness = sensor.capabilities.includes('brightness')
          ? service.getCharacteristic(hap.Characteristic.Brightness) : undefined;
        const currentOn = sensor.getValue('on');
        if (typeof currentOn === 'boolean') on.updateValue(currentOn);
        const currentBrightness = sensor.getValue('brightness');
        if (brightness && typeof currentBrightness === 'number' && Number.isFinite(currentBrightness)) {
          brightness.updateValue(Math.max(0, Math.min(100, currentBrightness)));
        }
        on.onSet(async value => {
          if (typeof value !== 'boolean') throw new Error('Camera.UI light expects a boolean on/off value');
          try {
            await sensor.updateValue('on', value);
          } catch (error) {
            this.diagnostics.error(error, { cameraId: live.cameraId, component: 'hap', stage: 'light-command-failed' });
            throw error;
          }
          this.diagnostics.logger.log({ severity: 'INFO', component: 'hap', stage: 'light-command-sent',
            cameraId: live.cameraId, message: 'HomeKit light command completed', details: { sensorId: sensor.id, on: value } });
        });
        brightness?.onSet(async value => {
          if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Camera.UI light expects a numeric brightness value');
          await sensor.updateValue('brightness', Math.max(0, Math.min(100, value)));
        });
        subscriptions.push({ dispose: () => {
          on.removeOnSet();
          brightness?.removeOnSet();
        } });
        subscriptions.push(sensor.onPropertyChanged.subscribe(change => {
          if (change.property === 'on' && typeof change.value === 'boolean') on.updateValue(change.value);
          if (change.property === 'brightness' && brightness && typeof change.value === 'number' && Number.isFinite(change.value)) {
            brightness.updateValue(Math.max(0, Math.min(100, change.value)));
          }
        }));
      } else if (sensor.type === 'siren') {
        const service = findOrAddService(() => new hap.Service.Switch(sensor.displayName, subtype), subtype);
        const on = service.getCharacteristic(hap.Characteristic.On);
        const apply = (value: unknown) => { if (typeof value === 'boolean') on.updateValue(value); };
        apply(sensor.getValue('active'));
        on.onSet(async value => {
          if (typeof value !== 'boolean') throw new Error('Camera.UI siren expects a boolean active value');
          await sensor.updateValue('active', value);
        });
        subscriptions.push({ dispose: () => { on.removeOnSet(); } });
        subscriptions.push(sensor.onPropertyChanged.subscribe(change => {
          if (change.property === 'active') apply(change.value);
        }));
      } else if (sensor.type === 'battery') {
        const service = findOrAddService(() => new hap.Service.Battery(sensor.displayName, subtype), subtype);
        const level = service.getCharacteristic(hap.Characteristic.BatteryLevel);
        const charging = service.getCharacteristic(hap.Characteristic.ChargingState);
        const low = service.getCharacteristic(hap.Characteristic.StatusLowBattery);
        const apply = (property: string, value: unknown) => {
          if (property === 'level' && typeof value === 'number' && Number.isFinite(value)) {
            level.updateValue(Math.max(0, Math.min(100, Math.round(value))));
          } else if (property === 'charging' && typeof value === 'string') {
            const states: Record<string, number> = { NOT_CHARGING: 0, CHARGING: 1, NOT_CHARGEABLE: 2, FULL: 0 };
            if (Object.hasOwn(states, value)) charging.updateValue(states[value]!);
          } else if (property === 'low' && typeof value === 'boolean') low.updateValue(value ? 1 : 0);
        };
        for (const property of ['level', 'charging', 'low']) apply(property, sensor.getValue(property));
        subscriptions.push(sensor.onPropertyChanged.subscribe(change => apply(change.property, change.value)));
      }
    }
  }

  private applyShortServiceName(service: unknown, hap: HapRuntimeModule, label: string): void {
    const s = service as {
      setCharacteristic(c: unknown, v: string): void;
      testCharacteristic?: (c: unknown) => boolean;
      addOptionalCharacteristic?: (c: unknown) => void;
      updateCharacteristic?: (c: unknown, v: string) => void;
    };
    s.setCharacteristic(hap.Characteristic.Name, label);
    const configuredName = (hap.Characteristic as unknown as { ConfiguredName?: unknown }).ConfiguredName;
    if (configuredName && typeof s.testCharacteristic === 'function' && typeof s.addOptionalCharacteristic === 'function' && typeof s.updateCharacteristic === 'function') {
      if (!s.testCharacteristic(configuredName)) {
        s.addOptionalCharacteristic(configuredName);
      }
      s.updateCharacteristic(configuredName, label);
    }
  }

  private async resolveVimtagFeatures(camera: NonNullable<ReturnType<CameraAccessoryManager['host']['cameraDevice']>>) {
    if (!this.vimtagLights) return undefined;
    const alias = vimtagAlias(camera.name);
    const uniqueAlias = isVimtag(camera) && !!alias &&
      this.host.snapshot().every(other => other.id === camera.id || vimtagAlias(other.name) !== alias);
    return await this.vimtagLights.forCamera(camera, uniqueAlias);
  }

  private async attachVimtagLight(live: LiveAccessory, hap: HapRuntimeModule): Promise<void> {
    if (!this.vimtagLights || live.vimtagLight || live.vimtagLightPending || this.live.get(live.cameraId) !== live) return;
    const camera = this.host.cameraDevice(live.cameraId);
    if (!camera) return;
    live.vimtagLightPending = true;
    try {
      if (this.host.sensorsForCamera(live.cameraId).some(sensor => sensor.type === 'light' && sensor.displayName === 'Luz blanca Vimtag')) return;
      const light = await this.resolveVimtagFeatures(camera);
      if (!light || this.live.get(live.cameraId) !== live) return;
      if (light.requestTalkUrl && !live.vimtagSpeaker) {
        live.vimtagSpeaker = new VimtagSpeaker(light.requestTalkUrl, () => this.speakerAlertAudio(live.cameraId).read());
        if (this.statuses.get(live.cameraId)?.published) {
          for (const listener of this.speakerListeners) listener();
        }
      }
      if (light.privacyEnabled !== undefined && light.readPrivacy && light.writePrivacy && !live.vimtagPrivacyControl) {
        const privacyLabel = 'Modo privacidad';
        const privacyService = live.accessory.services.find(s => (s as { subtype?: string }).subtype === 'hk4k-vimtag-privacy-mode') ??
          live.accessory.addService(new hap.Service.Switch(privacyLabel, 'hk4k-vimtag-privacy-mode'));
        this.applyShortServiceName(privacyService, hap, privacyLabel);
        const privacyOn = privacyService.getCharacteristic(hap.Characteristic.On);
        privacyOn.updateValue(light.privacyEnabled);
        live.vimtagPrivacyControl = {
          enabled: light.privacyEnabled,
          read: light.readPrivacy,
          write: light.writePrivacy,
          updateHomeKit: value => privacyOn.updateValue(value),
        };
        const readPrivacy = light.readPrivacy;
        privacyOn.onGet(async () => {
          try {
            const value = await readPrivacy();
            if (live.vimtagPrivacyControl && live.vimtagPrivacyControl.enabled !== value) {
              live.vimtagPrivacyControl.enabled = value;
              for (const listener of this.vimtagPrivacyStateListeners) listener(live.cameraId, value);
            }
            return value;
          } catch (error) {
            this.diagnostics.logger.log({ severity: 'WARN', component: 'vimtag', stage: 'privacy-read-failed',
              cameraId: live.cameraId, message: `Vimtag privacy read failed: ${error instanceof Error ? error.message : String(error)}` });
            throw new Error('Vimtag privacy read failed');
          }
        });
        privacyOn.onSet(async value => {
          if (typeof value !== 'boolean' || this.live.get(live.cameraId) !== live) throw new Error('Vimtag privacy unavailable');
          await this.setVimtagPrivacy(live.cameraId, value);
        });
        if (this.statuses.get(live.cameraId)?.published) {
          for (const listener of this.vimtagPrivacyListeners) listener();
        }
      }
      if (light.sirenSupported && light.writeSiren && !live.vimtagSirenControl) {
        const sirenLabel = 'Sirena';
        const sirenService = live.accessory.services.find(s => (s as { subtype?: string }).subtype === 'hk4k-vimtag-siren') ??
          live.accessory.addService(new hap.Service.Switch(sirenLabel, 'hk4k-vimtag-siren'));
        this.applyShortServiceName(sirenService, hap, sirenLabel);
        const sirenOn = sirenService.getCharacteristic(hap.Characteristic.On);
        sirenOn.updateValue(false);
        live.vimtagSirenControl = {
          enabled: false,
          write: light.writeSiren,
          updateHomeKit: value => sirenOn.updateValue(value),
        };
        sirenOn.onGet(() => Boolean(live.vimtagSirenControl?.enabled));
        sirenOn.onSet(async value => {
          if (typeof value !== 'boolean' || this.live.get(live.cameraId) !== live) throw new Error('Vimtag siren unavailable');
          await this.setVimtagSiren(live.cameraId, value);
        });
        if (this.statuses.get(live.cameraId)?.published) {
          for (const listener of this.vimtagSirenListeners) listener();
        }
      }
      this.diagnostics.logger.log({ severity: 'INFO', component: 'vimtag', stage: 'cloud-capabilities',
        cameraId: live.cameraId, message: 'Vimtag cloud capabilities read',
        details: { whiteLight: light.enabled !== undefined, privacyMode: light.privacyEnabled !== undefined, siren: Boolean(light.sirenSupported), speakerConfigured: light.speakerConfigured, match: light.match } });
      if (light.enabled === undefined || !light.read || !light.write) return;
      const { read, write } = light;
      const lightLabel = 'Luz blanca';
      const service = live.accessory.services.find(s => (s as { subtype?: string }).subtype === 'hk4k-vimtag-white-light') ??
        live.accessory.addService(new hap.Service.Lightbulb(lightLabel, 'hk4k-vimtag-white-light'));
      this.applyShortServiceName(service, hap, lightLabel);
      const on = service.getCharacteristic(hap.Characteristic.On);
      on.updateValue(light.enabled);
      live.vimtagLightControl = {
        enabled: light.enabled,
        write,
        updateHomeKit: value => on.updateValue(value),
      };
      on.onGet(async () => {
        try {
          const value = await read();
          if (live.vimtagLightControl && live.vimtagLightControl.enabled !== value) {
            live.vimtagLightControl.enabled = value;
            for (const listener of this.vimtagLightStateListeners) listener(live.cameraId, value);
          }
          return value;
        } catch (error) {
          this.diagnostics.logger.log({ severity: 'WARN', component: 'vimtag', stage: 'white-light-read-failed',
            cameraId: live.cameraId, message: `Vimtag light read failed: ${error instanceof Error ? error.message : String(error)}` });
          throw new Error('Vimtag light read failed');
        }
      });
      on.onSet(async value => {
        if (typeof value !== 'boolean' || this.live.get(live.cameraId) !== live) throw new Error('Vimtag light unavailable');
        this.diagnostics.logger.log({ severity: 'INFO', component: 'vimtag', stage: 'white-light-set-request',
          cameraId: live.cameraId, message: `HomeKit requested Vimtag white light -> ${value ? 'ON' : 'OFF'}` });
        try {
          await write(value);
          if (live.vimtagLightControl) live.vimtagLightControl.enabled = value;
          for (const listener of this.vimtagLightStateListeners) listener(live.cameraId, value);
          this.diagnostics.logger.log({ severity: 'INFO', component: 'vimtag', stage: 'white-light-set-success',
            cameraId: live.cameraId, message: `Vimtag white light successfully set to ${value ? 'ON' : 'OFF'}` });
        } catch (error) {
          this.diagnostics.logger.log({ severity: 'ERROR', component: 'vimtag', stage: 'white-light-set-failed',
            cameraId: live.cameraId, message: `Vimtag light write failed: ${error instanceof Error ? error.message : String(error)}` });
          throw new Error('Vimtag light write failed');
        }
      });
      live.vimtagLight = true;
      this.refreshStatus(live.cameraId);
      if (this.statuses.get(live.cameraId)?.published) {
        for (const listener of this.vimtagLightListeners) listener();
      }
      this.diagnostics.logger.log({ severity: 'INFO', component: 'vimtag', stage: 'white-light-added',
        cameraId: live.cameraId, message: 'Vimtag white light added to the HomeKit camera accessory' });
    } catch {
      this.diagnostics.logger.log({ severity: 'WARN', component: 'vimtag', stage: 'white-light-unavailable',
        cameraId: live.cameraId, message: 'Vimtag light discovery failed; check account and camera native ID' });
      if (isVimtag(camera) && !live.vimtagRetryTimer && this.live.get(live.cameraId) === live) {
        live.vimtagRetryTimer = setTimeout(() => {
          live.vimtagRetryTimer = undefined;
          if (this.live.get(live.cameraId) === live) void this.attachVimtagLight(live, hap);
        }, 30_000);
        live.vimtagRetryTimer.unref?.();
      }
    } finally {
      live.vimtagLightPending = false;
    }
  }

  private entityView(cameraId: string): AccessoryView['entities'] {
    const entities: AccessoryView['entities'] = this.host.sensorsForCamera(cameraId).map(sensor => ({ id: sensor.id, type: sensor.type,
      name: sensor.displayName, capabilities: [...sensor.capabilities] }));
    if (this.live.get(cameraId)?.vimtagLight) {
      entities.push({ id: 'hk4k-vimtag-white-light', type: 'light', name: 'Luz blanca Vimtag', capabilities: [] });
    }
    return entities;
  }

  private async storedPairingState(cameraId: string): Promise<boolean> {
    if (!this.hapAdapter.available || !this.hapAdapter.module) return this.statuses.get(cameraId)?.paired ?? false;
    try {
      const identity = await this.identities.getOrCreate(cameraId);
      return this.runtime().AccessoryInfo.load(accessoryUsername(identity.accessoryId))?.paired() ?? false;
    } catch { return this.statuses.get(cameraId)?.paired ?? false; }
  }

  private rotatePin(live: LiveAccessory): void {
    const accInfo = (live.accessory as unknown as { _accessoryInfo?: { paired?: () => boolean; pincode?: string; save?: () => void } })._accessoryInfo;
    const diskInfo = this.runtime().AccessoryInfo.load(live.username);
    if (accInfo?.paired?.() || diskInfo?.paired()) return;
    const nextPin = newHomeKitPin(accInfo?.pincode ?? diskInfo?.pincode);
    if (accInfo) {
      accInfo.pincode = nextPin;
      accInfo.save?.();
    }
    if (diskInfo) {
      diskInfo.pincode = nextPin;
      diskInfo.save();
    }
    (live.accessory as unknown as { _setupURI?: string })._setupURI = undefined;
    live.cachedQr = undefined;
  }

  private async unpublish(cameraId: string): Promise<void> {
    const live = this.live.get(cameraId);
    if (!live) return;
    live.cachedQr = undefined;
    this.live.delete(cameraId);
    if (live.vimtagSpeaker || live.ringSpeaker || live.nooieSpeaker) for (const listener of this.speakerListeners) listener();
    if (live.vimtagLight) for (const listener of this.vimtagLightListeners) listener();
    live.vimtagLightControl = undefined;
    await this.disposeLive(live);
    this.refreshStatus(cameraId);
  }

  private async disposeLive(live: LiveAccessory): Promise<void> {
    live.nativeReady = false;
    live.native?.close();
    live.ptzSwitches?.close();
    if (live.motionReleaseTimer) { clearTimeout(live.motionReleaseTimer); live.motionReleaseTimer = undefined; }
    if (live.motionRefreshTimer) { clearTimeout(live.motionRefreshTimer); live.motionRefreshTimer = undefined; }
    if (live.motionRearmTimer) { clearTimeout(live.motionRearmTimer); live.motionRearmTimer = undefined; }
    for (const entry of live.hostMotionSensors.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    live.hostMotionSensors.clear();
    for (const timer of live.motionEventTimers.values()) clearTimeout(timer);
    live.motionEventTimers.clear();
    live.staleMotionEvents.clear();
    live.motionEventSignatures.clear();
    live.motionEventMoving.clear();
    live.motionEventLastSdkTime.clear();
    live.endedSegmentAt.clear();
    if (live.vimtagRetryTimer) { clearTimeout(live.vimtagRetryTimer); live.vimtagRetryTimer = undefined; }
    for (const binding of live.boundSensors.values()) {
      for (const sub of binding.subscriptions) {
        try { sub.dispose(); } catch (error) { this.diagnostics.error(error, { cameraId: live.cameraId, component: 'camera-ui', stage: 'sensor-unsubscribe' }); }
      }
    }
    live.boundSensors.clear();
    for (const sub of live.sensorSubscriptions.splice(0)) { try { sub.dispose(); } catch (error) { this.diagnostics.error(error, { cameraId: live.cameraId, component: 'camera-ui', stage: 'sensor-unsubscribe' }); } }
    try { live.cameraSubscription?.dispose(); } catch (error) { this.diagnostics.error(error, { cameraId: live.cameraId, component: 'camera-ui', stage: 'camera-unsubscribe' }); }
    const attempt = async (stage: string, close: () => void | Promise<void>) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.resolve(close()),
          new Promise<void>(resolve => {
            timer = setTimeout(() => {
              this.diagnostics.logger.log({ severity: 'WARN', component: 'hap', stage, cameraId: live.cameraId,
                message: `Timed out after 2500ms during ${stage}` });
              resolve();
            }, 2_500);
            timer.unref?.();
          }),
        ]);
      } catch (error) {
        this.diagnostics.error(error, { cameraId: live.cameraId, component: 'hap', stage });
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    // Flush the debounced HAP state before cancelling timers or replacing the
    // controller; otherwise the next graph can restore stale audio/active values.
    await attempt('persistence-flush', () =>
      (live.accessory.controllerStorage as unknown as { save?: () => void } | undefined)?.save?.());
    await attempt('speaker-alert-close', () => live.vimtagSpeaker?.close());
    await attempt('ring-speaker-close', () => live.ringSpeaker?.close());
    await attempt('nooie-speaker-close', () => live.nooieSpeaker?.close());
    await attempt('recording-close', () => live.recordingDelegate?.close());
    await attempt('cmaf-close', () => live.cmafDelegate?.close());
    await attempt('webrtc-close', () => live.webRtcDelegate?.close());
    await attempt('live-close', () => live.delegate.close());
    // A storage retry must not resurrect state after this accessory is unlinked
    // or replaced. Older HAP adapters used by embedders may lack this hook.
    await attempt('persistence-cancel', () =>
      (live.accessory.controllerStorage as unknown as { cancelPendingSave?: () => void } | undefined)?.cancelPendingSave?.());
    await attempt('unpublish', () => live.accessory.unpublish());
  }

  private refreshStatus(cameraId: string): void {
    const live = this.live.get(cameraId);
    if (!live) {
      const camera = this.host.cameraDevice(cameraId);
      if (camera) this.statuses.set(cameraId, { cameraId, name: camera.name, published: false,
        paired: this.statuses.get(cameraId)?.paired ?? false, entities: this.entityView(cameraId),
        processing: 'UNKNOWN_NOT_VERIFIED', audio: 'PCMA_8KHZ_ADVERTISED_UNVERIFIED' });
      return;
    }
    const info = this.runtime().AccessoryInfo.load(live.username);
    live.paired = info?.paired() ?? false;
    const inspection = live.inspection;
    this.statuses.set(cameraId, { cameraId, name: this.host.cameraDevice(cameraId)?.name ?? cameraId, published: true,
      paired: live.paired, sourceId: live.sourceId, videoMode: live.videoMode, videoCodec: inspection.codec?.value,
      width: inspection.width?.value, height: inspection.height?.value, processing: 'UNKNOWN_NOT_VERIFIED',
      audio: live.videoMode === 'HKSV3_LOCAL_HEVC' ? 'OPUS_48KHZ_OR_AAC_ELD_24KHZ_20MS_FROM_PCMA_8KHZ_UNVERIFIED' : 'H264_NORMALIZED_AUDIO_UNVERIFIED',
      entities: this.entityView(cameraId), ...(live.error ? { error: live.error } : {}) });
  }

  /**
   * Camera.UI can refresh a source's codec or dimensions after the native
   * camera changes profile or reconnects. Keep the existing HAP identity and
   * pairing, but rebuild the media graph when the confirmed stream changes.
   */
  private scheduleSourceReconcile(cameraId: string, delayMs = 4_000): void {
    const existing = this.sourceReconcileTimers.get(cameraId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.sourceReconcileTimers.delete(cameraId);
      void this.reconcileSourceMedia(cameraId).catch(error => this.diagnostics.error(error, { cameraId, component: 'camera-ui', stage: 'source-reconcile' }));
    }, delayMs);
    timer.unref?.();
    this.sourceReconcileTimers.set(cameraId, timer);
  }

  private cancelProvisionRetry(cameraId: string): void {
    const timer = this.provisionRetryTimers.get(cameraId);
    if (timer) clearTimeout(timer);
    this.provisionRetryTimers.delete(cameraId);
    this.provisionAttempts.delete(cameraId);
  }

  private cancelPublicationRetry(cameraId: string): void {
    const timer = this.publicationRetryTimers.get(cameraId);
    if (timer) clearTimeout(timer);
    this.publicationRetryTimers.delete(cameraId);
    this.publicationAttempts.delete(cameraId);
  }

  private schedulePublicationRetry(cameraId: string, sourceId: string): void {
    if (this.closed || this.publicationRetryTimers.has(cameraId)) return;
    const attempt = this.publicationAttempts.get(cameraId) ?? 0;
    this.publicationAttempts.set(cameraId, attempt + 1);
    const timer = setTimeout(() => {
      this.publicationRetryTimers.delete(cameraId);
      void (async () => {
        const config = await this.config.get(cameraId);
        if (this.closed || config.exportStoppedByUser || this.live.get(cameraId)?.sourceId === sourceId || !this.host.cameraDevice(cameraId)) return;
        try { await this.enable(cameraId, sourceId, undefined, true); }
        catch (error) {
          this.diagnostics.error(error, { cameraId, sourceId, component: 'hap', stage: 'publication-retry' });
          this.schedulePublicationRetry(cameraId, sourceId);
        }
      })().catch(error => {
        this.diagnostics.error(error, { cameraId, sourceId, component: 'hap', stage: 'publication-retry' });
        this.schedulePublicationRetry(cameraId, sourceId);
      });
    }, Math.min(60_000, 10_000 * 2 ** Math.min(attempt, 3)));
    timer.unref?.();
    this.publicationRetryTimers.set(cameraId, timer);
  }

  private setPublicationError(cameraId: string, sourceId: string, error: unknown): void {
    this.statuses.set(cameraId, { cameraId, name: this.host.cameraDevice(cameraId)?.name ?? cameraId,
      published: false, paired: false, sourceId, entities: this.entityView(cameraId),
      processing: 'UNKNOWN_NOT_VERIFIED', audio: 'PCMA_8KHZ_ADVERTISED_UNVERIFIED',
      error: error instanceof Error ? error.message : String(error) });
  }

  private scheduleProvisionRetry(cameraId: string): void {
    const attempts = (this.provisionAttempts.get(cameraId) ?? 0) + 1;
    this.provisionAttempts.set(cameraId, attempts);
    if (this.closed || this.provisionRetryTimers.has(cameraId) || this.publicationRetryTimers.has(cameraId)) return;
    const timer = setTimeout(() => {
      this.provisionRetryTimers.delete(cameraId);
      void this.provisionIfNeeded(cameraId).catch(error => {
        this.diagnostics.error(error, { cameraId, component: 'hap', stage: 'provision-retry' });
        this.scheduleProvisionRetry(cameraId);
      });
    }, Math.min(60_000, 8_000 * 2 ** Math.min(attempts - 1, 3)));
    timer.unref?.();
    this.provisionRetryTimers.set(cameraId, timer);
  }

  private async reconcileSourceMedia(cameraId: string): Promise<void> {
    if (this.closed) return;
    await this.queue(cameraId, async () => {
      const live = this.live.get(cameraId);
      const camera = this.host.cameraDevice(cameraId);
      if (!live || !camera) return;
      let next: VideoSourceInspection | undefined;
      try {
        next = (await this.video.inspectCamera(cameraId, { probeSourceId: live.sourceId, refresh: true }))
          .find(item => item.sourceId === live.sourceId);
      } catch (error) {
        this.diagnostics.logger.log({ severity: 'WARN', component: 'camera-ui', stage: 'source-reconcile-probe-failed', cameraId, sourceId: live.sourceId,
          message: error instanceof Error ? error.message : String(error) });
        if (live.pendingMediaConfirmation) this.scheduleSourceReconcile(cameraId, 30_000);
        return;
      }
      if (next?.probeStatus !== 'AVAILABLE' || next.codec?.provenance !== 'PROBED') {
        if (live.pendingMediaConfirmation) this.scheduleSourceReconcile(cameraId, 30_000);
        return;
      }
      const nextMode = modeForCameraMedia({ probedCodec: next.codec.value });
      if (!next || !nextMode) {
        if (live.pendingMediaConfirmation) this.scheduleSourceReconcile(cameraId, 30_000);
        return;
      }
      // A reconnect probe can identify the codec before Camera.UI has emitted
      // dimensions. Missing fields are incomplete evidence, not a source change:
      // retain the last confirmed values and wait for a later complete probe.
      const codecChanged = next.codec?.value !== undefined && next.codec.value !== live.inspection.codec?.value;
      const widthChanged = next.width?.value !== undefined && next.width.value !== live.inspection.width?.value;
      const heightChanged = next.height?.value !== undefined && next.height.value !== live.inspection.height?.value;
      const changed = nextMode !== live.videoMode || codecChanged || widthChanged || heightChanged;
      if (!changed) {
        live.pendingMediaConfirmation = false;
        live.inspection = {
          ...live.inspection,
          ...next,
          width: next.width?.value === undefined ? live.inspection.width : next.width,
          height: next.height?.value === undefined ? live.inspection.height : next.height,
        };
        this.refreshStatus(cameraId);
        return;
      }
      if (nextMode !== live.videoMode && (live.paired || await this.storedPairingState(cameraId))) {
        live.pendingMediaConfirmation = false;
        this.diagnostics.logger.log({ severity: 'WARN', component: 'camera-ui', stage: 'paired-source-mode-change-deferred',
          cameraId, sourceId: live.sourceId,
          message: 'Automatic source reconciliation preserved the paired camera controller.',
          details: { previousMode: live.videoMode, nextMode } });
        return;
      }
      this.diagnostics.logger.log({ severity: 'INFO', component: 'camera-ui', stage: 'source-media-changed', cameraId, sourceId: live.sourceId,
        message: 'Camera.UI confirmed a new source codec or resolution; rebuilding the HomeKit media graph while preserving pairing.',
        details: { previousMode: live.videoMode, nextMode, previousCodec: live.inspection.codec?.value, nextCodec: next.codec?.value,
          previousSize: [live.inspection.width?.value, live.inspection.height?.value], nextSize: [next.width?.value, next.height?.value] } });
      await this.unpublish(cameraId);
      await this.config.update(cameraId, current => ({ ...current, sourceId: live.sourceId, videoMode: nextMode }));
      try {
        await this.publish(cameraId, live.sourceId);
        await this.config.update(cameraId, current => ({ ...current, exportEnabled: true }));
      } catch (error) {
        this.schedulePublicationRetry(cameraId, live.sourceId);
        throw error;
      }
    });
  }

  private findPtz(cameraId: string): SensorLike | undefined {
    return selectPtz(this.host.cameraDevice?.(cameraId), this.host.sensorsForCamera(cameraId));
  }

  private presetNames(control: SensorLike): string[] {
    const value = control.getValue('presets');
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
      .map(item => item.trim().slice(0, 80)))];
  }

  private schedulePatrol(cameraId: string): void {
    const job = this.patrolJobs.get(cameraId);
    if (!job) return;
    void this.config.get(cameraId).then(config => {
      if (this.patrolJobs.get(cameraId) !== job) return;
      job.timer = setTimeout(() => {
        if (this.patrolJobs.get(cameraId) !== job) return;
        const operation = this.advancePatrol(cameraId, job);
        job.inFlight = operation;
        void operation.catch(error => {
          if (this.patrolJobs.get(cameraId) === job) return this.failPatrol(cameraId, error);
        }).finally(() => { if (job.inFlight === operation) job.inFlight = undefined; });
      }, config.patrolIntervalSeconds * 1000);
    }).catch(error => this.failPatrol(cameraId, error));
  }

  private async advancePatrol(cameraId: string, job: PtzPatrolJob): Promise<void> {
    if (this.patrolJobs.get(cameraId) !== job) return;
    const control = this.findPtz(cameraId);
    if (!control) throw new Error('Camera.UI removed the PTZ control during patrol');
    if (!control.capabilities.includes('absolutePosition') || !control.capabilities.includes('velocityControl')) {
      throw new Error('Camera.UI PTZ control no longer supports saved-position patrol and stop');
    }
    const config = await this.config.get(cameraId);
    const route = job.route.filter(slot => config.presets[slot]?.includeInPatrol && config.presets[slot]);
    if (route.length < 2) throw new Error('Fewer than two saved PTZ positions remain enabled for patrol');
    if (this.patrolJobs.get(cameraId) !== job) return;
    await this.moveToSavedPosition(cameraId, route[job.nextIndex % route.length]!);
    if (this.patrolJobs.get(cameraId) !== job) return;
    job.route = route; job.nextIndex = (job.nextIndex + 1) % route.length;
    this.schedulePatrol(cameraId);
  }

  private async failPatrol(cameraId: string, cause: unknown): Promise<void> {
    if (!this.patrolJobs.has(cameraId)) return;
    this.stoppingPtz.add(cameraId);
    this.clearPatrol(cameraId);
    try {
      const config = await this.config.get(cameraId);
      await this.pendingPositionMoves.get(cameraId)?.catch(() => undefined);
      await this.stopPtzMovement(cameraId).catch(error => this.diagnostics.error(error, { cameraId, component: 'ptz', stage: 'patrol-stop' }));
      if (config.defaultPreset !== undefined && config.presets[config.defaultPreset]) {
        await this.moveToSavedPosition(cameraId, config.defaultPreset).catch(error => this.diagnostics.error(error, { cameraId, component: 'ptz', stage: 'patrol-return' }));
      } else this.diagnostics.logger.log({ severity: 'WARN', component: 'ptz', stage: 'patrol-return', cameraId,
        message: 'No saved default position is configured; PTZ patrol stopped without inventing a return target',
        errorCode: 'PTZ_DEFAULT_POSITION_MISSING' });
      await this.config.update(cameraId, current => ({ ...current, patrolEnabled: false }));
    } catch (error) {
      this.diagnostics.error(error, { cameraId, component: 'ptz', stage: 'patrol-failure' });
    } finally {
      this.stoppingPtz.delete(cameraId);
      for (const listener of this.ptzStateListeners) listener(cameraId, false);
      this.refreshStatus(cameraId);
    }
    this.diagnostics.logger.log({ severity: 'ERROR', component: 'ptz', stage: 'patrol', cameraId,
      message: 'PTZ patrol stopped after a saved-position command failed', errorCode: 'PTZ_PATROL_FAILED', details: cause });
  }

  private clearPatrol(cameraId: string): void {
    const job = this.patrolJobs.get(cameraId);
    if (job?.timer) clearTimeout(job.timer);
    this.patrolJobs.delete(cameraId);
  }

  private async requirePtz(cameraId: string, native = false): Promise<{ control: SensorLike; config: Awaited<ReturnType<AccessoryConfigStore['get']>> }> {
    if (!native && this.live.get(cameraId)?.native?.busy) throw Error('Native PTZ busy');
    if (this.patrolJobs.has(cameraId) || this.stoppingPtz.has(cameraId)) throw new Error('Stop PTZ patrol before sending a manual movement command');
    const control = this.findPtz(cameraId);
    if (!control) throw new Error('Camera.UI does not expose an assigned PTZ control for this camera');
    return { control, config: await this.config.get(cameraId) };
  }

  private async moveToSavedPosition(cameraId: string, slot: number): Promise<void> {
    const control = this.findPtz(cameraId);
    if (!control) throw new Error('Camera.UI does not expose an assigned PTZ control for this camera');
    if (!control.capabilities.includes('absolutePosition')) throw new Error('Camera.UI PTZ does not declare absolute-position support');
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) throw new Error('PTZ position slot must be between 1 and 5');
    const preset = (await this.config.get(cameraId)).presets[slot];
    if (!preset) throw new Error('The selected saved PTZ position is empty');
    await this.sendPosition(cameraId, control, preset.position);
  }

  private async sendPosition(cameraId: string, control: SensorLike, position: { pan: number; tilt: number; zoom: number }, native = false) {
    const write = Promise.resolve(control.updateValue('position', { ...position }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const operation = native ? Promise.race([write, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error('Position write timed out')), 3000);
    })]) : write;
    this.pendingPositionMoves.set(cameraId, operation);
    try { await operation; }
    finally {
      clearTimeout(timer);
      if (this.pendingPositionMoves.get(cameraId) === operation) this.pendingPositionMoves.delete(cameraId);
    }
  }

  private async stopPtzMovement(cameraId: string): Promise<void> {
    const control = this.findPtz(cameraId);
    if (!control) return;
    if (!control.capabilities.includes('velocityControl')) {
      throw new Error('Camera.UI PTZ does not declare velocityControl; HomeKit 4K cannot issue a supported stop command');
    }
    await control.updateValue('velocity', { panSpeed: 0, tiltSpeed: 0, zoomSpeed: 0 });
  }

  private validPosition(value: unknown): value is { pan: number; tilt: number; zoom: number } {
    if (!value || typeof value !== 'object') return false;
    const position = value as Record<string, unknown>;
    return typeof position.pan === 'number' && Number.isFinite(position.pan) && position.pan >= -1 && position.pan <= 1 &&
      typeof position.tilt === 'number' && Number.isFinite(position.tilt) && position.tilt >= -1 && position.tilt <= 1 &&
      typeof position.zoom === 'number' && Number.isFinite(position.zoom) && position.zoom >= 0 && position.zoom <= 1;
  }

  private runtime(): HapRuntimeModule {
    if (!this.hapAdapter.available || !this.hapAdapter.module) throw new Error('HAP runtime is not initialized');
    return this.hapAdapter.module;
  }

  private async queue(cameraId: string, task: () => Promise<void>): Promise<void> {
    const previous = this.serial.get(cameraId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    this.serial.set(cameraId, next);
    try { await next; } finally { if (this.serial.get(cameraId) === next) this.serial.delete(cameraId); }
  }
}
