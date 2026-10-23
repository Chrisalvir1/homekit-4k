import { applyDetectionMotion, type DetectionMotionEvent } from '../accessories/DetectionMotion.ts';

/** Preserve the working 0.6.25 event semantics for every H.264 source. */
export function applyH264DetectionMotion(active: Set<string>, type: string, event: DetectionMotionEvent): boolean {
  return applyDetectionMotion(active, type, event);
}
