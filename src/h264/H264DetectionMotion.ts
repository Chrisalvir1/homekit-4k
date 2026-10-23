import type { DetectionMotionEvent } from '../accessories/DetectionMotion.ts';

/** Match Camera.UI HomeKit 1.3.4: labels alone are not motion sensor edges. */
export function applyH264DetectionMotion(active: Set<string>, type: string, event: DetectionMotionEvent): boolean {
  if (type === 'end' || event.state === 'ended') { active.clear(); return true; }
  if (!event.types?.includes('motion')) return false;
  active.add('camera-ui-motion');
  return true;
}
