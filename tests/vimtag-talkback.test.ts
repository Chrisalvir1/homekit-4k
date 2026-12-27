import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import net from 'node:net';
import test from 'node:test';
import { SrtpContext } from '../src/hap/SrtpContext.js';
import { CameraUiTalkbackSession } from '../src/h264/LiveRtpSession.js';
import {
  buildAacFormat28,
  buildRtdpSampleHeader,
  buildTlv,
  confusionDecode,
  confusionEncode,
  encodeMediaParams,
  encodeP2pexFrame,
  extractAdtsFromAacHbrRtp,
  p2pexChecksum,
  splitAdtsFrames,
  VimtagRtdpTalkbackClient,
} from '../src/vimtag/VimtagRtdpClient.js';
import { VimtagSpeaker } from '../src/vimtag/VimtagSpeaker.js';
import { motionAlertAudio } from '../src/vimtag/MotionAlertAudio.js';
import { VimtagRtspTalkbackClient } from '../src/vimtag/VimtagTalkback.js';

test('VimtagRtspTalkbackClient negotiates ANNOUNCE/SETUP/RECORD, sends interleaved PCMA RTP, and sends TEARDOWN', async () => {
  const methods: string[] = [];
  const receivedFrames: Buffer[] = [];
  let announceSdp = '';

  const server = net.createServer(socket => {
    socket.on('error', () => undefined);
    let buf = Buffer.alloc(0);
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      while (buf.length > 0) {
        if (buf[0] === 0x24) {
          if (buf.length < 4) return;
          const len = buf.readUInt16BE(2);
          if (buf.length < 4 + len) return;
          receivedFrames.push(Buffer.from(buf.subarray(4, 4 + len)));
          buf = buf.subarray(4 + len);
          continue;
        }
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const headerText = buf.subarray(0, idx).toString('utf8');
        const cseqMatch = /CSeq:\s*(\d+)/i.exec(headerText);
        const lenMatch = /Content-Length:\s*(\d+)/i.exec(headerText);
        const bodyLen = lenMatch ? Number(lenMatch[1]) : 0;
        if (buf.length < idx + 4 + bodyLen) return;
        const body = buf.subarray(idx + 4, idx + 4 + bodyLen).toString('utf8');
        buf = buf.subarray(idx + 4 + bodyLen);

        const method = headerText.split(/\s+/)[0] ?? '';
        const cseq = cseqMatch ? cseqMatch[1] : '1';
        methods.push(method);
        if (method === 'ANNOUNCE') {
          announceSdp = body;
          socket.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\n\r\n`);
        } else if (method === 'SETUP') {
          socket.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nSession: 99887766\r\nTransport: RTP/AVP/TCP;UNICAST;mode=record;interleaved=0-1\r\n\r\n`);
        } else if (method === 'RECORD' || method === 'TEARDOWN') {
          socket.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nSession: 99887766\r\n\r\n`);
        }
      }
    });
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as net.AddressInfo;
  const url = `rtsp://127.0.0.1:${addr.port}/pub/1jfiegbsbxruq_12345`;

  try {
    const client = new VimtagRtspTalkbackClient(url);
    await client.start();
    assert.match(announceSdp, /a=rtpmap:97 mpeg4-generic\/16000\/1/);

    const rtp = Buffer.alloc(20);
    rtp[0] = 0x80;
    rtp[1] = 111;
    assert.equal(client.sendRtpPacket(rtp), true);
    await new Promise(resolve => setTimeout(resolve, 40));

    assert.equal(receivedFrames.length, 1);
    assert.equal(receivedFrames[0]![1]! & 0x7f, 97);

    await client.stop();
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.deepEqual(methods, ['ANNOUNCE', 'SETUP', 'RECORD', 'TEARDOWN']);
  } finally {
    server.close();
  }
});

test('CameraUiTalkbackSession uses vimtagTalkUrlProvider to publish PCMA RTP via VimtagRtspTalkbackClient', async () => {
  const receivedFrames: Buffer[] = [];
  const server = net.createServer(socket => {
    socket.on('error', () => undefined);
    let buf = Buffer.alloc(0);
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      while (buf.length > 0) {
        if (buf[0] === 0x24) {
          if (buf.length < 4) return;
          const len = buf.readUInt16BE(2);
          if (buf.length < 4 + len) return;
          receivedFrames.push(Buffer.from(buf.subarray(4, 4 + len)));
          buf = buf.subarray(4 + len);
          continue;
        }
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const headerText = buf.subarray(0, idx).toString('utf8');
        const cseqMatch = /CSeq:\s*(\d+)/i.exec(headerText);
        const lenMatch = /Content-Length:\s*(\d+)/i.exec(headerText);
        const bodyLen = lenMatch ? Number(lenMatch[1]) : 0;
        if (buf.length < idx + 4 + bodyLen) return;
        buf = buf.subarray(idx + 4 + bodyLen);
        const method = headerText.split(/\s+/)[0] ?? '';
        const cseq = cseqMatch ? cseqMatch[1] : '1';
        socket.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nSession: 5566\r\nTransport: RTP/AVP/TCP;UNICAST;mode=record;interleaved=0-1\r\n\r\n`);
        if (method === 'TEARDOWN') socket.end();
      }
    });
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as net.AddressInfo;
  const url = `rtsp://127.0.0.1:${addr.port}/pub/test_1`;

  const key = Buffer.alloc(16, 0x11);
  const salt = Buffer.alloc(14, 0x22);
  const senderSrtp = new SrtpContext(key, salt);
  const reports: string[] = [];
  try {
    const session = new CameraUiTalkbackSession(
      {} as never,
      msg => reports.push(msg),
      { key, salt },
      undefined,
      (_pt, _rate, onOutput) => ({
        start: async () => undefined,
        pushClearRtp: clear => onOutput(clear),
        close: async () => undefined,
      }),
      { vimtagTalkUrlProvider: async () => ({ publisherUrl: url }) },
    );

    await session.start(111, 24, 'OPUS');
    assert.ok(reports.some(m => m.includes('h264-talkback-vimtag-ready')));

    const clearRtp = Buffer.alloc(24);
    clearRtp[0] = 0x80;
    clearRtp[1] = 111;
    clearRtp.writeUInt16BE(1, 2);
    session.sendAudio(senderSrtp.protect(clearRtp));

    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(receivedFrames.length, 1);
    assert.equal(receivedFrames[0]![1]! & 0x7f, 97);

    await session.close();
  } finally {
    senderSrtp.close();
    server.close();
  }
});

test('p2pex cipher, checksum, TLV, media_params escaping, and RTDP/ADTS framing roundtrip accurately', () => {
  for (const len of [12, 13, 14, 15, 16, 27, 64]) {
    const plain = Buffer.alloc(len);
    plain[0] = 0x1a;
    plain[1] = 0xc0;
    plain.writeUInt16LE(42, 4);
    for (let i = 8; i < len; i += 1) plain[i] = (i * 17 + 5) & 0xff;
    plain.writeUInt16LE(0, 6);
    plain.writeUInt16LE(p2pexChecksum(plain), 6);

    const enc = confusionEncode(plain);
    assert.equal(enc[0]! & 0x70, 0x40);
    const dec = confusionDecode(enc);
    assert.deepEqual(dec, plain);
  }

  const tlv = buildTlv(2, Buffer.from([1, 0, 0, 0]));
  assert.deepEqual(tlv, Buffer.from([2, 0, 0, 0, 4, 1, 0, 0, 0]));

  const fmt = buildAacFormat28(16_000);
  assert.equal(fmt.length, 28);
  assert.equal(fmt.readUInt32LE(0), 16_000);
  assert.equal(fmt.readUInt32LE(4), 16);
  assert.equal(fmt.readUInt32LE(8), 2);
  assert.deepEqual(fmt.subarray(12, 14), Buffer.from([0x14, 0x08]));

  const escaped = encodeMediaParams([
    ['rtdp.type', 'istream'],
    ['format', Buffer.from([0x80, 0x3e, 0x00, 0x20, 0x5c, 0x0d, 0x0a])],
  ]).toString('latin1');
  assert.match(escaped, /^rtdp\.type=istream\r\nformat=/);
  assert.ok(escaped.includes('\\0\\ \\\\\\r\\n'));

  const hdr = buildRtdpSampleHeader({ id: 7, timestamp: 640, arrivalTime: 0x010203040506n, flag0: 1, flag1: 0 });
  assert.equal(hdr.length, 20);
  assert.equal(hdr[0], 0x15);
  assert.equal(hdr.readUInt32LE(4), 640);
  assert.equal(hdr.readUInt32LE(8), 7);
  assert.equal(hdr.readUInt32LE(12), 0x03040506);
  assert.equal(hdr.readUInt16LE(16), 0x0102);

  const f1 = Buffer.from([0xff, 0xf1, 0x60, 0x40, 0x01, 0x20, 0xfc, 0xaa, 0xbb]);
  const f2 = Buffer.from([0xff, 0xf1, 0x60, 0x40, 0x01, 0x00, 0xfc, 0xcc]);
  const split = splitAdtsFrames(Buffer.concat([f1, f2, Buffer.from([0xff, 0xf1, 0x60])]));
  assert.equal(split.frames.length, 2);
  assert.deepEqual(split.frames[0], f1);
  assert.deepEqual(split.frames[1], f2);
  assert.equal(split.remainder.length, 3);

  const aacHbrRtp = Buffer.concat([
    Buffer.from([0x80, 97, 0, 1, 0, 0, 0, 10, 0, 0, 0, 2]),
    Buffer.from([0x00, 0x10, 0x00, 0x18]), // auSize = 3 bytes (3 << 3 = 0x18)
    Buffer.from([0xde, 0xad, 0xbe]),
  ]);
  const adtsFromRtp = extractAdtsFromAacHbrRtp(aacHbrRtp, 16_000);
  assert.ok(adtsFromRtp);
  assert.equal(adtsFromRtp.length, 10);
  assert.equal(adtsFromRtp[0], 0xff);
  assert.equal(adtsFromRtp[1], 0xf1);
  assert.deepEqual(adtsFromRtp.subarray(7), Buffer.from([0xde, 0xad, 0xbe]));
});

test('VimtagRtdpTalkbackClient completes p2pex + ctrl + istream handshake and streams ADTS frames over UDP', async () => {
  const server = dgram.createSocket('udp4');
  const seenPayloads: Buffer[] = [];
  const seenLinkConnects: Array<{ inviter: number; params: string }> = [];
  const mediaFrames: Buffer[] = [];
  const releases: number[] = [];
  const keepalives: number[] = [];
  let serverTxSeq = 9000;
  let serverFragSeq = 0;
  let directPort = 0;

  server.on('message', (msg, rinfo) => {
    const dec = confusionDecode(msg);
    const frameType = dec[0]! & 0x0f;
    const sendToPeer = (rawFrame: Buffer) => server.send(encodeP2pexFrame(rawFrame), rinfo.port, rinfo.address);

    if (frameType === 1) {
      const fromLen = dec.readUInt32LE(12);
      const connectedFlag = dec.readUInt32LE(52);
      if (connectedFlag === 1) return;
      directPort = rinfo.port;
      const clientPeerId = dec.subarray(60, 60 + fromLen).toString('utf8');
      const relayId = 'zzzzTestRelayPeerId0000000000001';
      const body = Buffer.alloc(52);
      body.writeUInt16LE(1, 2);
      body.writeUInt32LE(relayId.length, 4);
      body.writeUInt32LE(clientPeerId.length, 8);
      body.writeUInt32LE(1, 44);
      body.writeUInt32LE(dec.readUInt32LE(56), 48);
      const reply = Buffer.concat([
        Buffer.from([0x11, 0, 0, 0, 0x29, 0x23, 0, 0]),
        body,
        Buffer.from(`${relayId}\0${clientPeerId}\0`, 'utf8'),
      ]);
      sendToPeer(reply);
      return;
    }

    if (frameType === 10) {
      const payloadLen = dec.readUInt16LE(10);
      const userData = dec.subarray(12, 12 + payloadLen);
      const dw0 = userData.readUInt32LE(0);
      if (dw0 === 0 && userData.readUInt32LE(4) === 1) {
        const inviter = userData.readUInt32LE(8);
        const textLen = userData.readUInt32LE(12);
        const params = userData.subarray(16, 16 + textLen).toString('latin1');
        seenLinkConnects.push({ inviter, params });
        const invited = inviter === (0x80000001 >>> 0) ? 1 : 2;
        const ackPayload = Buffer.alloc(16);
        ackPayload.writeUInt32LE(0, 0);
        ackPayload.writeUInt32LE(2, 4);
        ackPayload.writeUInt32LE(inviter >>> 0, 8);
        ackPayload.writeUInt32LE(invited, 12);
        const f = Buffer.alloc(12 + ackPayload.length);
        f[0] = 0x1a;
        f[1] = 0xc0;
        f.writeUInt16LE(dec.readUInt16LE(4), 2);
        f.writeUInt16LE(++serverTxSeq, 4);
        f.writeUInt16LE(((++serverFragSeq) | 0x8000) >>> 0, 8);
        f.writeUInt16LE(ackPayload.length, 10);
        ackPayload.copy(f, 12);
        sendToPeer(f);
      } else if (dw0 === 1 || dw0 === 2) {
        seenPayloads.push(Buffer.from(userData));
        if (dw0 === 2) mediaFrames.push(dec);
      } else if (dw0 === 0 && userData.readUInt32LE(4) === 3) {
        releases.push(userData.readUInt32LE(8));
      } else if (dw0 === 0 && userData.readUInt32LE(4) === 4) {
        keepalives.push(dec.readUInt16LE(8));
      }
    } else if (frameType === 2) {
      releases.push(0);
    }
  });

  await new Promise<void>(resolve => server.bind(0, '127.0.0.1', resolve));
  const addr = server.address() as net.AddressInfo;
  const rtdpUrl = `rtdp://127.0.0.1:${addr.port}/pub/1jfiegbsbxruq_p1_test`;
  const key = Buffer.alloc(16, 0x11);
  const salt = Buffer.alloc(14, 0x22);
  const senderSrtp = new SrtpContext(key, salt);
  const reports: string[] = [];
  let session: CameraUiTalkbackSession | undefined;
  let directClient: VimtagRtdpTalkbackClient | undefined;

  try {
    session = new CameraUiTalkbackSession(
      {} as never,
      msg => reports.push(msg),
      { key, salt },
      undefined,
      (_pt, _rate, onOutput) => ({
        start: async () => undefined,
        pushClearRtp: clear => onOutput(clear),
        close: async () => undefined,
      }),
      { vimtagTalkUrlProvider: async () => ({ publisherUrl: rtdpUrl }) },
    );

    await session.start(110, 16, 'AAC_ELD');
    assert.ok(reports.some(m => m.includes('transport=vimtag-rtdp')));
    assert.equal(seenLinkConnects.length, 2);
    assert.match(seenLinkConnects[0]!.params, /rtdp\.channel\.class\.from=rtdp_send/);
    assert.match(seenLinkConnects[1]!.params, /sub=aac\/adts/);
    assert.match(seenLinkConnects[1]!.params, /format_valid_len=28/);

    // Exercise SRTP decryption and the AAC-hbr compatibility path.
    const clearAacHbrRtp = Buffer.concat([
      Buffer.from([0x80, 110, 0, 5, 0, 0, 0, 100, 0, 0, 0, 3]),
      Buffer.from([0x00, 0x10, 0x00, 0x20]), // auSize = 4 bytes
      Buffer.from([0x11, 0x22, 0x33, 0x44]),
    ]);
    session.sendAudio(senderSrtp.protect(clearAacHbrRtp));

    await new Promise(resolve => setTimeout(resolve, 60));
    const notifyPkt = seenPayloads.find(p => p.readUInt32LE(0) === 1);
    assert.ok(notifyPkt);
    assert.match(notifyPkt.subarray(4).toString('latin1'), /rtdp\.event\.sub=notify\.format/);

    const samplePkt = seenPayloads.find(p => p.readUInt32LE(0) === 2);
    assert.ok(samplePkt);
    assert.equal(mediaFrames[0]!.readUInt16LE(8), 0x8004);
    // 4-byte linkId + 20-byte RTDP sample header + 11-byte ADTS frame
    assert.equal(samplePkt.length, 4 + 20 + 11);
    assert.equal(samplePkt[4], 0x15);
    assert.equal(samplePkt[24], 0xff);
    assert.equal(samplePkt[25], 0xf1);
    assert.deepEqual(samplePkt.subarray(31), Buffer.from([0x11, 0x22, 0x33, 0x44]));
    await session.close();
    assert.deepEqual(releases.splice(0), [2, 1, 0]);

    const adtsDirect = Buffer.concat([
      Buffer.from([0xff, 0xf1, 0x60, 0x40, 0x01, 0x20, 0xfc]),
      Buffer.from([0xaa, 0xbb, 0xcc]),
    ]);
    directClient = new VimtagRtdpTalkbackClient(rtdpUrl, { onDiagnostic: (_stage, message) => reports.push(message) });
    await directClient.start();
    const mediaStart = mediaFrames.length;
    assert.equal(directClient.sendAdtsFrame(adtsDirect), true);
    assert.equal(directClient.sendAdtsFrame(adtsDirect), true);
    await new Promise(resolve => setTimeout(resolve, 100));
    const [firstFrame, secondFrame] = mediaFrames.slice(mediaStart);
    assert.equal(firstFrame!.readUInt16LE(8), 0x8004);
    assert.equal(secondFrame!.readUInt16LE(8), 0x8005);
    assert.equal(firstFrame!.readUInt32LE(20), 0);
    assert.equal(secondFrame!.readUInt32LE(20), 64);

    // ACK through notify.format, plus a bitmap confirming sample 2 while sample 1 is missing.
    const ack = Buffer.from([0x1b, 1, 0, 0, 0, 0, 0, 0, 3, 0x80, 0, 0, 0x40]);
    await new Promise<void>((resolve, reject) => {
      server.send(encodeP2pexFrame(ack), directPort, '127.0.0.1', err => err ? reject(err) : resolve());
    });
    await new Promise(resolve => setTimeout(resolve, 40));
    const retry = mediaFrames[mediaStart + 2]!;
    assert.equal(retry.readUInt16LE(8), 0x8004);
    assert.notEqual(retry.readUInt16LE(4), firstFrame!.readUInt16LE(4));
    assert.deepEqual(retry.subarray(12), firstFrame!.subarray(12));

    await new Promise(resolve => setTimeout(resolve, 2_000));
    assert.deepEqual(keepalives, [1, 2]);
    assert.equal(directClient.sendAdtsFrame(adtsDirect), true);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(mediaFrames[mediaStart + 3]!.readUInt16LE(8), 0x8006);

    const closing = directClient.stop();
    assert.equal(directClient.stop(), closing);
    await closing;
    assert.deepEqual(releases, [2, 1, 0]);
    assert.ok(reports.some(message => /acks=1.*urgentAck=3.*retries=1/.test(message)));

    const speaker = new VimtagSpeaker(async () => ({ publisherUrl: rtdpUrl }));
    try {
      const beforeAlert = mediaFrames.length;
      const lease = speaker.requestTalkUrl.acquire!();
      await lease.ready;
      await speaker.playAlert();
      assert.equal(mediaFrames.length, beforeAlert);
      lease.release();
      await Promise.all([speaker.playAlert(), speaker.playAlert()]);
      const alertFrames = splitAdtsFrames(motionAlertAudio).frames;
      assert.deepEqual(mediaFrames.slice(beforeAlert).map(frame => frame.subarray(36)), alertFrames);
      await speaker.playAlert();
      assert.equal(mediaFrames.length, beforeAlert + alertFrames.length);
    } finally {
      await speaker.close();
    }

  } finally {
    await Promise.allSettled([session?.close(), directClient?.stop()]);
    senderSrtp.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('lazy Talk reopens with the negotiated AAC-ELD payload and clock after idle', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const session = new CameraUiTalkbackSession({} as never, () => undefined, undefined, undefined, undefined,
    { lazyVimtagTalkback: true, vimtagTalkUrlProvider: async () => ({ publisherUrl: 'test' }) });
  const calls: unknown[][] = [];
  const state = session as unknown as {
    openVimtagTalkback: (provider: unknown, ...params: unknown[]) => Promise<boolean>;
    rtspClient: { stop(): Promise<void>; sendRtpPacket(): boolean };
    lazyStarting?: Promise<boolean>;
  };
  state.openVimtagTalkback = async (_, ...params) => {
    calls.push(params);
    state.rtspClient = { async stop() {}, sendRtpPacket: () => true };
    return true;
  };
  try {
    await session.start(109, 16, 'AAC_ELD');
    session.sendAudio(Buffer.alloc(16));
    await state.lazyStarting;
    context.mock.timers.tick(15001);
    session.sendAudio(Buffer.alloc(16));
    await state.lazyStarting;
    assert.deepEqual(calls, [[109, 16, 'AAC_ELD'], [109, 16, 'AAC_ELD']]);
  } finally { await session.close(); }
});
