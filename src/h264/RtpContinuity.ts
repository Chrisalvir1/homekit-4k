/** Keep one RTP sequence/timeline across H.264 encoder replacements under one SSRC. */
export class H264RtpContinuity {
  private sequence?: number;
  private timestamp?: number;
  private at = 0;
  private generation?: number;
  private inputBase = 0;
  private outputBase = 0;
  constructor(private readonly clock: number) {}
  nextSequence(seq?: number): number {
    this.sequence = this.sequence === undefined ? (seq ?? 0) : (this.sequence + 1) & 0xffff;
    return this.sequence;
  }
  rewrite(packet: Buffer, generation: number, now = Date.now(), inputClock = this.clock): Buffer {
    if (packet.length < 12 || packet[0]! >> 6 !== 2) throw new Error('Invalid H264 RTP packet');
    if (!Number.isFinite(inputClock) || inputClock <= 0) throw new Error('Invalid input RTP clock');
    const output = Buffer.from(packet);
    const inputTimestamp = packet.readUInt32BE(4);
    if (generation !== this.generation) {
      this.inputBase = inputTimestamp;
      this.outputBase = this.timestamp === undefined ? inputTimestamp
        : (this.timestamp + Math.max(1, Math.round((now - this.at) * this.clock / 1000))) >>> 0;
      this.generation = generation;
    }
    this.sequence = this.sequence === undefined ? packet.readUInt16BE(2) : (this.sequence + 1) & 0xffff;
    const inputDelta = (inputTimestamp - this.inputBase) | 0;
    this.timestamp = (this.outputBase + Math.round(inputDelta * this.clock / inputClock)) >>> 0;
    this.at = now;
    output.writeUInt16BE(this.sequence, 2);
    output.writeUInt32BE(this.timestamp, 4);
    return output;
  }
}
