import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  isNooieCamera,
  NooieSpeaker,
  NooieTalkbackClient,
  resolveNooieControlEndpoint,
} from '../src/nooie/NooieSpeaker.ts';
import { NooieMqttExporter, type NooieCameraRuntimeStatus, type NooieMqttTransport } from '../src/nooie/NooieMqttExporter.ts';
import { temporary } from './helpers.ts';

test('NooieSpeaker and NooieTalkbackClient stream ADTS frames lazily and play media cleanly', async () => {
  const receivedStreamChunks: Buffer[] = [];
  let mediaBytes = Buffer.alloc(0);
  let stopCount = 0;
  let streamRequests = 0;

  const server = createServer((req, res) => {
    if (req.url === '/status' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, streaming: true }));
      return;
    }
    if (req.url === '/talk/stream' && req.method === 'POST') {
      streamRequests += 1;
      req.on('data', (chunk: Buffer) => receivedStreamChunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
      return;
    }
    if (req.url === '/talk/media' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        mediaBytes = Buffer.concat(chunks);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, frames: 4 }));
      });
      return;
    }
    if (req.url === '/talk/stop' && req.method === 'POST') {
      stopCount += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const port = address.port;

  const temp = await temporary();
  try {
    const registryFile = join(temp.root, 'cameras.json');
    await writeFile(registryFile, JSON.stringify({
      cameras: [{
        uuid: '5bf0fc3ef514193035fe1da823f2aa74',
        nativeId: 'ipc100d-20579e54f83a',
        name: 'Cámara de Cochera',
        model: 'IPC100D',
        mac: '20:57:9e:54:f8:3a',
        slot: 1,
        udpPort: 23001,
        controlPort: port,
        rtspPath: 'nooie-ipc100d',
        rtspUrl: 'rtsp://192.168.110.62:8554/nooie-ipc100d',
        talkUrl: `nooie://127.0.0.1:${port}/talk`,
        online: true,
      }],
    }));

    const cam = { nativeId: 'ipc100d-20579e54f83a', name: 'Cámara de Cochera', info: { manufacturer: 'Nooie', model: 'IPC100D' } };
    assert.equal(isNooieCamera(cam), true);
    const resolved = await resolveNooieControlEndpoint(cam, undefined, registryFile);
    assert.equal(resolved?.talkUrl, `nooie://127.0.0.1:${port}/talk`);

    const talkClient = new NooieTalkbackClient(`nooie://127.0.0.1:${port}/talk`, { idleCloseMs: 80 });
    await talkClient.start();
    // Lazy open: /talk/stream must not open before real microphone frames arrive.
    assert.equal(streamRequests, 0);
    const sampleAdts = Buffer.from([0xff, 0xf1, 0x60, 0x40, 0x01, 0x1f, 0xfc, 0xde, 0x04]);
    assert.equal(talkClient.sendAdtsFrame(sampleAdts), true);
    await new Promise(resolve => setTimeout(resolve, 140));
    assert.equal(streamRequests, 1);
    assert.deepEqual(Buffer.concat(receivedStreamChunks), sampleAdts);
    await talkClient.stop();

    const speaker = new NooieSpeaker(async () => `nooie://127.0.0.1:${port}/talk`);
    let playingNotified = false;
    const played = await speaker.playMedia(async () => sampleAdts, () => { playingNotified = true; });
    assert.equal(played, true);
    assert.equal(playingNotified, true);
    assert.deepEqual(mediaBytes, sampleAdts);
    assert.equal(stopCount, 0);
    await speaker.close();
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await temp.close();
  }
});

