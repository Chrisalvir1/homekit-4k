export interface ErrorContext {
  code: string;
  component: string;
  stage: string;
  sessionId?: string;
  cameraId?: string;
  sourceId?: string;
  cause?: unknown;
}
export class HomeKit4KError extends Error {
  readonly context: Omit<ErrorContext, 'cause'>;
  constructor(message: string, context: ErrorContext) {
    super(message, { cause: context.cause });
    this.name = new.target.name;
    const { cause: _cause, ...metadata } = context;
    this.context = metadata;
  }
}
export class MediaError extends HomeKit4KError {}
export class AudioError extends MediaError {}
export class VideoError extends MediaError {}
export class RecordingError extends MediaError {}
export class TransportError extends HomeKit4KError {}
export class SourceUnavailableError extends HomeKit4KError {}
export class TimeoutError extends HomeKit4KError {}
export class ConfigurationError extends HomeKit4KError {}
