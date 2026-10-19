import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { H264RtpContinuity } from '../src/h264/RtpContinuity.ts';
import { h264RouteEndpoint } from '../src/h264/NetworkEndpoint.ts';
import { liveArgs } from '../src/h264/LiveRtpSession.ts';

function packet(sequence: number, timestamp: number): Buffer {
  const packet = Buffer.alloc(16); packet[0] = 0x80; packet[1] = 0xe3;
  packet.writeUInt16BE(sequence, 2); packet.writeUInt32BE(timestamp, 4); packet.writeUInt32BE(1234, 8);
  return packet;
}
test('H264 replacement keeps sequence and RTP clock continuous across encoder restarts and wrap', () => {
  const clock = new H264RtpContinuity(90000);
  const first = clock.rewrite(packet(65535, 900000), 0, 1000);
  const next = clock.rewrite(packet(0, 906000), 0, 1067);
  const replacement = clock.rewrite(packet(44000, 0), 1, 1100);
  const continuation = clock.rewrite(packet(44001, 6000), 1, 1167);
  assert.equal(first.readUInt16BE(2), 65535); assert.equal(next.readUInt16BE(2), 0);
  assert.equal(replacement.readUInt16BE(2), 1); assert.equal(continuation.readUInt16BE(2), 2);
  assert.equal(replacement.readUInt32BE(4), 908970);
  assert.equal(continuation.readUInt32BE(4), 914970);
  assert.equal(replacement[1], 0xe3); assert.equal(replacement.readUInt32BE(8), 1234);
  assert.throws(() => clock.rewrite(Buffer.alloc(2), 1), /Invalid/);
});
test('H264 route binds the actual kernel-selected local address for mapped IPv4 without a connection-derived IP', async () => {
  const receiver = createSocket('udp4');
  await new Promise<void>(resolve => receiver.bind(0, '127.0.0.1', resolve));
  const address = receiver.address(); if (typeof address === 'string') throw new Error('Unexpected endpoint');
  const endpoint = await h264RouteEndpoint('::ffff:127.0.0.1', address.port);
  try {
    assert.equal(endpoint.address, '127.0.0.1'); assert.ok(endpoint.port > 0);
    const received = new Promise<Buffer>(resolve => receiver.once('message', resolve));
    endpoint.socket.send(Buffer.from('route'), address.port, '127.0.0.1');
    assert.equal((await received).toString(), 'route');
  } finally { endpoint.socket.close(); receiver.close(); }
  await assert.rejects(h264RouteEndpoint('not-an-IP', 30000), /Invalid/);
});
test('H264 existing transcode mode respects every negotiated profile and level instead of forcing Main 4.0', () => {
  for (const hardware of [true, false]) for (const value of [0, 1, 2] as const) {
    const args = liveArgs('local.nut', { codec: 'OPUS', sampleRate: 24, packetTime: 20,
      bitrateKbps: 32, variableBitrate: true, videoSsrc: 1, audioSsrc: 2, videoPt: 99, audioPt: 110, mtu: 1378,
      transcodeVideo: true, h264VideoToolbox: hardware, videoProfile: value, videoLevel: value }, 20000, 20002);
    assert.equal(args[args.indexOf('-profile:v') + 1], ['baseline', 'main', 'high'][value]);
    assert.equal(args[args.indexOf('-level') + 1], (hardware ? ['31', '32', '40'] : ['3.1', '3.2', '4.0'])[value]);
    assert.equal(args[args.indexOf('-bf') + 1], '0');
  }
});

test('real HAP configuration includes release metadata while firmware values alone do not invalidate its cache', async () => {
  const { Characteristic } = await import('@homebridge/hap-nodejs');
  const firmware = new Characteristic.FirmwareRevision();
  const internal = firmware as unknown as { iid: number; internalHAPRepresentation(): unknown };
  internal.iid = 7;
  firmware.updateValue('0.5.8');
  const old = JSON.stringify(internal.internalHAPRepresentation());
  firmware.updateValue('0.5.9');
  assert.equal(JSON.stringify(internal.internalHAPRepresentation()), old, 'Firmware value does not affect HAP configuration');
  firmware.setProps({ description: 'HomeKit 4K H264 plugin 0.5.9' });
  const updated = JSON.stringify(internal.internalHAPRepresentation());
  assert.notEqual(updated, old, 'Release metadata must invalidate the HAP configuration hash');
  firmware.updateValue('0.5.9');
  assert.equal(JSON.stringify(internal.internalHAPRepresentation()), updated, 'Same release remains stable across reloads');
});
