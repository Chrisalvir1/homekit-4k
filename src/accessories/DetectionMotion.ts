/** SDK event data only; labels belong to the detector and are not a fixed vocabulary. */
export interface DetectionMotionEvent {
  id?: string;
  state?: string;
  types?: string[];
  triggers?: Array<{ type: string }>;
  det?: Array<{ label?: string }>;
  segments?: Array<{ detections?: Array<{ label?: string }> }>;
}

/** Diagnostic categories only. Never use these labels to filter SDK events. */
export function detectionCategories(event: DetectionMotionEvent): string[] {
  const labels = [...(event.types ?? []), ...(event.det ?? []).map(item => item.label),
    ...(event.segments?.flatMap(segment => segment.detections ?? []) ?? []).map(item => item.label)];
  const categories = new Set<string>();
  for (const label of labels) {
    const normalized = label?.toLowerCase();
    if (normalized === 'person') categories.add('person');
    else if (['vehicle', 'car', 'truck', 'bus', 'motorcycle', 'bicycle', 'train', 'boat'].includes(normalized ?? '')) categories.add('vehicle');
    else if (['animal', 'dog', 'cat', 'bird', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe'].includes(normalized ?? '')) categories.add('animal');
  }
  return [...categories].sort();
}

export function applyDetectionMotion(active: Set<string>, type: string, event: DetectionMotionEvent): boolean {
  // Terminal messages often omit detection details. Always release their event.
  if (type === 'end' || event.state === 'ended') {
    if (event.id) active.delete(event.id);
    else active.clear();
    return true;
  }
  const visualTriggers = new Set(['motion', 'line-crossing', 'occupancy', 'person', 'vehicle', 'animal', 'package', 'face']);
  const objects = [...(event.det ?? []), ...(event.segments?.flatMap(segment => segment.detections ?? []) ?? [])];
  const visual = objects.some(object => typeof object.label === 'string' && object.label.length > 0)
    || event.types?.some(value => visualTriggers.has(value))
    || event.triggers?.some(trigger => visualTriggers.has(trigger.type));
  // Legacy payloads without metadata preserve the previous motion-only behavior.
  const legacy = !event.types?.length && !event.triggers?.length && objects.length === 0;
  if (!visual && !legacy) return false;
  // All segments of one SDK event share its ID; updates must not create new events.
  active.add(event.id || 'unidentified-camera-event');
  return true;
}
