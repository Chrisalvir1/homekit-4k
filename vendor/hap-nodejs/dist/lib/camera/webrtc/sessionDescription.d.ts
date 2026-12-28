import type { VideoStreamTier } from '../capabilities/streamTiers.js';
/**
 * What a description holds, counted: its audio and video sections, and its candidates by type, each counted once however many sections repeat it.
 */
export interface DescriptionShape {
    readonly audioSections: number;
    readonly candidates: Readonly<Record<string, number>>;
    readonly videoSections: number;
}
/**
 * Writes each video section's layer line with the restrictions of the tier it sends, in RFC 8851's form: the tier's width, height and frame rate, and its
 * bitrate in bits a second. A viewer is given each tier as a record of its own and picks among them by what each line states, which is why a line states exactly
 * the tier its section sends. Every other line is left as written.
 * @param sdp - The description, as werift wrote it.
 * @param tiers - Each layer's tier, by the layer's rid.
 * @returns The description with each layer line restricted.
 */
export declare function writeTierRestrictions(sdp: string, tiers: ReadonlyMap<string, VideoStreamTier>): string;
/**
 * Whether a candidate's host is one werift would look up by multicast DNS: a host that contains `.local` anywhere, in any case, since werift looks up
 * every host that contains it, and not only one that ends in it.
 * @param candidate - The candidate, as a description's line or as its own text.
 * @returns Whether its host contains `.local`.
 */
export declare function isMDNSCandidate(candidate: string): boolean;
/**
 * Leaves out of a description every candidate line whose host is an mDNS name, reading its lines as werift does, which means werift never sees one. The text keeps
 * the line ending it came with.
 * @param sdp - The description.
 * @returns The description without those lines, and how many it left out.
 */
export declare function dropMDNSCandidates(sdp: string): {
    dropped: number;
    sdp: string;
};
/**
 * Counts what a description holds, for a debug line that states the counts alone, reading its lines as werift does.
 * @param sdp - The description.
 * @returns Its sections by kind and its candidates by type.
 */
export declare function describeShape(sdp: string): DescriptionShape;
/**
 * The SSRCs a description gives to retransmission, the second of each `FID` source group, reading its lines as werift does.
 * @param sdp - The description.
 * @returns The SSRCs.
 */
export declare function retransmissionSSRCs(sdp: string): Set<number>;
