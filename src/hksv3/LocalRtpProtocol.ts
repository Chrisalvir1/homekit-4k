import type { HapRuntimeModule } from '../hap/HapAdapter.ts';
import type { Perms } from '@homebridge/hap-nodejs';
import { createHash } from 'node:crypto';

const SERVICE_UUID = '00008031-0000-1000-8000-0026BB765291';
const CAPABILITIES_SERVICE_UUID = '00008010-0000-1000-8000-0026BB765291';
const GLOBAL_MODE_SERVICE_UUID = '00008032-0000-1000-8000-0026BB765291';
const CHARACTERISTIC_UUIDS = {
  rtpStreamingControl: '00008045-0000-1000-8000-0026BB765291',
  sensorUUID: '0000805B-0000-1000-8000-0026BB765291',
  setupEndpoints: '00000118-0000-1000-8000-0026BB765291',
  statusActive: '00000075-0000-1000-8000-0026BB765291',
  streamingEnabled: '00008041-0000-1000-8000-0026BB765291',
  supportedAudioStreamTiers: '00008044-0000-1000-8000-0026BB765291',
  supportedRtpConfiguration: '00000116-0000-1000-8000-0026BB765291',
  supportedVideoStreamTiers: '00008043-0000-1000-8000-0026BB765291',
  cameraCapabilitiesConfiguration: '00008011-0000-1000-8000-0026BB765291',
  version: '00000037-0000-1000-8000-0026BB765291',
  cameraOperatingModeIndicator: '0000021D-0000-1000-8000-0026BB765291',
  homeKitCameraActive: '0000021B-0000-1000-8000-0026BB765291',
} as const;

export type LocalRtpTier = {
  identifier: number;
  quality: number;
  averageBitrateKbps: number;
  maxBitrateKbps: number;
  width: number;
  height: number;
  fps: number;
};

export type LocalRtpSessionSetup = {
  sessionId: string;
  addressVersion: 'ipv4' | 'ipv6';
  targetAddress: string;
  videoPort: number;
  audioPort: number;
  videoSrtp: { suite: number; key: Buffer; salt: Buffer };
  audioSrtp: { suite: number; key: Buffer; salt: Buffer };
};

export type LocalRtpStart = {
  sessionId: string;
  command: 'END' | 'START';
  videoTier?: number;
  videoSsrc?: number;
  audioTier?: number;
  audioSsrc?: number;
};

type Entry = { type: number; value: Buffer };

function encodeItem(type: number, value: Buffer): Buffer {
  const output: Buffer[] = [];
  for (let offset = 0; offset < value.length || (offset === 0 && !value.length); offset += 255) {
    const part = value.subarray(offset, offset + 255);
    output.push(Buffer.from([type, part.length]), part);
  }
  return Buffer.concat(output);
}

function encodeNumber(type: number, value: number, size: 1 | 2 | 4): Buffer {
  if (!Number.isSafeInteger(value) || value < 0 || value >= 2 ** (size * 8)) throw new RangeError('TLV integer out of range');
  const encoded = Buffer.alloc(size);
  if (size === 1) encoded.writeUInt8(value);
  else if (size === 2) encoded.writeUInt16LE(value);
  else encoded.writeUInt32LE(value);
  return encodeItem(type, encoded);
}

function decode(buffer: Buffer): Entry[] {
  const entries: Entry[] = [];
  let offset = 0;
  while (offset < buffer.length) {
    if (offset + 2 > buffer.length) throw new Error('Malformed TLV header');
    const type = buffer[offset]!;
    const length = buffer[offset + 1]!;
    offset += 2;
    if (offset + length > buffer.length) throw new Error('Malformed TLV length');
    const value = buffer.subarray(offset, offset + length);
    offset += length;
    if (type === 0 && length === 0) continue;
    const previous = entries.at(-1);
    if (previous?.type === type && previous.value.length % 255 === 0 && previous.value.length > 0) {
      previous.value = Buffer.concat([previous.value, value]);
    } else entries.push({ type, value: Buffer.from(value) });
  }
  return entries;
}

function first(entries: Entry[], type: number, name: string): Buffer {
  const found = entries.find(entry => entry.type === type)?.value;
  if (!found) throw new Error(`Missing TLV ${name}`);
  return found;
}

function number(entries: Entry[], type: number, name: string): number {
  const value = first(entries, type, name);
  if (value.length < 1 || value.length > 4) throw new Error(`Invalid TLV ${name}`);
  let result = 0;
  for (let index = value.length - 1; index >= 0; index--) result = result * 256 + value[index]!;
  return result;
}

