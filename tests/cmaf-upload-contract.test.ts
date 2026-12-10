import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http2 from 'node:http2';
import test from 'node:test';
import * as hap from '@homebridge/hap-nodejs';
import type { CMAFSegment } from '@homebridge/hap-nodejs';
import { prependProducerReferenceTime } from '../src/recording/RecordingTiming.ts';

function makeBox(type: string, ...payloads: Buffer[]): Buffer {
  const body = Buffer.concat(payloads);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + body.length, 0);
  header.write(type, 4, 'ascii');
  return Buffer.concat([header, body]);
}

function makeFullBox(type: string, version: number, flags: number, ...payloads: Buffer[]): Buffer {
  const vf = Buffer.alloc(4);
  vf[0] = version;
  vf.writeUIntBE(flags, 1, 3);
  return makeBox(type, vf, ...payloads);
}

function makeSyntheticInit(): Buffer {
  const ftyp = makeBox('ftyp', Buffer.from('isom\0\0\x02\0isomiso6mp41', 'latin1'));
  const hvcc = Buffer.alloc(23);
  hvcc[0] = 1;
  hvcc[1] = 1;
  hvcc[12] = 120;
  hvcc[21] = 0xff;
  const hvc1Body = Buffer.alloc(78);
  hvc1Body.writeUInt16BE(1, 6);
  hvc1Body.writeUInt16BE(2560, 24);
  hvc1Body.writeUInt16BE(1440, 26);
  const hvc1 = makeBox('hvc1', hvc1Body, makeBox('hvcC', hvcc));
  const stsdCount = Buffer.alloc(4);
  stsdCount.writeUInt32BE(1, 0);
  const stsd = makeFullBox('stsd', 0, 0, stsdCount, hvc1);
  const stbl = makeBox('stbl', stsd);
  const minf = makeBox('minf', stbl);
  const hdlrBody = Buffer.alloc(16);
  hdlrBody.write('vide', 4, 'ascii');
  const hdlr = makeFullBox('hdlr', 0, 0, hdlrBody);
  const mdhdBody = Buffer.alloc(16);
  mdhdBody.writeUInt32BE(90_000, 8);
  const mdhd = makeFullBox('mdhd', 0, 0, mdhdBody);
  const mdia = makeBox('mdia', mdhd, hdlr, minf);
  const tkhdBody = Buffer.alloc(20);
  tkhdBody.writeUInt32BE(1, 8);
  const tkhd = makeFullBox('tkhd', 0, 3, tkhdBody);
  const trak = makeBox('trak', tkhd, mdia);
  const trexBody = Buffer.alloc(20);
  trexBody.writeUInt32BE(1, 0);
  trexBody.writeUInt32BE(180_000, 8);
  const mvex = makeBox('mvex', makeFullBox('trex', 0, 0, trexBody));
  const moov = makeBox('moov', trak, mvex);
  return Buffer.concat([ftyp, moov]);
}

function makeSyntheticMedia(): Buffer {
  const nal = Buffer.from([(19 << 1) & 0x7e, 0x01, 0xaa, 0xbb]);
  const sample = Buffer.alloc(4 + nal.length);
  sample.writeUInt32BE(nal.length, 0);
  nal.copy(sample, 4);
  const tfhdBody = Buffer.alloc(4);
  tfhdBody.writeUInt32BE(1, 0);
  const tfhd = makeFullBox('tfhd', 0, 0x020000, tfhdBody);
  const tfdtBody = Buffer.alloc(8);
  tfdtBody.writeBigUInt64BE(0n, 0);
  const tfdt = makeFullBox('tfdt', 1, 0, tfdtBody);
  const trunBody = Buffer.alloc(4 + 4 + 12);
  trunBody.writeUInt32BE(1, 0);
  trunBody.writeUInt32BE(180_000, 8);
  trunBody.writeUInt32BE(sample.length, 12);
  trunBody.writeUInt32BE(0, 16);
  const trun = makeFullBox('trun', 0, 0x000701, trunBody);
  const moof = makeBox('moof', makeBox('traf', tfhd, tfdt, trun));
  const trunOffset = moof.indexOf(Buffer.from('trun', 'ascii'));
  moof.writeInt32BE(moof.length + 8, trunOffset + 12);
  return prependProducerReferenceTime(Buffer.concat([moof, makeBox('mdat', sample)]), Date.parse('2026-12-10T01:00:00.000Z'));
}

