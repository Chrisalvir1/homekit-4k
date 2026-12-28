import { Buffer } from 'node:buffer';
/**
 * The longest plain packet a context protects or unprotects, one Ethernet payload. A reader that hands a context what it received holds the same bound,
 * and no packet the reader kept is too long for the context.
 */
export declare const PLAIN_PACKET_LIMIT = 1500;
/**
 * The length of an RTP packet's header: twelve octets, its CSRCs, and the extension its X bit announces, whose length word is read only when the packet holds
 * the extension's four-octet header.
 * @param packet - The RTP packet.
 * @returns The header's length, or `undefined` for a packet shorter than twelve octets or than the header it announces.
 */
export declare function rtpHeaderLength(packet: Buffer): number | undefined;
/**
 * The SRTP context of one session and direction. A context keeps one RTP index, its rollover counter and highest sequence number: it either protects one
 * stream's RTP packets or unprotects them, never both. Each stream a session sends takes a context of its own, which protects its RTP and SRTCP packets and
 * keeps the SRTCP index, and a context under the peer's master key and salt unprotects the RTP and SRTCP packets of a stream the session receives, keeping
 * a replay window over the RTP index and another over the SRTCP index, which is why each received stream takes one too.
 */
export declare class SRTPContext implements Disposable {
    private readonly rtpCipher;
    private readonly rtpSalt;
    private readonly rtcpCipher;
    private readonly rtcpSalt;
    private readonly rtpInner;
    private readonly rtpOuter;
    private readonly rtcpInner;
    private readonly rtcpOuter;
    private readonly iv;
    private readonly counters;
    private readonly roc;
    private highestSequence?;
    private rolloverCounter;
    private srtcpIndex;
    private disposed;
    private readonly rtpWindow;
    private readonly rtcpWindow;
    /**
     * Derives the session values of the RTP and SRTCP streams from the master key and salt.
     * @param masterKey - The 16-octet master key.
     * @param masterSalt - The 14-octet master salt.
     */
    constructor(masterKey: Buffer, masterSalt: Buffer);
    /**
     * Protects an RTP packet into `output`: its payload, padding included, encrypted and the authentication tag appended. A packet shorter than the header it
     * announces, or longer than 1500 octets, one Ethernet payload, is refused with a `RangeError`.
     * @param packet - The RTP packet.
     * @param output - The buffer the SRTP packet is written to, at least ten octets longer than the packet.
     * @returns The SRTP packet's length.
     */
    protect(packet: Buffer, output: Buffer): number;
    /**
     * Protects an RTCP packet into `output`: everything after its first eight octets encrypted, the E flag and the SRTCP index appended, then the tag. A
     * packet shorter than its header, or longer than 1500 octets, one Ethernet payload, is refused with a `RangeError`.
     * @param packet - The RTCP packet, a compound packet included.
     * @param output - The buffer the SRTCP packet is written to, at least fourteen octets longer than the packet.
     * @returns The SRTCP packet's length.
     */
    protectRTCP(packet: Buffer, output: Buffer): number;
    /**
     * Unprotects an SRTP packet into `output` (RFC 3711 3.3 and 3.3.2): the rollover counter is estimated from the highest index accepted, an index the replay
     * window has seen or one 64 or more behind the highest accepted is refused, the tag is checked over the packet and that counter, and the payload past the
     * header is decrypted, after which the index advances. A refused packet advances nothing. The output may be the packet's own buffer, which then holds the
     * RTP packet in place with the tag behind it, because the tag is read before the keystream runs.
     * @param packet - The SRTP packet.
     * @param output - The buffer the RTP packet is written to, at least as long as the packet less its ten-octet tag, the packet's own buffer among them.
     * @returns The RTP packet's length, or `undefined` for a packet too short to carry the header it announces and a tag, one whose RTP packet is longer than
     * 1500 octets, one whose tag fails, or a replay.
     */
    unprotect(packet: Buffer, output: Buffer): number | undefined;
    /**
     * Unprotects an SRTCP packet into `output` (RFC 3711 3.4 and 3.3.2): the tag is checked over the packet and its E flag and index, an index the replay
     * window has seen or one 64 or more behind the highest accepted is refused, and the packet is decrypted after its first eight octets when its E flag is
     * set and copied as it is when the flag is clear. A refused packet advances nothing.
     * @param packet - The SRTCP packet, a compound packet included.
     * @param output - The buffer the RTCP packet is written to, at least as long as the packet less its fourteen trailing octets.
     * @returns The RTCP packet's length, or `undefined` for a packet too short to carry a header, an index and a tag, one whose RTCP packet is longer than
     * 1500 octets, one whose tag fails, or a replay.
     */
    unprotectRTCP(packet: Buffer, output: Buffer): number | undefined;
    /**
     * Zeroes every key, salt, work buffer and replay window the context holds, after which the packet methods throw a `ReferenceError`; a second call does
     * nothing. Each keystream cipher keeps its key inside node:crypto until it is collected, which no call here can reach.
     */
    [Symbol.dispose](): void;
    private static cipherOf;
    private static padded;
    private static tag;
    private estimateRolloverCounter;
    private advance;
    private writeRTPIV;
    private writeRTCPIV;
    private assertLive;
}
