import { VideoPolicy } from './VideoPolicy.ts';
import { AudioPolicy } from './AudioPolicy.ts';
import type { StreamCapabilities } from '../types/media.ts';
export class MediaPolicy {
  constructor(readonly video = new VideoPolicy(), readonly audio = new AudioPolicy()) {}
  decide(source: StreamCapabilities) {
    return { video: this.video.decide(source), audio: this.audio.decide(source) };
  }
}