test('HKSV3 CMAF uploads encrypted per-track segments, playlists, and HKSV/3.0 User-Agent over HTTP/2 mTLS', async () => {
  const originalConnect = http2.connect;
  const requests: Array<{ path: string; contentType: string; userAgent?: string; body: Buffer }> = [];
  const events: string[] = [];
  const diagnostics: Array<{ stage: string; details: Record<string, string | number | boolean> }> = [];
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });

  class MockRequest extends EventEmitter {
    end(body: Buffer): void {
      const options = this.options as { ':path': string; 'content-type': string; 'user-agent'?: string };
      requests.push({
        path: options[':path'],
        contentType: options['content-type'],
        userAgent: options['user-agent'],
        body: Buffer.from(body),
      });
      queueMicrotask(() => { this.emit('response', { ':status': 201 }); this.emit('end'); });
    }
    constructor(private readonly options: { ':path': string; 'content-type': string; 'user-agent'?: string }) { super(); }
  }

  const fakeClient = Object.assign(new EventEmitter(), {
    request(options: { ':path': string; 'content-type': string; 'user-agent'?: string }) { return new MockRequest(options); },
    close() {},
  });
  (http2 as unknown as { connect: typeof http2.connect }).connect = (() => fakeClient) as unknown as typeof http2.connect;

  const init = makeSyntheticInit();
  const media = makeSyntheticMedia();
  const cameraKey = Buffer.alloc(32, 7);
  let sessionSeq = 0n;
  const delegate = {
    async *streamClip(): AsyncGenerator<CMAFSegment> {
      yield { type: 'init', data: init };
      yield { type: 'media', data: media, duration: 2, last: true };
    },
  };
  const ingest = new hap.CMAFIngest(delegate, {
    userAgent: () => hap.formatUserAgent({ software: 'HomeKit4K-0.8.3', vendor: 'Vimtag', model: 'Vimtag PTZ', firmwareVersion: '0.8.3' }),
    credentials: () => ({
      publishingPoint: { url: 'https://example.invalid/ingest/', serverCACertificates: [] },
      privateKey: 'test-private-key', clientCertificate: Buffer.from('test-client-certificate'), ca: undefined,
      keys: [{ keyNumber: 1n, key: cameraKey }], currentKeyNumber: 1n,
    }),
    nextSessionNumber: () => { sessionSeq += 1n; return sessionSeq; },
    contentKey: () => hap.deriveContentKey(cameraKey, 1n),
    sensorUUID: () => '00000000-0000-4000-8000-000000000001',
    reportSessionStart(id) { events.push(`start:${String(id)}`); },
    reportSessionStop(id) { events.push(`stop:${String(id)}`); finish(); },
    reportError(_id, error, detail) {
      finish(); assert.fail(`Unexpected CMAF ingest error ${error}: ${detail ?? ''}`);
    },
    diagnostic(stage, details) { diagnostics.push({ stage, details }); },
  });

  try {
    const clipId = ingest.handleUploadCommand({ sessionId: 7n, command: 2 });
    assert.equal(clipId, 1n);
    await Promise.race([finished, new Promise((_, reject) => setTimeout(() => reject(new Error('CMAF mock upload timed out')), 2_000))]);
    assert.deepEqual(events, ['start:1', 'stop:1']);
    assert.ok(requests.length >= 4);
    assert.ok(requests.every(r => r.userAgent === 'HKSV/3.0 HomeKit4K-0.8.3 (Vimtag; Vimtag PTZ; 0.8.3)'));
    assert.ok(requests.some(r => r.path.endsWith('/high/high.init')));
    assert.ok(requests.some(r => r.path.endsWith('/high/index.m3u8')));
    assert.ok(requests.some(r => r.path.endsWith('/index.m3u8') && !r.path.includes('/high/')));
    assert.ok(diagnostics.some(d => d.stage === 'cmaf-session-start' && d.details.cmafSessionId === '1' && d.details.encrypted === true));
    assert.ok(diagnostics.some(d => d.stage === 'cmaf-put' && d.details.path === 'session_1/index.m3u8' && d.details.status === 201));
    assert.ok(diagnostics.some(d => d.stage === 'cmaf-session-end' && d.details.cmafSessionId === '1' && d.details.ended === true));
  } finally {
    ingest.destroy();
    (http2 as unknown as { connect: typeof http2.connect }).connect = originalConnect;
  }
});

