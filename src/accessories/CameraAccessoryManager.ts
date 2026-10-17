import { createHash, randomInt } from 'node:crypto';
import QRCode from 'qrcode';
import type { Disposable, SensorLike } from '@camera.ui/sdk';
import type { Accessory, CameraController } from '@homebridge/hap-nodejs';
import type { CameraUiAdapter } from '../camera-ui/CameraUiAdapter.ts';
import type { IdentityStore } from '../identity/IdentityStore.ts';
import type { NativeVideoEngine } from '../media/NativeVideoEngine.ts';
import type { Diagnostics } from '../diagnostics/Diagnostics.ts';
import type { InspectableHapAdapter, HapRuntimeModule } from '../hap/HapAdapter.ts';
import { AccessoryConfigStore } from './AccessoryConfigStore.ts';
import { HapCameraStreamDelegate, makeCameraController, type SelectedCameraStream } from './HapCameraAccessory.ts';

interface LiveAccessory {
  cameraId: string;
  username: string;
  accessory: Accessory;
  controller: CameraController;
  delegate: HapCameraStreamDelegate;
  sourceId: string;
  cameraSubscription?: Disposable;
  sensorSubscriptions: Disposable[];
  activeMotionEvents: Set<string>;
  paired: boolean;
  error?: string;
}

interface PtzPatrolJob { timer?: ReturnType<typeof setTimeout>; inFlight?: Promise<void>; route: number[]; nextIndex: number }

export interface AccessoryView {
  cameraId: string;
  name: string;
  published: boolean;
  paired: boolean;
  sourceId?: string;
  videoCodec?: string;
  width?: number;
  height?: number;
  processing: 'UNKNOWN_NOT_VERIFIED';
  audio: 'PCMA_8KHZ_ADVERTISED_UNVERIFIED';
  entities: Array<{ id: string; type: string; name: string; capabilities: string[] }>;
  ptz?: { available: boolean; enabled: boolean; patrolEnabled: boolean; capabilities: string[];
    nativePresets?: string[]; positions: Array<({ name: string; position: { pan: number; tilt: number; zoom: number }; includeInPatrol: boolean } | null)>;
    defaultPositionSlot?: number; patrolIntervalSeconds: number; position?: { pan: number; tilt: number; zoom: number } };
  error?: string;
}

export interface PairingView { setupUri: string; manualCode: string; paired: false }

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
  const side = Math.max(7.5, Math.floor(width * 0.22));
  const x = (width - side) / 2; const y = (height - side) / 2;
  const iconX = width / 2; const iconY = height / 2;
  const brand = `<rect x="${x}" y="${y}" width="${side}" height="${side}" rx="1.3" fill="#FFFFFF" stroke="#F2B705" stroke-width="0.6"/><path d="M${iconX - 3.1} ${iconY - 0.2}L${iconX} ${iconY - 3.1}L${iconX + 3.1} ${iconY - 0.2}V${iconY + 3.1}H${iconX + 1.0}V${iconY + 0.8}H${iconX - 1.0}V${iconY + 3.1}H${iconX - 3.1}Z" fill="#F2B705"/>`;
  const qrSvg = qr.replace('</svg>', `${brand}</svg>`);
  const qrContents = qrSvg.replace(/^.*?<svg[^>]*>/su, '').replace(/<\/svg>\s*$/u, '');
  const safeName = escapeXml(accessoryName.trim().slice(0, 48) || 'HOMEKIT 4K');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="490" height="575" viewBox="0 0 490 575" role="img" aria-label="Apple HomeKit setup for ${safeName}"><rect x="10" y="10" width="470" height="555" rx="42" fill="#F3F5F9" stroke="#D7DCE5" stroke-width="2"/><rect x="22" y="22" width="446" height="531" rx="34" fill="#FFFFFF"/><path d="M48 80L77 54L106 80V106H86V87H68V106H48Z" fill="#F2B705"/><path d="M45 80L77 50L109 80" fill="none" stroke="#D99700" stroke-width="5" stroke-linejoin="round"/><text x="435" y="73" text-anchor="end" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="30" font-weight="700" letter-spacing="8" fill="#172033">${escapeXml(manualCode)}</text><text x="126" y="102" text-anchor="start" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="15" font-weight="600" fill="#253047">${safeName}</text><rect x="48" y="125" width="394" height="394" rx="30" fill="#FFFFFF" stroke="#E4E8EE" stroke-width="2"/><svg x="68" y="145" width="354" height="354" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">${qrContents}</svg><rect x="48" y="526" width="240" height="32" rx="16" fill="#E7EBF2"/><text x="168" y="548" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="14" font-weight="700" letter-spacing="1.4" fill="#687890">APPLE HOMEKIT HAP</text><rect x="300" y="526" width="142" height="32" rx="16" fill="#141B2A"/><text x="371" y="548" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Arial,sans-serif" font-size="15" font-weight="700" fill="#FFFFFF">QR HOMEKIT</text></svg>`;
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