function sessionIdentifier(value: Buffer): string {
  if (value.length !== 16) throw new Error('Invalid HAP RTP session identifier');
  return value.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/u, '$1-$2-$3-$4-$5');
}

function uuidBytes(uuid: string): Buffer {
  const compact = uuid.replaceAll('-', '');
  if (!/^[0-9a-f]{32}$/iu.test(compact)) throw new Error('Sensor UUID must be a stable UUID');
  return Buffer.from(compact, 'hex');
}

function encodeCameraCapabilities(sensorUuid: string, sensorWidth: number, sensorHeight: number, tiers: readonly LocalRtpTier[]): string {
  const streams = tiers.map(tier => Buffer.concat([encodeItem(1, uuidBytes(deriveUuid(`${sensorUuid}:tier:${tier.identifier}`))),
    encodeNumber(2, tier.quality, 1), encodeNumber(3, tier.width, 2), encodeNumber(4, tier.height, 2), encodeNumber(5, tier.fps, 1),
    encodeNumber(6, tier.averageBitrateKbps, 4), encodeNumber(7, tier.maxBitrateKbps, 4)]));
  const streamList = Buffer.concat(streams.flatMap((entry, index) => index ? [Buffer.from([0, 0]), encodeItem(5, entry)] : [encodeItem(5, entry)]));
  const sensor = Buffer.concat([encodeItem(1, Buffer.concat([encodeNumber(1, sensorWidth, 2), encodeNumber(2, sensorHeight, 2)])),
    encodeItem(2, uuidBytes(sensorUuid)), encodeNumber(3, 1, 1), encodeNumber(4, 1, 1), streamList]);
  const sensors = encodeItem(1, sensor);
  return Buffer.concat([encodeNumber(1, 1, 1), encodeItem(2, sensors)]).toString('base64');
}

function deriveUuid(value: string): string {
  // HAP requires a stable UUID for each stream capability. UUIDv5-style SHA-1 is used by HAP-NodeJS.
  const hash = createHash('sha1').update(value).digest('hex');
  const versioned = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-${((Number.parseInt(hash[16]!, 16) & 3) | 8).toString(16)}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  return versioned;
}

export function decodeLocalRtpSetup(base64: string): LocalRtpSessionSetup {
  const root = decode(Buffer.from(base64, 'base64'));
  const address = decode(first(root, 3, 'controller address'));
  const video = decode(first(root, 4, 'video SRTP parameters'));
  const audio = decode(first(root, 5, 'audio SRTP parameters'));
  const version = number(address, 1, 'address version');
  if (version !== 0 && version !== 1) throw new Error('Unsupported HAP address version');
  const sessionId = sessionIdentifier(first(root, 1, 'session identifier'));
  const targetAddress = first(address, 2, 'controller address value').toString('utf8');
  const videoPort = number(address, 3, 'video RTP port');
  const audioPort = number(address, 4, 'audio RTP port');
  const readSrtp = (entries: Entry[], name: string) => ({ suite: number(entries, 1, `${name} crypto suite`),
    key: first(entries, 2, `${name} master key`), salt: first(entries, 3, `${name} master salt`) });
  const videoSrtp = readSrtp(video, 'video');
  const audioSrtp = readSrtp(audio, 'audio');
  if (!targetAddress || videoPort < 1 || videoPort > 65535 || audioPort < 1 || audioPort > 65535 ||
    videoSrtp.suite !== 0 || audioSrtp.suite !== 0 || videoSrtp.key.length !== 16 || audioSrtp.key.length !== 16 ||
    videoSrtp.salt.length !== 14 || audioSrtp.salt.length !== 14) throw new Error('Unsupported HAP RTP endpoint or SRTP parameters');
  return { sessionId, addressVersion: version === 1 ? 'ipv6' : 'ipv4', targetAddress, videoPort, audioPort, videoSrtp, audioSrtp };
}

export function encodeLocalRtpSetupResponse(input: {
  sessionId: string; addressVersion: 'ipv4' | 'ipv6'; address: string; videoPort: number; audioPort: number;
  videoKey: Buffer; videoSalt: Buffer; audioKey: Buffer; audioSalt: Buffer; videoSsrc: number; audioSsrc: number;
}): string {
  const address = Buffer.concat([encodeNumber(1, input.addressVersion === 'ipv6' ? 1 : 0, 1),
    encodeItem(2, Buffer.from(input.address)), encodeNumber(3, input.videoPort, 2), encodeNumber(4, input.audioPort, 2)]);
  const srtp = (key: Buffer, salt: Buffer) => Buffer.concat([encodeNumber(1, 0, 1), encodeItem(2, key), encodeItem(3, salt)]);
  const encoded = Buffer.concat([encodeItem(1, uuidBytes(input.sessionId)), encodeNumber(2, 0, 1),
    encodeItem(3, address), encodeItem(4, srtp(input.videoKey, input.videoSalt)), encodeItem(5, srtp(input.audioKey, input.audioSalt)),
    encodeNumber(6, input.videoSsrc, 4), encodeNumber(7, input.audioSsrc, 4)]);
  return encoded.toString('base64');
}

