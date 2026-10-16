export interface RecordingAdapter {
  readonly available: boolean;
  close(): Promise<void>;
}
export class UnavailableRecordingAdapter implements RecordingAdapter {
  readonly available = false;
  async close(): Promise<void> {}
}
