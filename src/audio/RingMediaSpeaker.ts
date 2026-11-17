import { execFile } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { setTimeout } from 'node:timers/promises';
import { resolveCameraUiFfmpegPath } from '../hksv3/OpusRtpTranscoder.ts';
import { Go2RtcBackchannelClient } from './Go2RtcBackchannelClient.ts';

export class RingMediaSpeaker {
  private liveUsers = 0;
  private active?: { abort: AbortController; done: Promise<boolean> };
  private closed = false;

  constructor(private readonly talkUrl: () => string) {}

  readonly acquire = () => {
    this.liveUsers++;
    let released = false;
    return { ready: this.stopMedia(), release: () => {
      if (released) return;
      released = true;
      this.liveUsers--;
    } };
  };

  async playMedia(audio: () => Promise<Buffer>, onPlaying: () => void): Promise<boolean> {
    if (this.closed || this.liveUsers || this.active) return false;
    const abort = new AbortController();
    const done = this.sendAudio(audio, onPlaying, abort.signal);
    this.active = { abort, done };
    try { return await done; }
    catch (error) {
      if (abort.signal.aborted) return false;
      throw error;
    } finally { this.active = undefined; }
  }

  async stopMedia(): Promise<void> {
    const active = this.active;
    active?.abort.abort();
    await active?.done.catch(() => undefined);
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.stopMedia();
  }

  private async sendAudio(audio: () => Promise<Buffer>, onPlaying: () => void, signal: AbortSignal): Promise<boolean> {
    const [bytes, ffmpeg] = await Promise.all([audio(), resolveCameraUiFfmpegPath()]);
    signal.throwIfAborted();
    const rtsp = new Go2RtcBackchannelClient(this.talkUrl(), { acceptTrack: track => track.codec === 'opus' && track.clockRate === 48_000 });
    const socket = createSocket('udp4');
    let packets = 0;
    let failed = false;
    try {
      const track = await rtsp.start();
      if (!track) throw new Error('Ring did not offer its Opus speaker track');
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        socket.once('error', reject);
        socket.bind(0, '127.0.0.1', () => { socket.off('error', reject); resolve(); });
      });
      socket.on('error', () => { failed = true; });
      socket.on('message', packet => {
        if (signal.aborted || failed || packet.length < 12 || (packet[1]! & 127) !== track.payloadType) return;
        if (!rtsp.sendRtpPacket(packet)) { failed = true; return; }
        if (!packets++) onPlaying();
      });
      const port = socket.address().port;
      await new Promise<void>((resolve, reject) => {
        const child = execFile(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'aac', '-i', 'pipe:0',
          '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-application', 'lowdelay', '-frame_duration', '20',
          '-b:a', '24k', '-rtpflags', 'skip_rtcp', '-payload_type', String(track.payloadType), '-f', 'rtp',
          `rtp://127.0.0.1:${port}?rtcpport=${port}`], { signal, timeout: 130_000 },
        error => error ? reject(new Error('Ring audio encoder stopped before playback finished')) : resolve());
        child.stdin?.on('error', reject);
        child.stdin?.end(bytes);
      });
      await setTimeout(300, undefined, { signal });
      if (!packets || failed) throw new Error('Could not send audio to the Ring speaker');
      return true;
    } finally {
      try { socket.close(); } catch { /* The UDP socket may not have bound. */ }
      await rtsp.stop();
    }
  }
}
