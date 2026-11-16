import { setTimeout } from 'node:timers/promises';
import { motionAlertAudio } from './MotionAlertAudio.ts';
import { splitAdtsFrames, VimtagRtdpTalkbackClient } from './VimtagRtdpClient.ts';

export type VimtagTalkUrlProvider = (() => Promise<{ publisherUrl: string }>) & {
  acquire?: () => { ready: Promise<void>; release: () => void };
};

const alertIntervalMs = 30_000;
const frameDurationMs = 64;

export class VimtagSpeaker {
  readonly requestTalkUrl: VimtagTalkUrlProvider;
  private liveUsers = 0;
  private nextAlertAt = 0;
  private alert?: { controller: AbortController; done: Promise<boolean> };
  private closed = false;

  constructor(requestTalkUrl: VimtagTalkUrlProvider, private readonly readAudio?: () => Promise<Buffer | undefined>) {
    this.requestTalkUrl = Object.assign(() => requestTalkUrl(), {
      acquire: () => {
        this.liveUsers += 1;
        let released = false;
        return { ready: this.cancelAlert(), release: () => {
          if (released) return;
          released = true;
          this.liveUsers -= 1;
        } };
      },
    });
  }

  async playAlert(): Promise<boolean> {
    if (this.closed || this.liveUsers || this.alert || performance.now() < this.nextAlertAt) return false;
    this.nextAlertAt = performance.now() + alertIntervalMs;
    const controller = new AbortController();
    const done = this.sendAlert(controller.signal);
    this.alert = { controller, done };
    try {
      return await done;
    } finally {
      this.alert = undefined;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.cancelAlert();
  }

  private async cancelAlert(): Promise<void> {
    const alert = this.alert;
    alert?.controller.abort();
    await alert?.done.catch(() => undefined);
  }

  private async sendAlert(signal: AbortSignal): Promise<boolean> {
    const frames = splitAdtsFrames(await this.readAudio?.() ?? motionAlertAudio).frames;
    if (!frames.length) throw new Error('Vimtag speaker alert has no audio frames');
    if (signal.aborted) return false;
    const { publisherUrl } = await this.requestTalkUrl();
    if (!/^rtdp:/i.test(publisherUrl)) throw new Error('Vimtag speaker alert requires RTDP');
    const client = new VimtagRtdpTalkbackClient(publisherUrl);
    try {
      await client.start();
      if (signal.aborted) return false;
      const start = performance.now();
      for (const [index, frame] of frames.entries()) {
        signal.throwIfAborted();
        if (!client.sendAdtsFrame(frame)) throw new Error('Vimtag speaker alert failed sending an AAC frame');
        await setTimeout(Math.max(0, start + (index + 1) * frameDurationMs - performance.now()), undefined, { signal });
      }
      // Let the camera finish playing its buffered frames before releasing the speaker.
      await setTimeout(350, undefined, { signal });
      return true;
    } catch (error) {
      if (!signal.aborted) throw error;
      return false;
    } finally {
      await client.stop();
    }
  }
}
