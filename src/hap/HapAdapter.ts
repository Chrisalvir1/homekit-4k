/** Core port only. No HAP library, services or pairing are loaded in Phase 1. */
export interface HapAdapter {
  readonly available: boolean;
  readonly capabilities: readonly string[];
  close(): Promise<void>;
}
export class UnavailableHapAdapter implements HapAdapter {
  readonly available = false;
  readonly capabilities: readonly string[] = [];
  async close(): Promise<void> {}
}
