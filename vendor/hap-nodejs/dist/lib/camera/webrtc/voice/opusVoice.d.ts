import type { Buffer } from 'node:buffer';
/**
 * The RTP clock of every Opus stream, 48,000 a second whatever the codec codes at (RFC 7587 4.1), in ticks a millisecond.
 */
export declare const OPUS_TICKS_PER_MILLISECOND = 48;
/**
 * An Opus packet's duration, its frames, each a view of the packet's own octets, and whether the packet says voice.
 */
export interface OpusVoice {
    /**
     * How long the packet lasts in 48 kHz units, its frame count times the frame time its configuration states.
     */
    readonly duration: number;
    readonly frames: readonly Buffer[];
    readonly voice: boolean;
}
/**
 * Reads an Opus packet's duration, its frames and whether it says voice. Its duration is its frame count times the frame time its configuration states,
 * a frame of no octets counting as a frame. A frame of fewer than two octets says nothing. A longer frame of a configuration that carries the speech layer
 * says voice when one of its voice activity flags is set, and one of the transform layer alone when its silence flag is clear. A packet says voice when one
 * of its frames does.
 * @param packet - The Opus packet, its table-of-contents octet first.
 * @returns The packet's duration, frames and whether it says voice, or no duration, no frames and no voice for a packet whose packing runs past its end.
 */
export declare function readOpusVoice(packet: Buffer): OpusVoice;
