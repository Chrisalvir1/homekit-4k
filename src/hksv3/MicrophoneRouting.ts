import type { RtpPacket } from 'werift';

/** Werift can discard Apple relay microphone packets whose SSRC/PT is not in SDP.
 * The official Camera.UI HomeKit adapter routes these RTP packets before the
 * default Werift SSRC table rejects them. This hook is limited to unknown
 * non-video RTP; known tracks and all video packets use Werift unchanged.
 */
export interface RtpRouterPort {
  routeRtp(packet: RtpPacket): void;
  ssrcTable: Record<string | number, unknown>;
}

export function installUnknownMicrophoneRoute(
  router: RtpRouterPort,
  videoPayloadType: number,
  onMicrophone: (packet: RtpPacket) => void,
  active: () => boolean,
): () => void {
  const original = router.routeRtp;
  const patched = function (packet: RtpPacket) {
    if (active() && packet.payload.length > 0 &&
      packet.header.payloadType !== videoPayloadType &&
      !Object.hasOwn(router.ssrcTable, packet.header.ssrc)) {
      onMicrophone(packet);
      return;
    }
    original.call(router, packet);
  };
  router.routeRtp = patched;
  return () => {
    if (router.routeRtp === patched) router.routeRtp = original;
  };
}

const PRIMARY_PROBE_PACKETS = 5;
const PROBE_PACKET_BUDGET = 15;
const MAX_PROBE_STREAMS = 15;
interface MicrophoneStreamStats {
  packets: number;
  bytes: number;
  sequenceNumber?: number;
  lastTimestamp?: number;
  timestampDelta?: number;
}

export interface MicrophoneSelection {
  primary: boolean;
  newlySelected: boolean;
  clockRate: number;
  ssrc?: number;
}

/** Apple's relay may transmit the microphone twice, once as voice and
 * once as a low-bitrate companion stream. Choose the larger stream after
 * sampling the received SSRCs; never mix their SFrame fragments.
 */
export class MicrophoneStreamSelector {
  private readonly streams = new Map<number, MicrophoneStreamStats>();
  private primary?: number;
  private probePackets = 0;
  private clockRate = 48_000;

  record(packet: RtpPacket): MicrophoneSelection {
    const { ssrc, timestamp, sequenceNumber } = packet.header;
    if (this.primary !== undefined) {
      return { primary: this.primary === ssrc, newlySelected: false, clockRate: this.clockRate, ssrc: this.primary };
    }
    let stats = this.streams.get(ssrc);
    if (!stats) {
      if (this.streams.size >= MAX_PROBE_STREAMS) {
        // Keep established streams and replace the oldest among the least sampled.
        const [weakest] = [...this.streams.entries()].reduce((best, next) =>
          next[1].packets < best[1].packets ? next : best);
        this.streams.delete(weakest);
      }
      stats = { packets: 0, bytes: 0 };
      this.streams.set(ssrc, stats);
    }
    const sequenceDelta = stats.sequenceNumber === undefined ? 1 : (sequenceNumber - stats.sequenceNumber) & 0xffff;
    if (sequenceDelta === 0 || sequenceDelta >= 0x8000) {
      return { primary: false, newlySelected: false, clockRate: this.clockRate };
    }
    if (stats.lastTimestamp !== undefined && stats.lastTimestamp !== timestamp && sequenceDelta === 1) {
      stats.timestampDelta = (timestamp - stats.lastTimestamp) >>> 0;
    }
    stats.sequenceNumber = sequenceNumber;
    stats.lastTimestamp = timestamp;
    stats.packets++;
    stats.bytes += packet.payload.length;
    this.probePackets++;

    let newlySelected = false;
    const candidates = [...this.streams.entries()].filter(([, candidate]) => candidate.packets >= PRIMARY_PROBE_PACKETS);
    const comparedStreams = candidates.length > 1 && candidates.length === this.streams.size;
    if (candidates.length && (comparedStreams || this.probePackets >= PROBE_PACKET_BUDGET)) {
      const selected = candidates.reduce((best, next) =>
        (next[1].bytes / next[1].packets > best[1].bytes / best[1].packets ? next : best));
      this.primary = selected[0];
      this.clockRate = clockRateFromDelta(selected[1].timestampDelta);
      newlySelected = true;
    }
    return { primary: this.primary === ssrc, newlySelected,
      clockRate: this.clockRate, ...(this.primary === undefined ? {} : { ssrc: this.primary }) };
  }

  reset(): void {
    this.streams.clear();
    this.probePackets = 0;
    this.primary = undefined;
    this.clockRate = 48_000;
  }
}

export function clockRateFromDelta(delta: number | undefined): number {
  switch (delta) {
    case 160: return 8_000;
    case 320: return 16_000;
    case 480: return 24_000;
    default: return 48_000;
  }
}