export function decodeLocalRtpControl(base64: string): LocalRtpStart {
  const entries = decode(Buffer.from(base64, 'base64'));
  const sessionId = sessionIdentifier(first(entries, 1, 'session identifier'));
  const commandValue = number(entries, 2, 'RTP command');
  if (commandValue !== 1 && commandValue !== 2) throw new Error('Unsupported HAP RTP command');
  const optional = (type: number): number | undefined => entries.some(entry => entry.type === type) ? number(entries, type, 'RTP stream field') : undefined;
  return { sessionId, command: commandValue === 1 ? 'END' : 'START', videoTier: optional(3), videoSsrc: optional(4),
    audioTier: optional(5), audioSsrc: optional(6) };
}

export function encodeLocalRtpControlResponse(sessionId: string, status: number): string {
  return Buffer.concat([encodeItem(1, uuidBytes(sessionId)), encodeNumber(2, status, 1)]).toString('base64');
}

export function encodeLocalVideoTiers(tiers: readonly LocalRtpTier[], payloadType = 99, codec = 2): string {
  const encodedTiers = tiers.map(tier => Buffer.concat([encodeNumber(1, tier.identifier, 4), encodeNumber(2, tier.quality, 1),
    encodeNumber(3, tier.averageBitrateKbps, 4), encodeNumber(4, tier.width, 2), encodeNumber(5, tier.height, 2), encodeNumber(6, tier.fps, 1)]));
  const list = Buffer.concat(encodedTiers.flatMap((entry, index) => index ? [Buffer.from([0, 0]), encodeItem(3, entry)] : [encodeItem(3, entry)]));
  return Buffer.concat([encodeNumber(1, codec, 1), encodeNumber(2, payloadType, 1), list]).toString('base64');
}

export function encodeLocalAudioTiers(input: { identifier: number; bitrate: number; sampleRate?: number; bitDepth: number; packetTimeMs: number; channels: number }, payloadType = 111): string {
  const sampleRate = input.sampleRate ?? 4;
  const tier = Buffer.concat([encodeNumber(1, input.identifier, 4), encodeNumber(2, input.bitrate, 4), encodeNumber(3, sampleRate, 1),
    encodeNumber(4, input.bitDepth, 1), encodeNumber(5, input.packetTimeMs, 1), encodeNumber(6, input.channels, 1)]);
  return Buffer.concat([encodeNumber(1, 3, 1), encodeNumber(2, payloadType, 1), encodeItem(3, tier)]).toString('base64');
}

