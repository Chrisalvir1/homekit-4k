import { randomBytes } from 'node:crypto';
import { RtpHeader, RtpPacket } from 'werift';

export type SFrameVideoCodec = 'H264' | 'HEVC';
export interface SFrameAccessUnit { data: Buffer; timestamp: number }

/** Converts RFC 6184 / RFC 7798 RTP NAL packets into length-prefixed access units,
 * the byte representation consumed by the HKSV3 SFrame video cryptor. */
export class VideoAccessUnitAssembler {
  private timestamp: number | undefined;
  private nals: Buffer[] = [];
  private fragments: Buffer[] | undefined;
  constructor(private readonly codec: SFrameVideoCodec) {}

  push(packet: RtpPacket): SFrameAccessUnit | undefined {
    if (packet.payload.length === 0) return undefined;
    if (this.timestamp !== undefined && packet.header.timestamp !== this.timestamp) this.reset();
    this.timestamp = packet.header.timestamp;
    if (this.codec === 'H264') this.addH264(packet.payload); else this.addHevc(packet.payload);
    if (!packet.header.marker) return undefined;
    const chunks: Buffer[] = [];
    for (const nal of this.nals) { const length = Buffer.alloc(4); length.writeUInt32BE(nal.length); chunks.push(length, nal); }
    const result = chunks.length ? { data: Buffer.concat(chunks), timestamp: packet.header.timestamp } : undefined;
    this.reset();
    return result;
  }

  reset(): void { this.timestamp = undefined; this.nals = []; this.fragments = undefined; }

  private addH264(payload: Buffer): void {
    const type = payload[0]! & 0x1f;
    if (type >= 1 && type <= 23) this.nals.push(Buffer.from(payload));
    else if (type === 24) this.aggregate(payload, 1);
    else if (type === 28 && payload.length >= 2) {
      const fu = payload[1]!;
      this.fragment(payload.subarray(2), Buffer.from([(payload[0]! & 0xe0) | (fu & 0x1f)]), fu);
    }
  }

  private addHevc(payload: Buffer): void {
    if (payload.length < 2) return;
    const type = (payload[0]! >> 1) & 0x3f;
    if (type <= 47) this.nals.push(Buffer.from(payload));
    else if (type === 48) this.aggregate(payload, 2);
    else if (type === 49 && payload.length >= 3) {
      const fu = payload[2]!;
      this.fragment(payload.subarray(3), Buffer.from([(payload[0]! & 0x81) | ((fu & 0x3f) << 1), payload[1]!]), fu);
    }
  }

  private aggregate(payload: Buffer, start: number): void {
    let offset = start;
    while (offset + 2 <= payload.length) {
      const length = payload.readUInt16BE(offset); offset += 2;
      if (length === 0 || offset + length > payload.length) { this.reset(); return; }
      this.nals.push(Buffer.from(payload.subarray(offset, offset + length))); offset += length;
    }
    if (offset !== payload.length) this.reset();
  }

  private fragment(data: Buffer, nalHeader: Buffer, fu: number): void {
    if (fu & 0x80) this.fragments = [nalHeader, Buffer.from(data)];
    else if (this.fragments) this.fragments.push(Buffer.from(data));
    else return;
    if (fu & 0x40) { this.nals.push(Buffer.concat(this.fragments)); this.fragments = undefined; }
  }
}

/** Wraps complete encrypted SFrame payloads in the RTP SFrame payload format. */
export class SFrameRtpPacketizer {
  private sequence = randomBytes(2).readUInt16BE(0);
  constructor(private readonly options: { ssrc: number; payloadType: number; maxPayload?: number }) {
    if (!Number.isInteger(options.ssrc) || options.ssrc < 0 || options.ssrc > 0xffff_ffff) throw new RangeError('SSRC must be uint32');
    if (!Number.isInteger(options.payloadType) || options.payloadType < 0 || options.payloadType > 127) throw new RangeError('RTP payload type must be 0..127');
  }
  packetize(ciphertext: Buffer, timestamp: number, marker = true): RtpPacket[] {
    const max = this.options.maxPayload ?? 1200;
    if (!Number.isInteger(max) || max < 64 || max > 65_507) throw new RangeError('Invalid SFrame RTP MTU');
    const fragmentBytes = max - 1;
    const packets: RtpPacket[] = [];
    for (let offset = 0; offset < ciphertext.length; offset += fragmentBytes) {
      const end = Math.min(ciphertext.length, offset + fragmentBytes);
      const descriptor = (offset === 0 ? 0x80 : 0) | (end === ciphertext.length ? 0x40 : 0);
      const header = new RtpHeader({ version: 2, marker: marker && end === ciphertext.length, payloadType: this.options.payloadType,
        sequenceNumber: this.sequence, timestamp: timestamp >>> 0, ssrc: this.options.ssrc });
      this.sequence = (this.sequence + 1) & 0xffff;
      packets.push(new RtpPacket(header, Buffer.concat([Buffer.from([descriptor]), ciphertext.subarray(offset, end)])));
    }
    return packets;
  }
}

/** Reassembles SFrame RTP fragments. Invalid/incomplete frames are discarded. */
export class SFrameRtpDepacketizer {
  private fragments: Buffer[] = [];
  private timestamp?: number;
  private sequence?: number;

  push(packet: RtpPacket): Buffer | undefined {
    if (!packet.payload.length) { this.reset(); return undefined; }
    const { timestamp, sequenceNumber } = packet.header;
    const descriptor = packet.payload[0]!;
    if (timestamp === this.timestamp && sequenceNumber === this.sequence) return undefined;
    if (descriptor & 0x80) this.reset();
    else if (this.sequence === undefined || timestamp !== this.timestamp ||
      sequenceNumber !== ((this.sequence + 1) & 0xffff)) {
      this.reset();
      return undefined;
    }
    this.timestamp = timestamp;
    this.sequence = sequenceNumber;
    this.fragments.push(Buffer.from(packet.payload.subarray(1)));
    if (!(descriptor & 0x40)) return undefined;
    const output = Buffer.concat(this.fragments);
    this.reset();
    return output.length ? output : undefined;
  }

  reset(): void {
    this.fragments = [];
    this.timestamp = undefined;
    this.sequence = undefined;
  }
}
