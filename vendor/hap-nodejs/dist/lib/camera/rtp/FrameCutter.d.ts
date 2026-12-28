import type { StreamTierMedium } from '../StreamingOptions.js';
import { Buffer } from 'node:buffer';
/**
 * The mask {@link parameterSetsIn} answers for a picture whose units hold each of HEVC's video, sequence and picture parameter sets, one bit a type, which
 * a viewer needs to decode a keyframe.
 */
export declare const HEVC_PARAMETER_SETS = 7;
/**
 * Whether a frame is well formed for its medium, whoever reads it: a video frame holds at least one unit, its lengths tile it exactly, and each unit is at
 * least as long as HEVC's NAL unit header, and an audio frame holds at least one octet. Whether an audio frame fits one packet is the cutter's own question,
 * asked at the cut.
 * @param medium - The frame's medium.
 * @param frame - The frame's bytes.
 * @returns Whether the frame is well formed.
 */
export declare function wellFormedFrame(medium: StreamTierMedium, frame: Buffer): boolean;
/**
 * The bits of HEVC's video, sequence and picture parameter sets a well-formed run of units holds, each unit read through its header, which reads whole as
 * {@link HEVC_PARAMETER_SETS}. The walk allocates nothing.
 * @param units - The units, each behind its four-octet length.
 * @returns The bits held.
 */
export declare function parameterSetsIn(units: Buffer): number;
/**
 * Whether a decoder can read a keyframe: its own units and its track's description hold between them each of HEVC's video, sequence and picture parameter
 * sets. The camera buffer's readiness, the recorder's declined sentence, the demand's warning of a stream and the keyframe lookup each read it, and its
 * walks allocate nothing.
 * @param keyframe - The keyframe's units, each behind its four-octet length.
 * @param parameterSets - The parameter sets its track's description carries, each behind its four-octet length.
 * @returns Whether a decoder can read the keyframe.
 */
export declare function decodable(keyframe: Buffer, parameterSets: Buffer): boolean;
/**
 * The units of HEVC's video, sequence and picture parameter sets a well-formed run of units holds, in their order, each behind its four-octet length, as a
 * keyframe carries them in band, which lets a recording's header take the sets a stream carries in its keyframes alone.
 * @param units - The units, each behind its four-octet length.
 * @returns The parameter set units, each behind its length, and no octets when the run holds none.
 */
export declare function parameterSetUnits(units: Buffer): Buffer;
/**
 * Cuts the frames of one medium of a tier's stream into RTP packets, which it leaves unnumbered, since each consumer numbers the packets it sends from a
 * start of its own. A caller checks a frame with {@link wellFormedFrame}, hands it to {@link cut} with its timestamp, which refuses an audio frame longer
 * than one payload, and calls {@link next} until it answers `undefined`, reading each packet before the next call, because every packet is made in the
 * same buffer.
 *
 * A video frame's units go out in their order: consecutive units that fit one payload together go in one aggregation packet, a unit that fits a payload
 * and shares it with no neighbor goes as a single NAL unit packet, and a unit larger than a payload is cut into fragmentation units, every one full but
 * the last. The marker is on the frame's last packet alone. An audio frame makes one packet, marked when its frame opens a run of times.
 */
export declare class FrameCutter {
    private readonly packet;
    private readonly maxPayload;
    private readonly video;
    private frame?;
    private timestamp;
    private opensRun;
    private offset;
    private unitHeader;
    private fragment;
    private unitEnd;
    /**
     * Makes a cutter over the buffer its packets are made in.
     * @param medium - The tier's medium: HEVC video or Opus audio.
     * @param packet - The buffer, as long as the largest packet the tier sends, header included.
     */
    constructor(medium: StreamTierMedium, packet: Buffer);
    /**
     * Starts cutting a well-formed frame, whose packets {@link next} then makes, and answers whether it can: an audio frame longer than one payload is refused,
     * and the cutter then holds no frame. A frame cut while another still has packets left replaces it.
     * @param frame - The frame's bytes, which the cutter reads until its last packet is made. A video frame is released at the call that answers its end.
     * @param timestamp - The frame's timestamp, kept whole by its caller and written modulo 2^32.
     * @param opensRun - Whether the frame opens a run of times, which marks an audio frame's packet (RFC 7587 4.1).
     * @returns Whether the cutter took the frame.
     */
    cut(frame: Buffer, timestamp: number, opensRun: boolean): boolean;
    /**
     * Counts the packets a well-formed frame cuts into, by cutting it in the cutter's buffer: the count follows the cut's own rules, an audio frame the
     * cut refuses making none. The cutter then holds no frame, which is why a caller counts a frame before it cuts one to send, never while a frame has packets left.
     * @param frame - The frame's bytes.
     * @returns The packets the frame cuts into.
     */
    count(frame: Buffer): number;
    /**
     * Makes the frame's next packet in the cutter's buffer.
     * @returns A view of the packet, valid until the next call, or `undefined` once the frame's last packet is made.
     */
    next(): Buffer | undefined;
    private aggregate;
    private nextFragment;
    private fits;
    private finish;
}
