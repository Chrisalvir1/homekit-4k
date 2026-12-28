import type { RtpHeader, RtpPacket } from 'werift';
import type { CameraReporter } from '../../diagnostics/CameraReporter.js';
import type { SessionTalkback } from '../../session/SessionTalkback.js';
import type { WebRTCStreamingOptions } from '../../WebRTCStreamManagement.js';
import type { SFrameStreamKeys } from '../sframe.js';
import type { Werift } from '../werift.js';
import type { ReceiveKeys } from './ReceiveKeys.js';
import { SinkHeader } from './SinkHeader.js';
/**
 * Which of a viewer's voice streams a session plays, as the WebRTC streaming's `voice` names its values: `'automatic'` the better stream whenever it
 * keeps pace with the dependable one, and `'dependable'` the dependable stream alone.
 */
export type ViewerVoiceSetting = NonNullable<WebRTCStreamingOptions['voice']>;
/**
 * A voice stream's place among a viewer's: the dependable stream, which carries the talk in every session that has any, or the better stream, which
 * carries a wider band when it carries the talk at all.
 */
export type VoicePlace = 'better' | 'dependable';
/**
 * What one kind of a viewer's voice stream is: the payload type it arrives on, which no SDP section names, and its place.
 */
export interface VoiceKind {
    readonly payloadType: number;
    readonly place: VoicePlace;
}
/**
 * A viewer's dependable voice stream: Opus coded at 16 kHz in packets of 20 milliseconds, on payload type 119.
 */
export declare const DEPENDABLE_VOICE: VoiceKind;
/**
 * A viewer's better voice stream: Opus coded at 24 kHz in packets of 40 milliseconds, on payload type 97.
 */
export declare const BETTER_VOICE: VoiceKind;
/**
 * How far the dependable stream runs past the better stream before the better stream is read as behind, in milliseconds of the viewer's clock: a
 * dependable packet whose end is this or more past the latest of the better stream's end, a standing mark and the dependable stream's last resume reads it
 * so. A single lost better packet falls short of it, and a better stream that stopped with its viewer is given this long to come back at a resume.
 */
export declare const LAG_BOUND = 160;
/**
 * How far a better packet's end may be behind the dependable stream's end and still keep pace, in milliseconds of the viewer's clock.
 */
export declare const KEEPING_PACE_BOUND = 120;
/**
 * How long the better stream keeps pace before it takes the talk back once it has been read as behind, in milliseconds of the viewer's clock. A better
 * stream that keeps cutting out leaves its lag unwritten once and then stays off the sink. Until the better stream marks where it takes the talk, a
 * drop-out of LAG_BOUND or more and a stop in sending each count it again, and a single lost packet does not. A mark that stands is kept across either.
 */
export declare const STAY_DOWN_BOUND = 1000;
/**
 * The voice setting a session plays, checked once for the engine's constructor. A bad setting in the camera's block is refused at the controller's
 * construction, which builds the engine.
 * @param voice - The setting, or `undefined` for the default.
 * @returns The setting, `'automatic'` by default.
 * @throws TypeError for a setting that is neither value.
 */
export declare function viewerVoiceSetting(voice?: ViewerVoiceSetting): ViewerVoiceSetting;
/**
 * What a session's voice reader is made from: the session's store of receive keys, the audio tier's payload type, the session's identifier, the way a
 * viewer's talkback is made, the session's voice setting, and the werift exports the packets it writes are built from.
 */
export interface ViewerVoiceOptions {
    /**
     * The session's store of the receive keys a hub writes.
     */
    readonly keys: ReceiveKeys;
    /**
     * The audio tier's payload type, which every packet written carries.
     */
    readonly payloadType: number;
    /**
     * The reporter the session was made under, which the reader's debug events go through.
     */
    readonly reporter: CameraReporter;
    /**
     * The session's identifier, which the debug events name.
     */
    readonly sessionIdentifier: string;
    /**
     * Whether the camera's Speaker is muted, read as it stands at each packet that names a viewer. A muted Speaker has every viewer's packet dropped before
     * it is opened or counted, and a viewer's sink already started stays started, written nothing until the Speaker is unmuted.
     */
    readonly speakerMuted: () => boolean;
    /**
     * Makes a new talkback for a viewer, from the key ID its packets are sealed under, which every packet written for that viewer goes through.
     */
    readonly talkback: (keyId: bigint) => SessionTalkback;
    /**
     * Which of a viewer's voice streams the session plays.
     */
    readonly voice: ViewerVoiceSetting;
    /**
     * The werift exports the packets written are built from.
     */
    readonly werift: Pick<Werift, 'RtpHeader' | 'RtpPacket'>;
}
/**
 * The keys one stream opens under, with the last counter opened under them.
 */
