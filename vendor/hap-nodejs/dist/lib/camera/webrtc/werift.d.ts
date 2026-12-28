import type * as werift from 'werift';
/**
 * The werift exports the engine builds on.
 */
export type Werift = Pick<typeof werift, 'RTCPeerConnection' | 'RTCRtpCodecParameters' | 'RtpHeader' | 'RtpPacket' | 'useSdesMid' | 'useSdesRTPStreamId'>;
/**
 * Loads werift once for the process, the first call starting the load and every call answering the same promise. The function is not async: it hands
 * out that promise itself, whose handler is in place, and a caller that starts the load without awaiting it leaves no rejection unhandled.
 * @returns The promise of werift's exports, which rejects for every caller when the load fails.
 */
export declare function loadWerift(): Promise<Werift>;
