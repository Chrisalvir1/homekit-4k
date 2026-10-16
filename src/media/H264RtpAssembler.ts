import { createHash } from 'node:crypto';

export interface H264RtpPacket { timestamp: number; sequenceNumber: number; marker: boolean; payload: Buffer }
export interface H264AccessUnitSnapshot {
  accessUnitCount: number; incompleteAccessUnits: number; lostPackets: number; accessUnitDigests: string[];
}

/** Reconstructs H.264 single-NAL, STAP-A and FU-A RTP payloads into bounded AVCC-normalized AU digests. */
export class H264RtpAssembler {
  private timestamp: number | undefined;
  private expectedSequence: number | undefined;
  private currentNals: Buffer[] = [];
  private currentBytes = 0;
  private fuNal: number[] | undefined;
  private fuExpectedSequence: number | undefined;
  private currentIncomplete = false;
  private incompleteAccessUnits = 0;
  private lostPackets = 0;
  private readonly accessUnitDigests: string[] = [];
  constructor(private readonly maxAccessUnits = 4096, private readonly maxAccessUnitBytes = 8 * 1024 * 1024) {}

  push(packet: H264RtpPacket): void {
    if (!Number.isSafeInteger(packet.timestamp) || !Number.isSafeInteger(packet.sequenceNumber) || packet.sequenceNumber < 0 || packet.sequenceNumber > 0xffff) {
      throw new TypeError('Invalid H.264 RTP header');
    }
    if (!packet.payload.length) { this.currentIncomplete = true; if (packet.marker) this.finishAccessUnit(); return; }
    if (this.timestamp !== undefined && packet.timestamp !== this.timestamp) {
      if (this.currentNals.length || this.fuNal) this.incompleteAccessUnits++;
      this.resetAccessUnit();
    }
    this.timestamp = packet.timestamp;
    if (this.expectedSequence !== undefined && packet.sequenceNumber !== this.expectedSequence) {
      const delta = (packet.sequenceNumber - this.expectedSequence + 0x10000) & 0xffff;
      this.lostPackets += delta > 0 && delta < 0x8000 ? delta : 1;
      this.currentIncomplete = true; this.fuNal = undefined; this.fuExpectedSequence = undefined;
    }
    this.expectedSequence = (packet.sequenceNumber + 1) & 0xffff;
    const type = packet.payload[0]! & 0x1f;
    if (type >= 1 && type <= 23) this.pushNal(packet.payload);
    else if (type === 24) this.pushStapA(packet.payload);
    else if (type === 28) this.pushFuA(packet);
    else this.currentIncomplete = true;
    if (packet.marker) this.finishAccessUnit();
  }

  finish(): H264AccessUnitSnapshot {
    if (this.currentNals.length || this.fuNal) this.incompleteAccessUnits++;
    this.resetAccessUnit();
    return { accessUnitCount: this.accessUnitDigests.length, incompleteAccessUnits: this.incompleteAccessUnits,
      lostPackets: this.lostPackets, accessUnitDigests: [...this.accessUnitDigests] };
  }

  private pushStapA(payload: Buffer): void {
    let offset = 1;
    while (offset < payload.length) {
      if (offset + 2 > payload.length) { this.currentIncomplete = true; return; }
      const size = payload.readUInt16BE(offset); offset += 2;
      if (!size || offset + size > payload.length) { this.currentIncomplete = true; return; }
      const nal = payload.subarray(offset, offset + size); const type = nal[0]! & 0x1f;
      if (type < 1 || type > 23) { this.currentIncomplete = true; return; }
      this.pushNal(nal); offset += size;
    }
  }

  private pushFuA(packet: H264RtpPacket): void {
    const payload = packet.payload;
    if (payload.length < 3) { this.currentIncomplete = true; this.fuNal = undefined; return; }
    const indicator = payload[0]!; const header = payload[1]!; const start = (header & 0x80) !== 0; const end = (header & 0x40) !== 0;
    if (start) {
      if (this.fuNal) this.currentIncomplete = true;
      this.fuNal = [(indicator & 0xe0) | (header & 0x1f), ...payload.subarray(2)];
      this.fuExpectedSequence = (packet.sequenceNumber + 1) & 0xffff;
    } else if (!this.fuNal || packet.sequenceNumber !== this.fuExpectedSequence) {
      this.currentIncomplete = true; this.fuNal = undefined; this.fuExpectedSequence = undefined;
    } else {
      this.fuNal.push(...payload.subarray(2)); this.fuExpectedSequence = (packet.sequenceNumber + 1) & 0xffff;
    }
    if (end && this.fuNal) { this.pushNal(Buffer.from(this.fuNal)); this.fuNal = undefined; this.fuExpectedSequence = undefined; }
  }

  private pushNal(nal: Buffer): void {
    if (this.currentBytes + nal.length > this.maxAccessUnitBytes) { this.currentIncomplete = true; return; }
    this.currentNals.push(Buffer.from(nal)); this.currentBytes += nal.length;
  }
  private finishAccessUnit(): void {
    if (this.fuNal) { this.currentIncomplete = true; this.fuNal = undefined; this.fuExpectedSequence = undefined; }
    if (this.currentIncomplete || !this.currentNals.length) this.incompleteAccessUnits++;
    else if (this.accessUnitDigests.length < this.maxAccessUnits) {
      const hash = createHash('sha256');
      for (const nal of this.currentNals) { const length = Buffer.alloc(4); length.writeUInt32BE(nal.length); hash.update(length); hash.update(nal); }
      this.accessUnitDigests.push(hash.digest('hex'));
    } else this.incompleteAccessUnits++;
    this.resetAccessUnit();
  }
  private resetAccessUnit(): void {
    this.currentNals = []; this.currentBytes = 0; this.fuNal = undefined; this.fuExpectedSequence = undefined;
    this.currentIncomplete = false; this.timestamp = undefined;
  }
}
