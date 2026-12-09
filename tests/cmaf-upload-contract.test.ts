import assert from 'node:assert/strict';
import { createDecipheriv, hkdfSync } from 'node:crypto';
import { EventEmitter } from 'node:events';
import http2 from 'node:http2';
import test from 'node:test';
import type { CMAFSegment } from '@homebridge/hap-nodejs';

for (const mode of [undefined, '0', '1']) test(`CMAF emits ordered authenticated playlist and fragment PUTs (encrypt=${mode ?? 'default'})`, async t => {
  const previous = process.env.HOMEKIT4K_CMAF_ENCRYPT;
  if (mode === undefined) delete process.env.HOMEKIT4K_CMAF_ENCRYPT;
  else process.env.HOMEKIT4K_CMAF_ENCRYPT = mode;
  t.after(() => {
    if (previous === undefined) delete process.env.HOMEKIT4K_CMAF_ENCRYPT;
    else process.env.HOMEKIT4K_CMAF_ENCRYPT = previous;
  });
  const { CMAFIngest } = await import('@homebridge/hap-nodejs/dist/lib/camera/CMAFIngest.js');
  const originalConnect = http2.connect;
  const requests: Array<{ path: string; headers: Record<string, string>; body: Buffer }> = [];
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  class MockRequest extends EventEmitter {
    end(body: Buffer): void {
      const options = this.options as { ':path': string; 'content-type': string };
      requests.push({ path: options[':path'], headers: options, body: Buffer.from(body) });
      queueMicrotask(() => { this.emit('response', { ':status': 201 }); this.emit('end'); });
    }
    constructor(private readonly options: { ':path': string; 'content-type': string }) { super(); }
  }
  const fakeClient = Object.assign(new EventEmitter(), {
    request(options: { ':path': string; 'content-type': string }) { return new MockRequest(options); },
    close() {}, destroy() {},
  });
  (http2 as unknown as { connect: typeof http2.connect }).connect = (() => fakeClient) as unknown as typeof http2.connect;

  const init = Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftyp'), Buffer.alloc(8, 0x2a)]);
  const media = Buffer.concat([Buffer.from([0, 0, 0, 12]), Buffer.from('moof'), Buffer.alloc(4, 0x3b)]);
  const delegate = {
    async *streamClip(): AsyncGenerator<CMAFSegment> {
      yield { type: 'init', data: init };
      yield { type: 'media', data: media, duration: 1.9375, last: true };
    },
  } as unknown as ConstructorParameters<typeof CMAFIngest>[0];
  const ingest = new CMAFIngest(delegate, {
    sensorUUID: '00000000-0000-4000-8000-000000000001',
    media: { codecs: 'hvc1.1.6.L120.B0,opus', width: 2560, height: 1440, bitrate: 2_800_000 },
    credentials: () => ({
      publishingPoint: { url: 'https://example.invalid/ingest/', serverCACertificates: [] },
      privateKey: 'test-private-key', clientCertificate: Buffer.from('test-client-certificate'), ca: undefined,
      keys: [{ keyNumber: 1n, key: Buffer.alloc(32, 7) }], currentKeyNumber: 1n,
    }),
    reportSessionStart() {}, reportSessionStop() { finish(); }, reportError(_id, error, detail) {
      finish(); assert.fail(`Unexpected CMAF ingest error ${error}: ${detail ?? ''}`);
    },
  });

  try {
    ingest.handleUploadCommand({ sessionId: 7n, command: 2 });
    await Promise.race([finished, new Promise((_, reject) => setTimeout(() => reject(new Error('CMAF mock upload timed out')), 2_000))]);
    assert.deepEqual(requests.map(r => r.path.replace('/ingest/session_7/', '')), [
      'index.m3u8', 'video/index.m3u8', 'video/video.init', 'video/segment_1001.m4s', 'video/index.m3u8',
    ]);
    for (const { headers } of requests) {
      assert.equal(headers[':method'], 'PUT');
      assert.match(headers['user-agent']!, /^HKSV\/3\.0 /);
    }
    assert.deepEqual(requests.map(r => r.headers['x-extinf-duration']), [undefined, undefined, undefined, '1.93750', undefined]);
    const [master, initial, header, fragment, final] = requests.map(r => r.body);
    assert.match(master!.toString(), /com.apple.homekit.sensor-id.*,VALUE="00000000-0000-4000-8000-000000000001"/);
    assert.doesNotMatch(initial!.toString(), /ENDLIST/);
    assert.match(final!.toString(), /#EXTINF:1.93750,\nsegment_1001.m4s\n#EXT-X-ENDLIST/);
    if (mode === '0') {
      assert.doesNotMatch(master!.toString() + initial!.toString(), /AES-256-GCM/);
      assert.deepEqual([header, fragment], [init, media]);
    } else {
      assert.match(master!.toString(), /URI="hksv3:14000.key"/);
      const key = hkdfSync('sha256', Buffer.alloc(32, 7), Buffer.alloc(0), 'HomeKit 1.0 CMAF Content', 32);
      for (const [encrypted, expected] of [[header!, init], [fragment!, media]] as const) {
        const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key), encrypted.subarray(0, 16));
        decipher.setAuthTag(encrypted.subarray(-16));
        assert.deepEqual(Buffer.concat([decipher.update(encrypted.subarray(16, -16)), decipher.final()]), expected);
      }
    }
  } finally {
    ingest.destroy();
    (http2 as unknown as { connect: typeof http2.connect }).connect = originalConnect;
  }
});

test('pilot selects only explicitly listed HEVC cameras', async () => {
  const { useCmafRecording } = await import('../src/accessories/CameraAccessoryManager.ts');
  const id = 'c47abc56-42a1-47d5-9c99-fafa2bba5193';
  assert.equal(useCmafRecording('HKSV3_LOCAL_HEVC', id, ''), false);
  assert.equal(useCmafRecording('HKSV3_LOCAL_HEVC', id, 'other, ' + id.toUpperCase()), true);
  assert.equal(useCmafRecording('HKSV3_LOCAL_HEVC', 'other', id), false);
  assert.equal(useCmafRecording('CLASSIC_H264', id, id), false);
});