function newHomeKitPin(): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    const pin = randomInt(0, 100_000_000);
    try { return formatHomeKitPin(pin); } catch { /* draw another value */ }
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

/** Publishes one independent classic HAP camera accessory for an explicitly selected Camera.UI camera. */
export class CameraAccessoryManager {
  readonly config: AccessoryConfigStore;
  private readonly live = new Map<string, LiveAccessory>();
  private readonly statuses = new Map<string, AccessoryView>();
  private readonly serial = new Map<string, Promise<void>>();
  private readonly patrolJobs = new Map<string, PtzPatrolJob>();
  private readonly pendingPositionMoves = new Map<string, Promise<void>>();
  private readonly stoppingPtz = new Set<string>();
  private readonly ptzStateListeners = new Set<(cameraId: string, enabled: boolean) => void>();
  constructor(private readonly host: CameraUiAdapter, private readonly hapAdapter: InspectableHapAdapter,
    private readonly identities: IdentityStore, private readonly video: NativeVideoEngine,
    private readonly diagnostics: Diagnostics, storagePath: string) {
    this.config = new AccessoryConfigStore(storagePath);
  }

  async start(): Promise<void> {
    for (const camera of this.host.snapshot()) {
      await this.cameraAvailable(camera.id);
      const config = await this.config.get(camera.id);
      if (config.patrolEnabled) {
        try { await this.setPtzPatrolEnabled(camera.id, true); }
        catch (error) {
          await this.config.update(camera.id, current => ({ ...current, patrolEnabled: false }));
          this.diagnostics.error(error);
        }
      }
    }
  }

  async cameraAvailable(cameraId: string): Promise<void> {
    await this.queue(cameraId, async () => {
      const config = await this.config.get(cameraId);
      if (config.exportEnabled && !this.live.has(cameraId)) await this.publish(cameraId, config.sourceId);
      else this.refreshStatus(cameraId);
    });
  }

  async cameraUnavailable(cameraId: string): Promise<void> {
    await this.queue(cameraId, async () => {
      this.stoppingPtz.add(cameraId);
      const activeJob = this.patrolJobs.get(cameraId);
      const config = await this.config.get(cameraId);
      this.clearPatrol(cameraId);
      try {
        await activeJob?.inFlight?.catch(() => undefined);
        await this.pendingPositionMoves.get(cameraId)?.catch(() => undefined);
        try { await this.stopPtzMovement(cameraId); } catch (error) { this.diagnostics.error(error); }
      } finally {
        await this.config.update(cameraId, current => ({ ...current, ptzEnabled: false, patrolEnabled: false }));
        this.stoppingPtz.delete(cameraId);
        if (config.patrolEnabled || activeJob) for (const listener of this.ptzStateListeners) listener(cameraId, false);
      }
      await this.unpublish(cameraId);
      const paired = await this.storedPairingState(cameraId);
      this.statuses.set(cameraId, { cameraId, name: cameraId, published: false, paired, entities: [],
        processing: 'UNKNOWN_NOT_VERIFIED', audio: 'PCMA_8KHZ_ADVERTISED_UNVERIFIED', error: 'Camera.UI unassigned this camera.' });
    });
  }

  async sensorsChanged(): Promise<void> {
    for (const cameraId of [...this.live.keys()]) await this.reconcile(cameraId);
  }

