import type { RtpPacket } from 'werift';
import type { CameraReporter } from '../../diagnostics/CameraReporter.js';
import type { SessionTalkback } from '../../session/SessionTalkback.js';
import type { Werift } from '../werift.js';
/**
 * What a plain session's voice reader is made from: the audio tier's payload type, the session's reporter and identifier, the engine's reader of the
 * Speaker's mute, the view's one talkback, and the werift exports the packets it writes are built from.
 */
export interface PlainVoiceOptions {
    /**
     * The audio tier's payload type, which a voice packet arrives on and every packet written carries.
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
     * Whether the camera's Speaker is muted, read as it stands at each voice packet. A muted Speaker has every packet dropped before it is read, and a sink
     * already started stays started, written nothing until the Speaker is unmuted.
     */
    readonly speakerMuted: () => boolean;
    /**
     * The view's one talkback, which every packet written goes through and which starts the sink at its first.
     */
    readonly talkback: SessionTalkback;
    /**
     * The werift exports the packets written are built from.
     */
    readonly werift: Pick<Werift, 'RtpHeader' | 'RtpPacket'>;
}
/**
 * A plain session's reader of its viewer's voice, handed every RTP packet a transport of the session receives. A voice packet is one on the audio tier's
 * payload type, whatever its SSRC, and nothing of the answer's text is read: the reader follows the stream of the first such packet by its SSRC, and a
 * packet under another SSRC takes that stream's place. A packet is dropped before it is read once the view's talkback is closed, declined or ended, and
 * while the camera's Speaker is muted. Before the sink starts, a packet that says no voice starts nothing and is written nowhere; the first that says
 * voice starts the view's one talkback and is written, and every packet after it is written whatever it says. No timer runs and no packet is held.
 */
export declare class PlainVoice implements Disposable {
    private readonly header;
    private readonly payloadType;
    private readonly reporter;
    private readonly sessionIdentifier;
    private readonly speakerMuted;
    private readonly talkback;
    private readonly counts;
    private stream?;
    private started;
    /**
     * Makes a plain session's voice reader, following no stream.
     * @param options - The reader's options.
     */
    constructor(options: PlainVoiceOptions);
    /**
     * Reads one RTP packet a transport of the session received. A packet of another payload type is nothing, and a voice packet is dropped before it is read
     * once the view's talkback is closed, declined or ended, and while the camera's Speaker is muted: a dropped packet starts no sink and moves no stream's
     * sequence number. A packet read on a new SSRC takes the followed stream's place, its stream made with that packet's own sequence number as its last, and
     * each packet read moves its stream's sequence number on to its own.
     * @param packet - The packet, as werift parsed it.
     */
    take(packet: RtpPacket): void;
    /**
     * Raises the talkback's failed-writes problem and states what the reader read. It ends no talkback, since the talkback's end, which releases what its
     * talker registered, stands on the session's stack above the reader and has run by then.
     */
    [Symbol.dispose](): void;
    private write;
}
