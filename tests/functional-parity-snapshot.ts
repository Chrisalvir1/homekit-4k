/* Behavior comparison harness: copy this exact file into both release trees.
 * Never reads the user's live Camera.UI or HomeKit configuration.
 */
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { encode as msgpackEncode, decode as msgpackDecode } from '@msgpack/msgpack';
import type { CameraDeviceSource, DeviceStorage } from '@camera.ui/sdk';
import type { CameraUiAdapter } from '../src/camera-ui/CameraUiAdapter.ts';
import { HapCameraStreamDelegate } from '../src/accessories/HapCameraAccessory.ts';
import { SFrameRtpPacketizer, SFrameRtpDepacketizer } from '../src/hksv3/SFrameRtp.ts';
import { WebRtcSecureVideoSession } from '../src/hksv3/WebRtcSecureVideoSession.ts';
import { SrtpContext } from '../src/hap/SrtpContext.ts';
import { IdentityStore } from '../src/identity/IdentityStore.ts';
import { AccessoryConfigStore } from '../src/accessories/AccessoryConfigStore.ts';
import { FeatureFlagStore } from '../src/config/FeatureFlagStore.ts';
import { MqttSettingsStore } from '../src/mqtt/MqttSettingsStore.ts';
import { importSavedVimtagAccount } from '../src/vimtag/VimtagStorage.ts';
import { temporary } from './helpers.ts';

