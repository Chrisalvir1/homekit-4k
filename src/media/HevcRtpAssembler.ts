import { normalizeAccessUnit } from './AccessUnitDigest.ts';

export interface HevcRtpPacket { timestamp: number; sequenceNumber: number; marker: boolean; payload: Buffer }
export interface HevcAccessUnitSnapshot {
  accessUnitCount: number; incompleteAccessUnits: number; lostPackets: number; accessUnitDigests: string[];
  keyframeIndices: number[]; accessUnitNalTypes: number[][]; packetizationTypes: { single: number; aggregation: number; fragmentation: number };
}

/** Reconstructs only HEVC single NAL, AP (48), and FU (49) RTP packetization. */
export class HevcRtpAssembler {
  private timestamp: number | undefined;
  private expectedSequence: number | undefined;
  private currentNals: Buffer[] = [];
  private currentBytes = 0;
  private fuHeader: Buffer | undefined;
  private fuChunks: Buffer[] = [];
  private fuBytes = 0;
  private fuExpectedSequence: number | undefined;
  private currentIncomplete = false;
  private incompleteAccessUnits = 0;
  private lostPackets = 0;
  private readonly accessUnitDigests: string[] = [];
  private readonly keyframeIndices: number[] = [];
  private readonly accessUnitNalTypes: number[][] = [];
  private readonly packetizationTypes = { single: 0, aggregation: 0, fragmentation: 0 };
  constructor(private readonly maxAccessUnits = 4096, private readonly maxAccessUnitBytes = 8 * 1024 * 1024) {}

  push(packet: HevcRtpPacket): void {
    if (!Number.isSafeInteger(packet.timestamp) || !Number.isSafeInteger(packet.sequenceNumber) || packet.sequenceNumber < 0 || packet.sequenceNumber > 0xffff) {
      throw new TypeError('Invalid HEVC RTP header');
    }
    if (!packet.payload.length) { this.currentIncomplete = true; if (packet.marker) this.finishAccessUnit(); return; }
    if (this.timestamp !== undefined && packet.timestamp !== this.timestamp) {
      if (this.currentNals.length || this.fuHeader || this.currentIncomplete) this.incompleteAccessUnits++;
      this.resetAccessUnit();
    }
    this.timestamp = packet.timestamp;
    if (this.expectedSequence !== undefined && packet.sequenceNumber !== this.expectedSequence) {
      const delta = (packet.sequenceNumber - this.expectedSequence + 0x10000) & 0xffff;
      this.lostPackets += delta > 0 && delta < 0x8000 ? delta : 1;
      this.currentIncomplete = true; this.clearFu();
    }
    this.expectedSequence = (packet.sequenceNumber + 1) & 0xffff;
    if (packet.payload.length < 2 || (packet.payload[1]! & 0x07) === 0) {
      this.currentIncomplete = true;
    } else {
      const type = (packet.payload[0]! >> 1) & 0x3f;
      if (type <= 47) { this.packetizationTypes.single++; this.pushNal(packet.payload); }
      else if (type === 48) { this.packetizationTypes.aggregation++; this.pushAp(packet.payload); }
      else if (type === 49) { this.packetizationTypes.fragmentation++; this.pushFu(packet); }
      else this.currentIncomplete = true;
    }
    if (packet.marker) this.finishAccessUnit();
  }

  finish(): HevcAccessUnitSnapshot {
    if (this.currentNals.length || this.fuHeader || this.currentIncomplete) this.incompleteAccessUnits++;
    this.resetAccessUnit();
    return { accessUnitCount: this.accessUnitDigests.length, incompleteAccessUnits: this.incompleteAccessUnits,
      lostPackets: this.lostPackets, accessUnitDigests: [...this.accessUnitDigests], keyframeIndices: [...this.keyframeIndices],
      accessUnitNalTypes: this.accessUnitNalTypes.map(types => [...types]), packetizationTypes: { ...this.packetizationTypes } };
  }

