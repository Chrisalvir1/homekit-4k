import type {
  WebRTCStreamingDelegate, WebRTCProvideAnswerRequest, WebRTCReofferRequest,
  WebRTCUpdateSessionRequest, WebRTCSolicitOfferRequest,
} from '@homebridge/hap-nodejs';
import type { CameraDeviceSource } from '@camera.ui/sdk';
import type { VimtagTalkUrlProvider } from '../vimtag/VimtagSpeaker.ts';
import { WebRtcSecureVideoSession, type WebRtcSessionOptions } from './WebRtcSecureVideoSession.ts';

export interface WebRtcSessionPort {
  createOffer(): Promise<{ sdpOffer: string; candidates: Array<{ candidate: string; sdpMid?: string; sdpMLineIndex?: number }>; sframe?: { kid: bigint; key: Buffer } }>;
  applyAnswer(sdp: string, candidates?: readonly { candidate: string; sdpMid?: string; sdpMLineIndex?: number }[]): Promise<void>;
  applyReoffer(sdp: string): Promise<{ sdpAnswer: string; sframe?: { kid: bigint; key: Buffer } }>;
  updateReceiveKeys(keys: WebRTCUpdateSessionRequest['receiveKeysToAdd'], kids: readonly bigint[]): void;
  close(): Promise<void>;
}
export type WebRtcSessionFactory = (source: CameraDeviceSource, report: (stage: string, error?: Error, details?: Record<string, unknown>) => void,
  options?: WebRtcSessionOptions) => WebRtcSessionPort;

/** WebRTC signaling adapter connected by the per-camera HAP SecureVideoController. */
export class HapWebRtcDelegate implements WebRTCStreamingDelegate {
  private readonly sessions = new Map<string, WebRtcSessionPort>();
  private closed = false;
  constructor(private readonly source: CameraDeviceSource, private readonly maxSessions = 6,
    private readonly report: (stage: string, error: Error | undefined, sessionId: string, details?: Record<string, unknown>) => void = () => undefined,
    private readonly factory: WebRtcSessionFactory = (source, report, options) => new WebRtcSecureVideoSession(source, report, options),
    private readonly defaultTier?: { width: number; height: number; frameRate: number; peakBitrate: number },
    private readonly audioTranscoderFactory?: WebRtcSessionOptions['audioTranscoderFactory'],
    private readonly backchannelAvailable?: boolean,
    private readonly vimtagTalkUrlProvider?: VimtagTalkUrlProvider,
    private readonly acquireSpeakerForTalk?: NonNullable<VimtagTalkUrlProvider['acquire']>) {
    if (!Number.isSafeInteger(maxSessions) || maxSessions < 1 || maxSessions > 16) throw new RangeError('Invalid WebRTC session limit');
  }

  async handleSolicitOffer(request: WebRTCSolicitOfferRequest) {
    let created: WebRtcSessionPort | undefined;
    try {
      this.assertOpen();
      this.report('solicit-offer', undefined, request.sessionIdentifier);
      if (!request.sessionIdentifier || this.sessions.has(request.sessionIdentifier)) throw new Error('Duplicate WebRTC session identifier');
      if (this.sessions.size >= this.maxSessions) throw new Error('WebRTC session capacity reached');
      const session = this.factory(this.source, (stage, error, details) => this.report(stage, error, request.sessionIdentifier, details),
        { sframeEnabled: true, tier: this.defaultTier, audioTranscoderFactory: this.audioTranscoderFactory,
          backchannelAvailable: this.backchannelAvailable, vimtagTalkUrlProvider: this.vimtagTalkUrlProvider,
          acquireSpeakerForTalk: this.acquireSpeakerForTalk, onClosed: () => {
            if (this.sessions.get(request.sessionIdentifier) === session) this.sessions.delete(request.sessionIdentifier);
          } });
      this.sessions.set(request.sessionIdentifier, session);
      created = session;
      const offer = await session.createOffer();
      if (this.sessions.get(request.sessionIdentifier) !== session) throw new Error('WebRTC session closed while creating its offer');
      return { sessionIdentifier: request.sessionIdentifier, sdpOffer: offer.sdpOffer, candidates: offer.candidates,
        ...(offer.sframe ? { sframe: offer.sframe } : {}), status: 0 as const };
    } catch (error) {
      if (created && this.sessions.get(request.sessionIdentifier) === created) await this.handleEndSession(request.sessionIdentifier);
      const failure = asError(error);
      this.report('solicit-offer-failed', failure, request.sessionIdentifier);
      throw failure;
    }
  }

  async handleProvideAnswer(request: WebRTCProvideAnswerRequest): Promise<void> {
    this.report('provide-answer', undefined, request.sessionIdentifier);
    try { await this.get(request.sessionIdentifier).applyAnswer(request.sdpAnswer, request.candidates); }
    catch (error) { const failure = asError(error); this.report('provide-answer-failed', failure, request.sessionIdentifier); throw failure; }
  }

  async handleReoffer(request: WebRTCReofferRequest) {
    const answer = await this.get(request.sessionIdentifier).applyReoffer(request.sdpOffer);
    return { sessionIdentifier: request.sessionIdentifier, ...answer, status: 0 as const };
  }

  async handleUpdateSession(request: WebRTCUpdateSessionRequest): Promise<void> {
    this.get(request.sessionIdentifier).updateReceiveKeys(request.receiveKeysToAdd, request.receiveKIDsToRemove);
  }

  async handleEndSession(sessionIdentifier: string): Promise<void> {
    this.report('end-session', undefined, sessionIdentifier);
    const session = this.sessions.get(sessionIdentifier);
    if (!session) return;
    this.sessions.delete(sessionIdentifier);
    await session.close();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const results = await Promise.allSettled([...this.sessions.keys()].map(id => this.handleEndSession(id)));
    for (const result of results) if (result.status === 'rejected') this.report('session-cleanup', asError(result.reason), '');
  }

  get activeSessionIds(): readonly string[] { return [...this.sessions.keys()]; }
  private get(id: string): WebRtcSessionPort { this.assertOpen(); const session = this.sessions.get(id);
    if (!session) throw new Error('Unknown WebRTC session'); return session; }
  private assertOpen(): void { if (this.closed) throw new Error('HAP WebRTC delegate is closed'); }
}

function asError(error: unknown): Error { return error instanceof Error ? error : new Error(String(error)); }