const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const stable = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object' && !Buffer.isBuffer(value)) {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, val]) => [key, stable(val)]));
  }
  return value;
};
function mediaOffer(sdp: string) {
  const lines = sdp.split(/\r?\n/u);
  const result: Record<string, { line: string; attributes: string[] }> = {};
  let current = '';
  for (const line of lines) {
    if (line.startsWith('m=')) {
      current = line.split(' ')[0]!.slice(2);
      result[current] = { line: line.replace(/^(m=\S+)\s+\d+/u, '$1 PORT'), attributes: [] };
    } else if (current && /^(a=(?:rtpmap|fmtp|rtcp-fb|sendrecv|sendonly|recvonly|inactive|mid|extmap|rid|simulcast):?|b=(?:TIAS|AS):)/u.test(line)) {
      result[current]!.attributes.push(line);
    }
  }
  for (const obj of Object.values(result)) obj.attributes.sort();
  return result;
}
async function snapshot() {
  const temp = await temporary();
  try {
    const root = temp.root;
    const cameraId = 'camera-fixture-h264';
    const accessoryId = 'accessory-permanent-id-061';
    const identities = { schemaVersion: 1, identities: { [cameraId]: { accessoryId, createdAt: '2026-11-01T00:00:00Z' } } };
    const configuration = { schemaVersion: 1, cameras: { [cameraId]: {
      exportEnabled: true, exportStoppedByUser: false,
      recordingAudioDefaultInitialized: true, recordingAudioPolicyVersion: 2,
      sourceId: 'source-1', videoMode: 'CLASSIC_H264',
      ptzEnabled: true, patrolEnabled: false, patrolIntervalSeconds: 15,
      presets: [null, null, null, null, null],
      tracking: { person: true, animal: false, vehicle: true },
    } } };
    const flags = { schemaVersion: 1, global: { 'audio.classicTimestampFix': true }, cameras: {} };
    const mqtt = { host: 'broker.example.test', port: 1883, tls: false,
      username: 'test-user', password: 'synthetic-password', baseTopic: 'homekit4k',
      discoveryPrefix: 'homeassistant', discoveryIds: ['fixed_camera'] };
    const sources: Record<string, unknown> = {
      'identity/identities.json': identities,
      'accessories/config.json': configuration,
      'config/features.json': flags,
      'mqtt/settings.json': mqtt,
    };
    const fileHashes: Record<string, string> = {};
    for (const [rel, data] of Object.entries(sources)) {
      const path = join(root, rel);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify(data, null, 2)+'\n');
      fileHashes[rel] = hash(await readFile(path));
    }
    const identityStore = new IdentityStore(root);
    const identity = await identityStore.getOrCreate(cameraId);
    await identityStore.migrate();
    const cameraStore = new AccessoryConfigStore(root);
    const camera = await cameraStore.get(cameraId);
    const feature = await new FeatureFlagStore(root).enabled('audio.classicTimestampFix', cameraId);
    const settings = await new MqttSettingsStore(root).get();
    const afterHashes: Record<string, string> = {};
    for (const rel of Object.keys(sources)) afterHashes[rel] = hash(await readFile(join(root, rel)));

    const legacyRoot = join(root, '@chrisalvir1', 'camera-ui-homekit-4k');
    const legacyFile = join(root, '@local', 'camera-ui-vimtag', 'volume', 'store.cui');
    const payload = { plugin: { username: 'synthetic-vimtag', password: 'synthetic-secret' },
      metadata: { date: '2026-11-01', enabled: true, count: 123 } };
    const encoded = msgpackEncode(payload);
    const decoded = msgpackDecode(encoded);
    const frame = Buffer.alloc(4 + encoded.length + 4);
    Buffer.from('CUI1').copy(frame, 0);
    Buffer.from(encoded).copy(frame, 4);
    frame.writeUInt32LE(crc32(encoded), frame.length-4);
    await mkdir(dirname(legacyFile), { recursive: true });
    await writeFile(legacyFile, frame);
    let writes = 0;
    const storage = {
      values: {} as Record<string, unknown>,
      save: async () => { writes++; },
    } as unknown as Pick<DeviceStorage, 'values' | 'save'>;
    const imported = await importSavedVimtagAccount(legacyRoot, storage);

    const key = Buffer.alloc(16, 0x33);
    const salt = Buffer.alloc(14, 0x44);
    const plainRtp = Buffer.alloc(20, 0);
    plainRtp[0] = 0x80;
    plainRtp[1] = 111;
    plainRtp.writeUInt16BE(42, 2);
    plainRtp.writeUInt32BE(960, 4);
    plainRtp.writeUInt32BE(0x12345678, 8);
    plainRtp.write('fixture!', 12);
    const protectedRtp = new SrtpContext(key, salt).protect(plainRtp);
    const restored = new SrtpContext(key, salt).unprotect(protectedRtp);

    const selected = { source: { backchannelAudioCodec: 'PCMA', backchannelDisabled: false },
      inspection: { sourceId: 'source-1',
        codec: { value: 'H264', provenance: 'PROBED' },
        width: { value: 1920, provenance: 'PROBED' },
        height: { value: 1080, provenance: 'PROBED' },
        fps: { value: 30, provenance: 'PROBED' } } } as never;
    let requestedSnapshot: unknown;
    const host = { snapshotJpeg: async (id: string, width: number, height: number) => {
      requestedSnapshot = { id, width, height };
      return Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    } } as unknown as CameraUiAdapter;
    const h264Delegate = new HapCameraStreamDelegate(host, cameraId, selected);
    const h264Advertised = h264Delegate.options();
    const snapshotHash = await new Promise<string>((resolve, reject) => {
      h264Delegate.handleSnapshotRequest({ width: 1280, height: 720 },
        (error, bytes) => error ? reject(error) : bytes ? resolve(hash(bytes)) : reject(new Error('No snapshot')));
    });
    const noTalkSource = { backchannelAudioCodec: 'PCMA', backchannelDisabled: true };
    const noTalkDelegate = new HapCameraStreamDelegate(host, cameraId,
      { ...selected as object, source: noTalkSource } as never);
    const h264 = { advertised: h264Advertised, talkDisabled: noTalkDelegate.options().audio?.twoWayAudio,
      snapshotHash, requestedSnapshot };

    const ciphertext = Buffer.alloc(220, 0x5a);
    const packetizer = new SFrameRtpPacketizer({ ssrc: 0x11223344, payloadType: 99, maxPayload: 100 });
    const packets = packetizer.packetize(ciphertext, 90_000);
    const reassembler = new SFrameRtpDepacketizer();
    let reassembled: Buffer | undefined;
    for (const pkt of packets) reassembled = reassembler.push(pkt) ?? reassembled;
    const sequenceStart = packets[0]!.header.sequenceNumber;
    const rtpFragments = { frames: packets.length, reassembledHash: reassembled ? hash(reassembled) : null,
      originalHash: hash(ciphertext), packets: packets.map(pkt => ({
        payloadType: pkt.header.payloadType, ssrc: pkt.header.ssrc, marker: pkt.header.marker,
        timestamp: pkt.header.timestamp, payloadHash: hash(pkt.payload),
        relativeSequence: (pkt.header.sequenceNumber - sequenceStart + 65536) % 65536,
      })) };

    const source = { backchannelAudioCodec: 'PCMA', backchannelDisabled: false } as unknown as CameraDeviceSource;
    const session = new WebRtcSecureVideoSession(source);
    let offer;
    try { offer = await session.createOffer(); }
    finally { await session.close(); }

    return stable({
      identity: { accessoryId: identity.accessoryId, createdAt: identity.createdAt },
      camera, feature, mqtt: settings,
      fileHashes, afterHashes, unchanged: Object.keys(fileHashes).every(rel => fileHashes[rel] === afterHashes[rel]),
      msgpack: { bytesHash: hash(encoded), decoded, imported, values: storage.values, writes },
      srtp: { protectedHash: hash(protectedRtp), decryptedMatch: restored.equals(plainRtp) },
      h264, rtpFragments,
      webrtc: { offer: mediaOffer(offer.sdpOffer), hasFingerprint: offer.sdpOffer.includes('a=fingerprint:'),
        sframe: { kid: offer.sframe?.kid?.toString(), keyBytes: offer.sframe?.key?.length },
        candidateTypes: [...new Set(offer.candidates.map(c => / typ ([a-z]+)/u.exec(c.candidate)?.[1] ?? 'unknown'))].sort() },
    });
  } finally { await temp.close(); }
}
try {
  console.log(JSON.stringify(await snapshot(), null, 2));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