  onPtzPatrolStateChanged(listener: (cameraId: string, enabled: boolean) => void): () => void {
    this.ptzStateListeners.add(listener);
    return () => { this.ptzStateListeners.delete(listener); };
  }

  async enable(cameraId: string, sourceId: string): Promise<void> {
    if (!cameraId.trim() || !sourceId.trim()) throw new Error('Camera ID and source ID are required');
    await this.queue(cameraId, async () => {
      await this.unpublish(cameraId);
      const config = await this.config.update(cameraId, current => ({ ...current, sourceId, exportEnabled: false }));
      try {
        await this.publish(cameraId, config.sourceId);
        await this.config.update(cameraId, current => ({ ...current, exportEnabled: true }));
      } catch (error) {
        await this.config.update(cameraId, current => ({ ...current, exportEnabled: false }));
        this.diagnostics.error(error);
        throw error;
      }
    });
  }

  async disable(cameraId: string): Promise<void> {
    await this.queue(cameraId, async () => {
      await this.unpublish(cameraId);
      await this.config.update(cameraId, current => ({ ...current, exportEnabled: false }));
      this.refreshStatus(cameraId);
    });
  }

  /** Clears this accessory's local HAP pairing records. The Home app may also require removal on the iPhone. */
  async unlink(cameraId: string): Promise<void> {
    await this.queue(cameraId, async () => {
      const live = this.live.get(cameraId);
      const identity = await this.identities.getOrCreate(cameraId);
      const username = live?.username ?? accessoryUsername(identity.accessoryId);
      await this.unpublish(cameraId);
      const hap = this.runtime();
      hap.AccessoryInfo.remove(username);
      hap.Accessory.cleanupAccessoryData(username);
      await this.config.update(cameraId, current => ({ ...current, exportEnabled: false }));
      this.statuses.delete(cameraId);
    });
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
      if (config.patrolEnabled || this.patrolJobs.has(cameraId)) await this.setPtzPatrolEnabled(cameraId, false);
    }
    await this.config.update(cameraId, current => ({ ...current, ptzEnabled: enabled }));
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
    await control.updateValue('velocity', velocity);
    try { await new Promise(resolve => setTimeout(resolve, 250)); }
    finally { await control.updateValue('velocity', { panSpeed: 0, tiltSpeed: 0, zoomSpeed: 0 }); }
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
    const pairing = await this.pairing(cameraId);
    const name = this.host.cameraDevice(cameraId)?.name ?? 'HOMEKIT 4K';
    return pairing ? brandedHomeKitSetupQr(pairing.setupUri, pairing.manualCode, name) : '';
  }

  async snapshot(): Promise<AccessoryView[]> {
    const cameraIds = new Set([...this.host.snapshot().map(camera => camera.id), ...this.statuses.keys(), ...await this.config.exportEnabled()]);
    return Promise.all([...cameraIds].map(async cameraId => {
      const live = this.live.get(cameraId);
      if (live) {
        const info = this.runtime().AccessoryInfo.load(live.username);
        live.paired = info?.paired() ?? false;
        const inspected = live.delegate.selected.inspection;
        return { cameraId, name: this.host.cameraDevice(cameraId)?.name ?? cameraId, published: true,
          paired: live.paired, sourceId: live.sourceId, videoCodec: inspected.codec?.value,
          width: inspected.width?.value, height: inspected.height?.value,
          processing: 'UNKNOWN_NOT_VERIFIED', audio: 'PCMA_8KHZ_ADVERTISED_UNVERIFIED', entities: this.entityView(cameraId),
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

  async close(): Promise<void> {
    for (const cameraId of [...this.patrolJobs.keys()]) {
      try { await this.setPtzPatrolEnabled(cameraId, false); }
      catch (error) { this.diagnostics.error(error); this.clearPatrol(cameraId); }
    }
    const ids = [...this.live.keys()];
    await Promise.allSettled(ids.map(id => this.queue(id, () => this.unpublish(id))));
    this.live.clear();
  }

  private async publish(cameraId: string, sourceId?: string): Promise<void> {
    const camera = this.host.cameraDevice(cameraId);
    if (!camera) throw new Error('Camera.UI camera is not currently assigned to HomeKit 4K');
    if (!sourceId) throw new Error('Choose a Camera.UI video source before exporting this camera');
    const source = this.host.cameraSource(cameraId, sourceId);
    if (!source) throw new Error('The selected Camera.UI source is no longer available');
    const inspection = (await this.video.inspectCamera(cameraId, { probeSourceId: sourceId, refresh: true }))
      .find(item => item.sourceId === sourceId);
    if (!inspection || inspection.probeStatus !== 'AVAILABLE' || inspection.codec?.value !== 'H264' ||
      inspection.codec.provenance !== 'PROBED' || !inspection.width || !inspection.height ||
      inspection.width.provenance !== 'PROBED' || inspection.height.provenance !== 'PROBED') {
      throw new Error('The selected source must expose probed H.264 codec and resolution metadata; no HomeKit accessory was published');
    }
    const runtime = this.runtime();
    const identity = await this.identities.getOrCreate(cameraId);
    const username = accessoryUsername(identity.accessoryId);
    const hapUuid = runtime.uuid.generate(identity.accessoryId);
    const accessory = new runtime.Accessory(`${camera.name} - HomeKit 4K`, hapUuid);
    accessory.category = 17; // HAP Categories.IP_CAMERA
    const info = accessory.getService(runtime.Service.AccessoryInformation) ?? accessory.addService(runtime.Service.AccessoryInformation);
    info.setCharacteristic(runtime.Characteristic.Manufacturer, 'Chrisalvir');
    info.setCharacteristic(runtime.Characteristic.Model, 'HomeKit 4K Camera');
    info.setCharacteristic(runtime.Characteristic.SerialNumber, identity.accessoryId.slice(0, 24));
    info.setCharacteristic(runtime.Characteristic.Name, camera.name);
    const selected: SelectedCameraStream = { source, inspection };
    const delegate = new HapCameraStreamDelegate(this.host, cameraId, selected,
      (message, error, sessionId) => this.diagnostics.logger.log({ severity: error ? 'ERROR' : 'WARN', component: 'hap', stage: 'stream',
        cameraId, sourceId, sessionId, message, errorCode: error ? 'HAP_STREAM_FAILED' : undefined }));
    const cameraSensors = this.host.sensorsForCamera(cameraId);
    const motionSensors = cameraSensors.filter(sensor => sensor.type === 'motion');
    const controller = makeCameraController(runtime, delegate, motionSensors.length > 0);
    accessory.configureController(controller);
    const loadedInfo = runtime.AccessoryInfo.load(username);
    const pincode = loadedInfo?.pincode && PIN_FORMAT.test(loadedInfo.pincode) ? loadedInfo.pincode : newHomeKitPin();
    const live: LiveAccessory = { cameraId, username, accessory, controller, delegate, sourceId,
      sensorSubscriptions: [], activeMotionEvents: new Set(), paired: loadedInfo?.paired() ?? false };
    live.cameraSubscription = camera.onPropertyChange(['name', 'sources', 'info']).subscribe(() => {
      void this.reconcile(cameraId).catch(error => this.diagnostics.error(error));
    });
    accessory.on('paired', () => { live.paired = true; this.refreshStatus(cameraId); });
    accessory.on('unpaired', () => { live.paired = false; this.rotatePin(live); this.refreshStatus(cameraId); });
    for (const sensor of motionSensors) this.bindMotion(live, sensor, runtime);
    this.bindCameraEntities(live, cameraSensors, runtime);
    live.sensorSubscriptions.push(camera.onDetectionEvent.subscribe(({ type, event }) => {
      if (!controller.motionService || !event.triggers.some(trigger => trigger.type === 'motion')) return;
      if (event.state === 'active' && type !== 'end') live.activeMotionEvents.add(event.id);
      else live.activeMotionEvents.delete(event.id);
      controller.motionService.updateCharacteristic(runtime.Characteristic.MotionDetected,
        live.activeMotionEvents.size > 0 || motionSensors.some(sensor => serviceValue(sensor, 'detected') === true));
    }));
    this.live.set(cameraId, live);
    try {
      await accessory.publish({ username, pincode: pincode as `${number}${number}${number}-${number}${number}-${number}${number}${number}`, category: 17 });
      this.refreshStatus(cameraId);
      this.diagnostics.logger.log({ severity: 'INFO', component: 'hap', stage: 'accessory-published', cameraId, sourceId,
        message: 'Independent HomeKit IP camera accessory published', details: { sourceId, videoCodec: 'H264',
          width: inspection.width.value, height: inspection.height.value, audio: 'not-advertised', processing: 'UNKNOWN_NOT_VERIFIED' } });
    } catch (error) {
      await this.disposeLive(live);
      throw error;
    }
  }

  private bindMotion(live: LiveAccessory, sensor: SensorLike, hap: HapRuntimeModule): void {
    const apply = (value: boolean | undefined) => {
      if (value === undefined || !live.controller.motionService) return;
      live.controller.motionService.updateCharacteristic(hap.Characteristic.MotionDetected, value);
    };
    apply(serviceValue(sensor, 'detected'));
    live.sensorSubscriptions.push(sensor.onPropertyChanged.subscribe(change => {
      if (change.property === 'detected' && typeof change.value === 'boolean') apply(change.value);
    }));
  }

  private bindCameraEntities(live: LiveAccessory, sensors: SensorLike[], hap: HapRuntimeModule): void {
    for (const sensor of sensors) {
      const subtype = `hk4k-${createHash('sha256').update(sensor.id).digest('hex').slice(0, 12)}`;
      if (sensor.type === 'doorbell') {
        const service = live.accessory.addService(new hap.Service.Doorbell(sensor.displayName, subtype));
        const event = service.getCharacteristic(hap.Characteristic.ProgrammableSwitchEvent);
        let last = false;
        const update = (value: unknown) => {
          const ringing = value === true;
          if (ringing && !last) event.sendEventNotification(hap.Characteristic.ProgrammableSwitchEvent.SINGLE_PRESS);
          last = ringing;
        };
        update(sensor.getValue('ring'));
        live.sensorSubscriptions.push(sensor.onPropertyChanged.subscribe(change => {
          if (change.property === 'ring') update(change.value);
        }));
      } else if (sensor.type === 'light') {
        const service = live.accessory.addService(new hap.Service.Lightbulb(sensor.displayName, subtype));
        if (sensor.capabilities.includes('brightness')) service.addCharacteristic(hap.Characteristic.Brightness);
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
          await sensor.updateValue('on', value);
        });
        brightness?.onSet(async value => {
          if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Camera.UI light expects a numeric brightness value');
          await sensor.updateValue('brightness', Math.max(0, Math.min(100, value)));
        });
        live.sensorSubscriptions.push(sensor.onPropertyChanged.subscribe(change => {
          if (change.property === 'on' && typeof change.value === 'boolean') on.updateValue(change.value);
          if (change.property === 'brightness' && brightness && typeof change.value === 'number' && Number.isFinite(change.value)) {
            brightness.updateValue(Math.max(0, Math.min(100, change.value)));
          }
        }));
      } else if (sensor.type === 'siren') {
        const service = live.accessory.addService(new hap.Service.Switch(sensor.displayName, subtype));
        const on = service.getCharacteristic(hap.Characteristic.On);
        const apply = (value: unknown) => { if (typeof value === 'boolean') on.updateValue(value); };
        apply(sensor.getValue('active'));
        on.onSet(async value => {
          if (typeof value !== 'boolean') throw new Error('Camera.UI siren expects a boolean active value');
          await sensor.updateValue('active', value);
        });
        live.sensorSubscriptions.push(sensor.onPropertyChanged.subscribe(change => {
          if (change.property === 'active') apply(change.value);
        }));
      } else if (sensor.type === 'battery') {
        const service = live.accessory.addService(new hap.Service.Battery(sensor.displayName, subtype));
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
        live.sensorSubscriptions.push(sensor.onPropertyChanged.subscribe(change => apply(change.property, change.value)));
      }
    }
  }

  private entityView(cameraId: string): AccessoryView['entities'] {
    return this.host.sensorsForCamera(cameraId).map(sensor => ({ id: sensor.id, type: sensor.type,
      name: sensor.displayName, capabilities: [...sensor.capabilities] }));
  }

  private async storedPairingState(cameraId: string): Promise<boolean> {
    if (!this.hapAdapter.available || !this.hapAdapter.module) return this.statuses.get(cameraId)?.paired ?? false;
    try {
      const identity = await this.identities.getOrCreate(cameraId);
      return this.runtime().AccessoryInfo.load(accessoryUsername(identity.accessoryId))?.paired() ?? false;
    } catch { return this.statuses.get(cameraId)?.paired ?? false; }
  }

  private rotatePin(live: LiveAccessory): void {
    const info = this.runtime().AccessoryInfo.load(live.username);
    if (!info || info.paired()) return;
    info.pincode = newHomeKitPin();
    info.save();
    (live.accessory as unknown as { _setupURI?: string })._setupURI = undefined;
  }

  private async unpublish(cameraId: string): Promise<void> {
    const live = this.live.get(cameraId);
    if (!live) return;
    this.live.delete(cameraId);
    await this.disposeLive(live);
    this.refreshStatus(cameraId);
  }

  private async reconcile(cameraId: string): Promise<void> {
    await this.queue(cameraId, async () => {
      const config = await this.config.get(cameraId);
      const wasLive = this.live.has(cameraId);
      if (!wasLive || !config.exportEnabled) { this.refreshStatus(cameraId); return; }
      await this.unpublish(cameraId);
      try { await this.publish(cameraId, config.sourceId); }
      catch (error) {
        this.statuses.set(cameraId, { cameraId, name: this.host.cameraDevice(cameraId)?.name ?? cameraId,
          published: false, paired: await this.storedPairingState(cameraId), entities: this.entityView(cameraId),
          processing: 'UNKNOWN_NOT_VERIFIED', audio: 'PCMA_8KHZ_ADVERTISED_UNVERIFIED',
          error: error instanceof Error ? error.message : 'Unable to refresh accessory configuration' });
        this.diagnostics.error(error);
      }
    });
  }

  private async disposeLive(live: LiveAccessory): Promise<void> {
    for (const sub of live.sensorSubscriptions.splice(0)) { try { sub.dispose(); } catch (error) { this.diagnostics.error(error); } }
    try { live.cameraSubscription?.dispose(); } catch (error) { this.diagnostics.error(error); }
    await live.delegate.close();
    try { await live.accessory.unpublish(); }
    catch (error) { this.diagnostics.error(error); }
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
    const inspection = live.delegate.selected.inspection;
    this.statuses.set(cameraId, { cameraId, name: this.host.cameraDevice(cameraId)?.name ?? cameraId, published: true,
      paired: live.paired, sourceId: live.sourceId, videoCodec: inspection.codec?.value,
      width: inspection.width?.value, height: inspection.height?.value, processing: 'UNKNOWN_NOT_VERIFIED',
      audio: 'PCMA_8KHZ_ADVERTISED_UNVERIFIED', entities: this.entityView(cameraId), ...(live.error ? { error: live.error } : {}) });
  }

  private findPtz(cameraId: string): SensorLike | undefined {
    return this.host.sensorsForCamera(cameraId).find(sensor => sensor.type === 'ptz');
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
      await this.stopPtzMovement(cameraId).catch(error => this.diagnostics.error(error));
      if (config.defaultPreset !== undefined && config.presets[config.defaultPreset]) {
        await this.moveToSavedPosition(cameraId, config.defaultPreset).catch(error => this.diagnostics.error(error));
      } else this.diagnostics.logger.log({ severity: 'WARN', component: 'ptz', stage: 'patrol-return', cameraId,
        message: 'No saved default position is configured; PTZ patrol stopped without inventing a return target',
        errorCode: 'PTZ_DEFAULT_POSITION_MISSING' });
      await this.config.update(cameraId, current => ({ ...current, patrolEnabled: false }));
    } catch (error) {
      this.diagnostics.error(error);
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

  private async requirePtz(cameraId: string): Promise<{ control: SensorLike; config: Awaited<ReturnType<AccessoryConfigStore['get']>> }> {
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
    const operation = Promise.resolve(control.updateValue('position', { ...preset.position }));
    this.pendingPositionMoves.set(cameraId, operation);
    try { await operation; }
    finally { if (this.pendingPositionMoves.get(cameraId) === operation) this.pendingPositionMoves.delete(cameraId); }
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