  private pushAp(payload: Buffer): void {
    let offset = 2;
    if (payload.length <= offset) { this.currentIncomplete = true; return; }
    while (offset < payload.length) {
      if (offset + 2 > payload.length) { this.currentIncomplete = true; return; }
      const size = payload.readUInt16BE(offset); offset += 2;
      if (size < 2 || offset + size > payload.length) { this.currentIncomplete = true; return; }
      const nal = payload.subarray(offset, offset + size); const type = (nal[0]! >> 1) & 0x3f;
      if (type > 47 || (nal[1]! & 0x07) === 0) { this.currentIncomplete = true; return; }
      this.pushNal(nal); offset += size;
    }
  }

  private pushFu(packet: HevcRtpPacket): void {
    const payload = packet.payload;
    if (payload.length < 4) { this.currentIncomplete = true; this.clearFu(); return; }
    const fuHeader = payload[2]!; const start = (fuHeader & 0x80) !== 0; const end = (fuHeader & 0x40) !== 0;
    const type = fuHeader & 0x3f;
    if (type > 47 || (start && end)) { this.currentIncomplete = true; this.clearFu(); return; }
    if (start) {
      if (this.fuHeader) this.currentIncomplete = true;
      this.clearFu();
      const chunk = payload.subarray(3);
      if (this.currentBytes + chunk.length + 2 > this.maxAccessUnitBytes) { this.currentIncomplete = true; return; }
      this.fuHeader = Buffer.from([(payload[0]! & 0x81) | (type << 1), payload[1]!]);
      this.fuChunks = [Buffer.from(chunk)]; this.fuBytes = chunk.length;
      this.fuExpectedSequence = (packet.sequenceNumber + 1) & 0xffff;
    } else if (!this.fuHeader || packet.sequenceNumber !== this.fuExpectedSequence) {
      this.currentIncomplete = true; this.clearFu();
    } else {
      const chunk = payload.subarray(3);
      if (this.currentBytes + this.fuBytes + chunk.length + 2 > this.maxAccessUnitBytes) { this.currentIncomplete = true; this.clearFu(); return; }
      this.fuChunks.push(Buffer.from(chunk)); this.fuBytes += chunk.length; this.compactFuChunks();
      this.fuExpectedSequence = (packet.sequenceNumber + 1) & 0xffff;
    }
    if (end && this.fuHeader) {
      this.pushNal(Buffer.concat([this.fuHeader, ...this.fuChunks], this.fuBytes + 2), true); this.clearFu();
    }
  }

  private pushNal(nal: Buffer, takeOwnership = false): void {
    if (nal.length < 2 || (nal[0]! & 0x80) !== 0 || (nal[1]! & 0x07) === 0) { this.currentIncomplete = true; return; }
    if (this.currentBytes + nal.length > this.maxAccessUnitBytes) { this.currentIncomplete = true; return; }
    this.currentNals.push(takeOwnership ? nal : Buffer.from(nal)); this.currentBytes += nal.length;
  }
  private compactFuChunks(): void {
    if (this.fuChunks.length >= 256) this.fuChunks = [Buffer.concat(this.fuChunks, this.fuBytes)];
  }
  private finishAccessUnit(): void {
    if (this.fuHeader) { this.currentIncomplete = true; this.clearFu(); }
    if (this.currentIncomplete || !this.currentNals.length) this.incompleteAccessUnits++;
    else if (this.accessUnitDigests.length < this.maxAccessUnits) {
      const normalized = normalizeAccessUnit('hevc', this.currentNals);
      if (!normalized.hasVcl) this.incompleteAccessUnits++;
      else {
        if (normalized.keyframe) this.keyframeIndices.push(this.accessUnitDigests.length);
        this.accessUnitDigests.push(normalized.digest); this.accessUnitNalTypes.push(normalized.nalTypes);
      }
    } else this.incompleteAccessUnits++;
    this.resetAccessUnit();
  }
  private clearFu(): void { this.fuHeader = undefined; this.fuChunks = []; this.fuBytes = 0; this.fuExpectedSequence = undefined; }
  private resetAccessUnit(): void {
    this.currentNals = []; this.currentBytes = 0; this.clearFu(); this.currentIncomplete = false; this.timestamp = undefined;
  }
}