/** Adds the iOS 27 local Multi-Tier RTP service without exposing WebRTC, SFrame, or recording services. */
export function addLocalSecureVideoRtpService(hap: HapRuntimeModule, accessory: InstanceType<HapRuntimeModule['Accessory']>, input: {
  sensorUuid: string; sensorWidth: number; sensorHeight: number; tiers: readonly LocalRtpTier[];
  onSetup(value: string, connection: unknown): Promise<string>; onControl(value: string): Promise<string>;
  setEnabled(enabled: boolean): Promise<void>;
}): void {
  const addService = (name: string, uuid: string, subtype: string) => new hap.Service(name, uuid, subtype);
  const service = new hap.Service('HomeKit 4K Secure Video', SERVICE_UUID, 'hk4k-secure-video');
  const create = (key: keyof typeof CHARACTERISTIC_UUIDS, format: string, perms: string[]) =>
    new hap.Characteristic(key, CHARACTERISTIC_UUIDS[key], { format, perms: perms as Perms[] });
  const sensorUuid = create('sensorUUID', 'data', ['pr']);
  sensorUuid.value = hap.uuid.write(input.sensorUuid).toString('base64');
  const setup = create('setupEndpoints', 'tlv8', ['pr', 'pw']);
  const control = create('rtpStreamingControl', 'tlv8', ['pr', 'pw', 'wr']);
  const statusActive = create('statusActive', 'bool', ['pr', 'ev']);
  const streamingEnabled = create('streamingEnabled', 'bool', ['pr', 'pw', 'ev', 'tw']);
  const supportedAudio = create('supportedAudioStreamTiers', 'tlv8', ['pr', 'ev']);
  const supportedRtp = create('supportedRtpConfiguration', 'tlv8', ['pr']);
  const supportedVideo = create('supportedVideoStreamTiers', 'tlv8', ['pr', 'ev']);
  for (const characteristic of [sensorUuid, setup, control, statusActive, streamingEnabled, supportedAudio, supportedRtp, supportedVideo]) {
    service.addCharacteristic(characteristic);
  }
  let setupResponse = '';
  let controlResponse = '';
  setup.onGet(() => setupResponse);
  setup.onSet(async (value, _context, connection) => {
    setupResponse = await input.onSetup(String(value), connection);
    // The setup response is returned to the controller on the subsequent read, per HAP's TLV exchange.
    setup.updateValue(setupResponse);
  });
  control.onGet(() => controlResponse);
  control.onSet(async value => {
    controlResponse = await input.onControl(String(value));
    control.updateValue(controlResponse);
  });
  streamingEnabled.value = true;
  supportedAudio.value = encodeLocalAudioTiers({ identifier: 1, bitrate: 24_000, sampleRate: 1, bitDepth: 2, packetTimeMs: 20, channels: 1 });
  supportedRtp.value = Buffer.from([2, 1, 0]).toString('base64');
  supportedVideo.value = encodeLocalVideoTiers(input.tiers, 99, 2);

  const capabilities = addService('Camera Capabilities', CAPABILITIES_SERVICE_UUID, 'hk4k-capabilities');
  const capabilityConfiguration = create('cameraCapabilitiesConfiguration', 'tlv8', ['pr']);
  capabilityConfiguration.onGet(() => encodeCameraCapabilities(input.sensorUuid, input.sensorWidth, input.sensorHeight, input.tiers));
  const capabilityVersion = create('version', 'string', ['pr']); capabilityVersion.value = '17.99';
  capabilities.addCharacteristic(capabilityConfiguration); capabilities.addCharacteristic(capabilityVersion);

  let cameraActive = true;
  let indicatorEnabled = true;
  let globalStreamingEnabled = true;
  let rtpStreamingEnabled = true;
  const operatingMode = addService('Camera Global Operating Mode', GLOBAL_MODE_SERVICE_UUID, 'hk4k-global-mode');
  const indicator = create('cameraOperatingModeIndicator', 'bool', ['pr', 'pw', 'ev', 'tw']);
  const homeKitCameraActive = create('homeKitCameraActive', 'uint8', ['pr', 'pw', 'ev']);
  const globalStreaming = create('streamingEnabled', 'bool', ['pr', 'pw', 'ev', 'tw']);
  const updateActive = async () => {
    const allowed = cameraActive && globalStreamingEnabled && rtpStreamingEnabled;
    statusActive.updateValue(allowed);
    await input.setEnabled(allowed);
  };
  indicator.value = true; indicator.onGet(() => indicatorEnabled);
  indicator.onSet(async value => { indicatorEnabled = value === true || value === 1; });
  homeKitCameraActive.value = 1; homeKitCameraActive.onGet(() => cameraActive ? 1 : 0);
  homeKitCameraActive.onSet(async value => { cameraActive = value === 1 || value === true; await updateActive(); });
  globalStreaming.value = true; globalStreaming.onGet(() => globalStreamingEnabled);
  globalStreaming.onSet(async value => { globalStreamingEnabled = value === true; await updateActive(); });
  operatingMode.addCharacteristic(indicator); operatingMode.addCharacteristic(homeKitCameraActive); operatingMode.addCharacteristic(globalStreaming);
  statusActive.value = true;
  statusActive.onGet(() => cameraActive && globalStreamingEnabled && rtpStreamingEnabled);
  streamingEnabled.onGet(() => rtpStreamingEnabled);
  streamingEnabled.onSet(async value => { rtpStreamingEnabled = value === true; await updateActive(); });

  // The capability services are required for local secure-video negotiation. Remote WebRTC/SFrame and event-recording
  // services are intentionally absent from this local-only phase.
  accessory.addService(capabilities);
  accessory.addService(operatingMode);
  accessory.addService(service);
}

export const localSecureVideoWire = { serviceUuid: SERVICE_UUID,
  capabilityServiceUuid: CAPABILITIES_SERVICE_UUID, globalModeServiceUuid: GLOBAL_MODE_SERVICE_UUID,
  characteristicUuids: CHARACTERISTIC_UUIDS } as const;