export interface OpenedKeys {
    counter: bigint;
    readonly keys: SFrameStreamKeys;
}
/**
 * One voice stream a viewer sends, tracked by its SSRC from its first packet that opens: its kind, the keys it opens under with the last counter opened
 * under them, where it stands on its viewer's clock, and the sequence number of its last opened packet, which the step of its next is taken from.
 */
export declare class VoiceStream {
    /**
     * The stream's kind, which its first packet's payload type names.
     */
    readonly kind: VoiceKind;
    /**
     * The stream's SSRC, which keys it.
     */
    readonly ssrc: number;
    /**
     * The keys the stream opens under, derived under its viewer's key and its own SSRC, with the last counter opened under them, or `undefined` once that key
     * is zeroed, which means its next packet opens from a first count.
     */
    opened?: OpenedKeys;
    /**
     * Where the stream's last opened packet ends on its viewer's clock: that packet's timestamp plus its duration, modulo 2^32. Until its first packet is
     * clocked it is where the stream starts from.
     */
    end: number;
    /**
     * How far the stream's last opened packet started past the end of the one before it, in 48 kHz units: none for a packet that starts where the last ended,
     * the span not sent, or lost, for one that starts later, and less than none for one that starts before it. A stream's first packet is read against where
     * the stream starts from, and it has none unless its stream takes another's place.
     */
    gap: number;
    /**
     * The timestamp at which the stream last resumed: its first packet's, or that of its last packet whose timestamp was not its packet before's end.
     */
    resumedAt: number;
    /**
     * The sequence number of the stream's last opened packet.
     */
    sequenceNumber: number;
    /**
     * Tracks a stream from its first packet that opens, which is where it resumed.
     * @param kind - The stream's kind.
     * @param header - The packet's header.
     * @param opened - The keys the packet opened under, with its counter.
     * @param end - Where the stream starts from on its viewer's clock, which its first packet's gap is read against: the end of the stream it takes the place
     * of, and by default the packet's own timestamp.
     */
    constructor(kind: VoiceKind, header: RtpHeader, opened: OpenedKeys, end?: number);
    /**
     * Moves the stream on to an opened packet on its viewer's clock: a packet whose timestamp is not the stream's end, after a stop in sending or a loss, is
     * where the stream resumed, its distance past that end is the stream's gap, and the packet's end is the stream's.
     * @param header - The packet's header.
     * @param duration - The packet's duration in 48 kHz units.
     */
    clock(header: RtpHeader, duration: number): void;
    /**
     * Zeroes and drops the keys the stream opens under.
     */
    zero(): void;
}
/**
 * One viewer of a session, the key ID its packets are sealed under, beside the session's reader: its streams by their place, its talkback, the place of
 * the stream that plays once its sink starts, the mark the better stream takes the talk from, the hold the better stream is held down from, and the
 * header its sink is written under.
 */
