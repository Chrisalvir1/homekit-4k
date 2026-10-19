import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http2 from 'node:http2';
import test from 'node:test';
import type { CMAFSegment } from '@homebridge/hap-nodejs';

test('HKSV3 CMAF Interface 1 uploads raw fMP4 init and media boxes over the mTLS client', async () => {
  const { CMAFIngest } = await import('@homebridge/hap-nodejs/dist/lib/camera/CMAFIngest.js');
  const originalConnect = http2.connect;
  const requests: Array<{ path: string; contentType: string; body: Buffer }> = [];
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  class MockRequest extends EventEmitter {
    end(body: Buffer): void {
      const options = this.options as { ':path': string; 'content-type': string };
      requests.push({ path: options[':path'], contentType: options['content-type'], body: Buffer.from(body) });
      queueMicrotask(() => { this.emit('response', { ':status': 201 }); this.emit('end'); });
    }
    constructor(private readonly options: { ':path': string; 'content-type': string }) { super(); }
  }
  const fakeClient = Object.assign(new EventEmitter(), {
    request(options: { ':path': string; 'content-type': string }) { return new MockRequest(options); },
    close() {},
  });
  (http2 as unknown as { connect: typeof http2.connect }).connect = (() => fakeClient) as unknown as typeof http2.connect;

  const init = Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftyp'), Buffer.alloc(8, 0x2a)]);
  const media = Buffer.concat([Buffer.from([0, 0, 0, 12]), Buffer.from('moof'), Buffer.alloc(4, 0x3b)]);
  const delegate = {
    async *streamClip(): AsyncGenerator<CMAFSegment> {
      yield { type: 'init', data: init };
      yield { type: 'media', data: media, duration: 2, last: true };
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
    assert.deepEqual(requests.map(request => [request.path, request.contentType]), [
      ['/ingest/session_7/video/video.init', 'video/mp4'],
      ['/ingest/session_7/video/segment_1001.m4s', 'video/iso.segment'],
    ]);
    assert.deepEqual(requests.map(request => request.body), [init, media]);
    assert.equal(requests[0]!.body.toString('ascii', 4, 8), 'ftyp');
    assert.equal(requests[1]!.body.toString('ascii', 4, 8), 'moof');
  } finally {
    ingest.destroy();
    (http2 as unknown as { connect: typeof http2.connect }).connect = originalConnect;
  }
});