test('CMAFIngest recovers monotonically when iCloud rejects reused session_<n> with HTTP 400', async () => {
  const originalConnect = http2.connect;
  const events: string[] = [];
  const diagnostics: Array<{ stage: string; details: Record<string, string | number | boolean> }> = [];
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });

  class MockRequest extends EventEmitter {
    constructor(private readonly options: { ':path': string }) { super(); }
    end(): void {
      const path = this.options[':path'];
      const match = path.match(/session_(\d+)\//);
      const num = match ? Number(match[1]) : 0;
      const status = num < 4 && path.endsWith('/high/index.m3u8') ? 400 : 201;
      queueMicrotask(() => { this.emit('response', { ':status': status }); this.emit('end'); });
    }
  }

  const fakeClient = Object.assign(new EventEmitter(), {
    request(options: { ':path': string }) { return new MockRequest(options); },
    close() {},
  });
  (http2 as unknown as { connect: typeof http2.connect }).connect = (() => fakeClient) as unknown as typeof http2.connect;

  const init = makeSyntheticInit();
  const media = makeSyntheticMedia();
  const cameraKey = Buffer.alloc(32, 7);
  let sessionSeq = 0n;
  const ingest = new hap.CMAFIngest({
    async *streamClip(): AsyncGenerator<CMAFSegment> {
      yield { type: 'init', data: init };
      yield { type: 'media', data: media, duration: 2, last: true };
    },
  }, {
    userAgent: () => hap.formatUserAgent({ software: 'HomeKit4K-0.8.3', vendor: 'Vimtag', model: 'Vimtag PTZ', firmwareVersion: '0.8.3' }),
    credentials: () => ({
      publishingPoint: { url: 'https://example.invalid/ingest/', serverCACertificates: [] },
      privateKey: 'test-private-key', clientCertificate: Buffer.from('test-client-certificate'), ca: undefined,
      keys: [{ keyNumber: 1n, key: cameraKey }], currentKeyNumber: 1n,
    }),
    nextSessionNumber: () => { sessionSeq += 1n; return sessionSeq; },
    contentKey: () => hap.deriveContentKey(cameraKey, 1n),
    sensorUUID: () => '00000000-0000-4000-8000-000000000001',
    reportSessionStart(id) { events.push(`start:${String(id)}`); },
    reportSessionStop(id) { events.push(`stop:${String(id)}`); finish(); },
    reportError(_id, error, detail) { finish(); assert.fail(`Unexpected error ${error}: ${detail ?? ''}`); },
    diagnostic(stage, details) { diagnostics.push({ stage, details }); },
  });

  try {
    ingest.handleUploadCommand({ sessionId: 9n, command: 2 });
    await Promise.race([finished, new Promise((_, reject) => setTimeout(() => reject(new Error('CMAF collision recovery timed out')), 2_000))]);
    assert.ok(events.includes('stop:4'), `expected stop:4, got ${events.join(',')}`);
    assert.ok(diagnostics.some(d => d.stage === 'cmaf-session-collision-retry' && d.details.nextSessionId === '4'));
  } finally {
    ingest.destroy();
    (http2 as unknown as { connect: typeof http2.connect }).connect = originalConnect;
  }
});
