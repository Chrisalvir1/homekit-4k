import test from 'node:test';
import assert from 'node:assert/strict';
import { configuredOnvif, freshRtsp, ProducerMonitor } from '../src/recording/SourceRecovery.ts';

const yaml = `streams:
  camera:
    - onvif://user:p%40ss@192.168.1.20:80/onvif/device_service?subtype=MainProfileToken
  camera2:
    - onvif://user:other@192.168.1.21/onvif/device_service?subtype=Secondary
`;

test('ONVIF resolves only the selected source and fresh profile, without redirecting credentials', async () => {
  const source = configuredOnvif(yaml, 'camera')!;
  assert.equal(configuredOnvif(yaml, 'camera.*'), undefined);
  assert.equal(configuredOnvif(yaml.replace('192.168.1.20', 'example.org'), 'camera'), undefined);
  let calls = 0;
  const request = async (url: unknown, options?: RequestInit) => {
    assert.equal(url, 'http://192.168.1.20:80/onvif/media_service');
    assert.equal(options?.redirect, 'error');
    assert.match(String(options?.body), /<d:ProfileToken>MainProfileToken</);
    assert.doesNotMatch(String(options?.body), /p@ss/);
    return new Response(`<tt:Uri>rtsp://192.168.1.20:554/live/${++calls}?v=1&amp;a=2</tt:Uri>`);
  };
  for (const index of [1, 2]) {
    assert.equal(await freshRtsp(source, request), 'rtsp://user:p%40ss@192.168.1.20:554/live/' + index + '?v=1&a=2');
  }
  assert.equal(await freshRtsp(source, async () => new Response('<Uri>rtsp://192.168.1.21/live</Uri>')), undefined);
  assert.equal(await freshRtsp(source, async () => { throw new Error('offline'); }), undefined);
});

test('Ring renewal with stalled output triggers recovery while continued output cancels it', async () => {
  let id = 10;
  const monitor = new ProducerMonitor(async () => id);
  assert.equal(await monitor.poll(0, 0, 2000), false);
  id++;
  assert.equal(await monitor.poll(2000, 0, 2000), false);
  assert.equal(await monitor.poll(5000, 0, 2000), true);
  assert.equal(await monitor.poll(6000, 5500, 2000), false);
  assert.equal(await monitor.poll(15000, 5500, 2000), false);
});

test('producer requests never overlap or infer replacement on API errors', async () => {
  let calls = 0;
  let release!: () => void;
  const monitor = new ProducerMonitor(async () => {
    calls++;
    await new Promise<void>(resolve => { release = resolve; });
    throw new Error('offline');
  });
  const first = monitor.poll(100, 0, 2000);
  assert.equal(await monitor.poll(8000, 0, 2000), false);
  assert.equal(calls, 1);
  release();
  assert.equal(await first, false);
});