test('NooieMqttExporter publishes only verified IPC100D entities, updates Conexión automatically, and routes commands', async () => {
  const temp = await temporary();
  try {
    const registryFile = join(temp.root, 'cameras.json');
    await writeFile(registryFile, JSON.stringify({
      cameras: [{
        uuid: '5bf0fc3ef514193035fe1da823f2aa74',
        nativeId: 'ipc100d-20579e54f83a',
        name: 'Cámara de Cochera',
        model: 'IPC100D',
        version: '7.3.37',
        slot: 1,
        udpPort: 23001,
        controlPort: 23101,
        rtspPath: 'nooie-ipc100d',
        rtspUrl: 'rtsp://192.168.110.62:8554/nooie-ipc100d',
        talkUrl: 'nooie://127.0.0.1:23101/talk',
        online: true,
        wifiLevel: -56,
      }],
    }));

    let runtimeStatus: NooieCameraRuntimeStatus | undefined = {
      ok: true,
      hubConnected: true,
      peerConnected: true,
      streaming: true,
      attrs: {
        CameraOnOff: 1,
        LedOnOff: 1,
        MotionTrackSw: 0,
        MotionDetectSW: 0,
        SoundDetectSW: 0,
        ImageFlipSw: 1,
        IrLedMode: 2,
        RSSI: -55,
        OnlineStatus: 1,
      },
    };
    const commandsSent: Array<{ port: number; path: string; body: Record<string, unknown> }> = [];

    const published = new Map<string, string>();
    const subscriptions: string[] = [];
    const transport: NooieMqttTransport = {
      isConnected: () => true,
      publish: async (topic, payload) => { published.set(topic, payload); },
      subscribe: topic => { subscriptions.push(topic); },
    };

    const exporter = new NooieMqttExporter(
      registryFile,
      async () => runtimeStatus,
      async (port, path, body) => {
        commandsSent.push({ port, path, body });
        if (path === '/atr/set' && typeof body.values === 'object' && body.values) {
          Object.assign(runtimeStatus!.attrs!, body.values);
        }
        return { ok: true, code: 1000 };
      },
      60_000,
    );

    exporter.start(transport, 'homeassistant');
    await exporter.sync(transport, 'homeassistant');

    const uid = 'nooie_5bf0fc3ef514193035fe1da823f2aa74';
    assert.ok(subscriptions.includes('nooie_bridge/+/+/set'));
    assert.equal(published.get('nooie_bridge/account/availability'), 'online');
    assert.equal(published.get(`nooie_bridge/${uid}/online`), 'ON');
    assert.equal(published.get(`nooie_bridge/${uid}/sleep/state`), 'OFF');
    assert.equal(published.get(`nooie_bridge/${uid}/led/state`), 'ON');
    assert.equal(published.get(`nooie_bridge/${uid}/ir_mode/state`), 'Automático');
    assert.ok(published.has(`homeassistant/button/${uid}_ptz_left/config`));

    // Unsupported entities (floodlight / siren) must never be published on IPC100D
    for (const topic of published.keys()) {
      assert.equal(/light|siren|alarm|whitelight/iu.test(topic), false, `unexpected unsupported topic: ${topic}`);
    }

    // Verify command execution + readback update
    await exporter.handleCommand(`nooie_bridge/${uid}/motion_track/set`, 'ON', transport, 'homeassistant');
    assert.deepEqual(commandsSent[0], { port: 23101, path: '/atr/set', body: { values: { MotionTrackSw: 1 } } });
    assert.equal(published.get(`nooie_bridge/${uid}/motion_track/state`), 'ON');

    await exporter.handleCommand(`nooie_bridge/${uid}/ptz_left/set`, 'PRESS', transport, 'homeassistant');
    assert.deepEqual(commandsSent[1], { port: 23101, path: '/ptz', body: { direction: 1, durationMs: 750 } });

    // Simulate proxy disconnect -> Conexión transitions to OFF, then recovers to ON
    const onlineSnapshot = runtimeStatus;
    runtimeStatus = undefined;
    await exporter.sync(transport, 'homeassistant');
    assert.equal(published.get(`nooie_bridge/${uid}/online`), 'OFF');

    runtimeStatus = onlineSnapshot;
    await exporter.sync(transport, 'homeassistant');
    assert.equal(published.get(`nooie_bridge/${uid}/online`), 'ON');

    await exporter.close(transport);
  } finally {
    await temp.close();
  }
});
