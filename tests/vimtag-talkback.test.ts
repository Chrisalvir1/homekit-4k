import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { SrtpContext } from '../src/hap/SrtpContext.js';
import { CameraUiTalkbackSession } from '../src/h264/LiveRtpSession.js';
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
