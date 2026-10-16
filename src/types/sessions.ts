export type SessionMode = 'LIVE_CLASSIC' | 'LIVE_MULTI_TIER' | 'LIVE_WEBRTC' | 'HKSV_RECORDING' | 'TALKBACK';
export type Protocol = 'RTP' | 'SRTP' | 'WEBRTC' | 'SFRAME' | 'FMP4' | 'CMAF';
export interface SessionContext {
  cameraId: string;
  sourceId: string;
  sessionId: string;
  sessionGeneration: number;
  mode: SessionMode;
  protocol: Protocol;
  startTime: string;
}