export declare class Viewer {
    /**
     * The key ID the viewer's packets are sealed under, which keys it.
     */
    readonly keyId: bigint;
    /**
     * The viewer's streams by their place, each tracked from its first packet that opens.
     */
    readonly streams: {
        better?: VoiceStream;
        dependable?: VoiceStream;
    };
    /**
     * The viewer's talkback, which every packet written for the viewer goes through.
     */
    readonly talkback: SessionTalkback;
    /**
     * The header the viewer's sink is written under, from its first packet.
     */
    readonly header: SinkHeader;
    /**
     * The place of the stream that plays, from the packet that starts the viewer's sink.
     */
    playing?: VoicePlace;
    /**
     * The timestamp the better stream takes the talk from, while the dependable stream plays and waits for it.
     */
    mark?: number;
    /**
     * The timestamp the better stream is held down from, once a dependable packet has read it as behind and until it takes the talk back.
     */
    hold?: number;
    /**
     * Follows a viewer from its first packet that opens.
     * @param keyId - The key ID the viewer's packets are sealed under.
     * @param talkback - The viewer's talkback.
     * @param header - The header the viewer's sink is written under, which has written nothing.
     */
    constructor(keyId: bigint, talkback: SessionTalkback, header: SinkHeader);
    /**
     * Zeroes and drops the keys each of the viewer's streams opens under.
     */
    zero(): void;
}
/**
 * A session's reader of its viewers' voices, handed every RTP packet a transport of the session receives. A voice packet is one on a voice stream's
 * payload type, the better stream's read under `'automatic'` alone, whose payload holds one SFrame ciphertext whole and whose SSRC the applied remote
 * description gives to no retransmission. It opens under keys derived from the receive key its header names and its own SSRC, once for a stream, and a
 * packet whose key the store does not hold, whose counter does not pass its stream's last or which does not open is dropped and counted, and nothing is
 * held for a key that comes later.
 *
 * A viewer is the key ID its packets are sealed under, followed, with a talkback of its own, from its first packet that opens. Viewers share no sink
 * and a plugin decides who is heard. The reader follows every viewer whose key the session's store holds, the store's bound being the bound on viewers.
 * A viewer's sink starts at its first opened packet that says voice, whose stream then plays, and every opened packet of the stream that plays is
 * written, whatever it says. No pause is read, no arrival time and no voice flag after the one that starts a sink: every rule reads the viewer's own
 * clock, the timestamps both its streams count in 48 kHz units from one origin, where a stream's end is its last packet's timestamp plus that packet's
 * duration and a packet that does not start at its stream's end is where that stream resumed. A stream on a new SSRC that takes another's place starts
 * from that stream's end.
 *
 * With the dependable stream playing, a better packet whose end is less than KEEPING_PACE_BOUND behind the dependable stream's end marks where the better
 * stream takes the talk: that packet's end, stepped on by whole packets of its length to the dependable stream's end or past it, which is why every change falls on
 * a packet's boundary and nothing is written twice. Dependable packets that end at or before the mark are written, and the better stream's first packet at
 * or past it plays. A dependable packet whose end is LAG_BOUND or more past the latest of the better stream's end, a standing mark and the dependable stream's last
 * resume reads the better stream as behind: the dependable stream plays from that packet, a standing mark is dropped, and the better stream is held down
 * from that packet's end. Held down, the better stream marks only once its end is STAY_DOWN_BOUND past the hold, which a better packet that comes
 * LAG_BOUND or more after its stream's end moves on to itself: until it marks, a drop-out and a stop in sending count the bound again and a single lost
 * packet does not. A mark that stands is kept across a drop-out and a stop, and only a dependable packet that reads the better stream as behind drops it.
 * No timer runs and no packet is held.
 *
 * Each packet written is werift's packet, its header written by the reader and its payload the opened Opus packet untouched: the audio tier's payload type,
 * the SSRC of the viewer's first played packet, a sequence number that starts at that packet's own and runs on by the playing stream's own steps and by
 * one at each change of stream, and a timestamp on the viewer's own clock, which is why a moment not written stays a gap of its true length.
 */
export declare class ViewerVoice implements Disposable {
    private readonly keys;
    private readonly payloadType;
    private readonly reporter;
    private readonly sessionIdentifier;
    private readonly speakerMuted;
    private readonly talkback;
    private readonly voice;
    private readonly werift;
    private readonly viewers;
    private retransmissions;
    private readonly counts;
    /**
     * Makes a session's voice reader, following no viewer.
     * @param options - The reader's options.
     */
    constructor(options: ViewerVoiceOptions);
    /**
     * Takes the SSRCs the applied remote description gives to retransmission, none of whose packets is read as voice from then on.
     * @param ssrcs - The SSRCs.
     */
    setRetransmissions(ssrcs: ReadonlySet<number>): void;
    /**
     * Reads one RTP packet a transport of the session received. A packet of a viewer whose talkback is closed, declined or ended, and every viewer's packet
     * while the camera's Speaker is muted, is neither opened nor counted, read from the key ID its SFrame header names before any cryptography. A muted
     * packet starts no sink and moves no stream's counter or clock.
     * @param packet - The packet, as werift parsed it.
     */
    take(packet: RtpPacket): void;
    /**
     * Takes the key IDs whose keys the store zeroed. Each viewer's keys derived under one are zeroed with their counters, and a key written again under it opens
     * from a first count. A viewer whose key ID the store no longer holds has left: its talkback is ended, its failed-writes problem raised and the viewer
     * dropped, while a viewer whose key was replaced under its ID stays with its sink.
     * @param keyIds - The key IDs.
     */
    forget(keyIds: readonly bigint[]): void;
    /**
     * Raises the failed-writes problem of each viewer it still holds, zeroes every key it derived and states what it read. It ends no talkback, since each
     * talkback's end, which releases what its talker registered, stands on the session's stack above the reader and has run by then.
     */
    [Symbol.dispose](): void;
    private kindOf;
    private open;
    private follow;
    private plays;
    private readBetter;
    private readDependable;
    private sayChange;
    private write;
}
