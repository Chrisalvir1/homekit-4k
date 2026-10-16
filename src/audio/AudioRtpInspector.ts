import { createHash } from 'node:crypto';
import { parseAacRtp } from './AacRtpPacket.ts';
import { inspectOpusPacket } from './OpusPacket.ts';
import { AudioClockVerifier } from './AudioClockVerifier.ts';
import type { AudioCodec, AudioPacketObservation } from './AudioTypes.ts';
export class AudioRtpInspector {
  private readonly packets: AudioPacketObservation[] = [];
  private readonly digest = createHash('sha256');
  private malformed = 0; private unexpectedPayload = 0; private stereo = 0; private bytes = 0;
  private firstSsrc?: number; private ssrcChanges = 0;
  constructor(private readonly codec: AudioCodec, private readonly clockRate: number,
    private readonly channels: number, private readonly payloadType: number, private readonly aacSamplesPerFrame?: number) {}
  push(packet: { payload: Uint8Array; header: { sequenceNumber: number; timestamp: number; payloadType: number; ssrc: number } }, receivedAtMs = performance.now()): void {
    if (this.packets.length >= 4096) throw new Error('Audio packet observation limit exceeded');
    const { payload, header } = packet;
    if (header.payloadType !== this.payloadType) this.unexpectedPayload++;
    this.firstSsrc ??= header.ssrc; if (header.ssrc !== this.firstSsrc) this.ssrcChanges++;
    try {
      let duration: number;
      if (this.codec === 'OPUS') { const opus = inspectOpusPacket(payload); duration = opus.durationMs; if (opus.stereo) this.stereo++; }
      else if (this.codec === 'AAC' && this.aacSamplesPerFrame) duration = parseAacRtp(payload).length * this.aacSamplesPerFrame / this.clockRate * 1000;
      else if (this.codec === 'PCMA' || this.codec === 'PCMU') duration = payload.byteLength / this.channels / this.clockRate * 1000;
      else throw new Error('Unsupported packet duration parser');
      this.packets.push({ ...header, packetDurationMs: duration, receivedAtMs });
      this.digest.update(Buffer.from(payload)); this.bytes += payload.byteLength;
    } catch { this.malformed++; }
  }
  snapshot() {
    const clock = new AudioClockVerifier().verify(this.packets, this.clockRate);
    return { codec: this.codec, channels: this.channels, expectedPayloadType: this.payloadType, payloadBytes: this.bytes,
      packetCount: this.packets.length, payloadDigest: this.digest.copy().digest('hex'),
      malformedPackets: this.malformed, unexpectedPayloadTypes: this.unexpectedPayload, ssrcChanges: this.ssrcChanges,
      stereoPackets: this.stereo, clock, classification: !this.packets.length ? 'AUDIO_MISSING' :
        clock.status === 'CLOCK_RATE_MISMATCH' ? 'CLOCK_RATE_MISMATCH' : this.malformed || this.unexpectedPayload || this.ssrcChanges ? 'UNKNOWN_NOT_VERIFIED' :
          'UNKNOWN_NOT_VERIFIED' };
  }
}
