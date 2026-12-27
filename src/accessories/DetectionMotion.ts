/** SDK event data only; labels belong to the detector and are not a fixed vocabulary. */
export interface DetectionMotionEvent {
  id?: string;
  state?: string;
  types?: string[];
  triggers?: Array<{ type: string; firstSeen?: number; lastSeen?: number; occurrences?: [number, number][] }>;
  det?: Array<{ label?: string }>;
  detections?: Array<{ label?: string }>;
  segmentIndex?: number;
  segments?: Array<{ firstSeen?: number; lastSeen?: number; detections?: Array<{ label?: string; moving?: boolean; maxCount?: number }>; attributes?: Array<{ type?: string; label?: string }> }>;
  labels?: string[];
  label?: string;
}

/** Diagnostic categories only. Never use these labels to filter SDK events. */
export function detectionCategories(event: DetectionMotionEvent): string[] {
  const labels = [
    ...(event.labels ?? []),
    ...(event.label ? [event.label] : []),
    ...(event.types ?? []),
    ...(event.det ?? []).map(item => item.label),
    ...(event.detections ?? []).map(item => item.label),
    ...(event.segments?.flatMap(segment => [
      ...(segment.detections ?? []).map(d => d.label),
      ...(segment.attributes ?? []).map(a => a.label || a.type),
    ]) ?? []),
  ];
  const categories = new Set<string>();
  for (const label of labels) {
    const normalized = label?.toLowerCase();
    if (!normalized) continue;
    if (normalized === 'person' || normalized === 'human') categories.add('person');
    else if (['vehicle', 'car', 'truck', 'bus', 'motorcycle', 'bicycle', 'train', 'boat', 'van', 'suv'].includes(normalized)) categories.add('vehicle');
    else if (['animal', 'dog', 'cat', 'bird', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'pet'].includes(normalized)) categories.add('animal');
    else if (['package', 'box', 'parcel'].includes(normalized)) categories.add('package');
  }
  return [...categories].sort();
}

const visualTriggers = new Set([
  'motion', 'line-crossing', 'occupancy', 'person', 'vehicle', 'animal', 'package', 'face',
  'car', 'truck', 'bus', 'motorcycle', 'bicycle', 'dog', 'cat', 'bird', 'pet', 'object',
  'detector', 'opencv', 'coreml', 'yolo', 'smart', 'custom',
]);

export function applyDetectionMotion(active: Set<string>, type: string, event: DetectionMotionEvent): boolean {
  // Terminal messages (and segment-end on long-lived aggregate events) release motion.
  if (type === 'end' || type === 'segment-end' || event.state === 'ended') {
    if (event.id) active.delete(event.id);
    else active.clear();
    return true;
  }
  // Audio-only events should not trigger visual motion unless visual cues exist
  const isAudioOnly = (event.types?.length && event.types.every(t => t === 'audio'))
    && (!event.triggers?.length || event.triggers.every(t => t.type === 'audio'))
    && (!event.det?.length && !event.detections?.length && !event.segments?.length);
  if (isAudioOnly) return false;

  const objects = [
    ...(event.det ?? []),
    ...(event.detections ?? []),
    ...(event.segments?.flatMap(segment => [
      ...(segment.detections ?? []),
      ...(segment.attributes ?? []).map(a => ({ label: a.label || a.type })),
    ]) ?? []),
  ];
  const visual = objects.some(object => typeof object.label === 'string' && object.label.length > 0)
    || event.types?.some(value => visualTriggers.has(value.toLowerCase()))
    || event.triggers?.some(trigger => visualTriggers.has(trigger.type.toLowerCase()))
    || !!event.label
    || (event.labels?.length ?? 0) > 0;

  // Legacy payloads without metadata preserve the previous motion-only behavior.
  const legacy = !event.types?.length && !event.triggers?.length && objects.length === 0;
  if (!visual && !legacy) return false;

  // All segments of one SDK event share its ID; updates must not create new events.
  active.add(event.id || 'unidentified-camera-event');
  return true;
}

export function isVisualTriggerType(type: string | undefined): boolean {
  return typeof type === 'string' && visualTriggers.has(type.toLowerCase());
}

export function latestTriggerOccurrenceStart(occurrences: [number, number][] | undefined): number | undefined {
  let latest: number | undefined;
  for (const pair of occurrences ?? []) {
    const start = pair?.[0];
    if (typeof start === 'number' && Number.isFinite(start)) {
      latest = latest === undefined ? start : Math.max(latest, start);
    }
  }
  return latest;
}

export function maxVisualEventTimestamp(event: DetectionMotionEvent): number | undefined {
  let latest: number | undefined;
  const consider = (value: number | undefined) => {
    if (value !== undefined && Number.isFinite(value)) {
      latest = latest === undefined ? value : Math.max(latest, value);
    }
  };
  for (const segment of event.segments ?? []) {
    consider(segment.lastSeen);
    consider(segment.firstSeen);
  }
  for (const trigger of event.triggers ?? []) {
    if (!isVisualTriggerType(trigger.type)) continue;
    consider(trigger.lastSeen);
    consider(trigger.firstSeen);
    for (const pair of trigger.occurrences ?? []) {
      consider(pair?.[0]);
      consider(pair?.[1]);
    }
  }
  return latest;
}

/** The SDK can keep one aggregate ID across many separate bursts of motion. */
export function freshVisualCue(event: DetectionMotionEvent, after: number, previousSeen: number): {
  reason?: 'segment' | 'occurrence' | 'resumed-trigger'; lastSeen: number;
} {
  let lastSeen = previousSeen;
  let reason: 'segment' | 'occurrence' | 'resumed-trigger' | undefined;
  for (const trigger of event.triggers ?? []) {
    if (!isVisualTriggerType(trigger.type)) continue;
    const last = trigger.lastSeen;
    if (last !== undefined && Number.isFinite(last)) lastSeen = Math.max(lastSeen, last);
    // A continuously advancing end time is not another occurrence; take the max
    // occurrence start so out-of-order arrays do not hide a newer burst.
    const latestOccurrence = latestTriggerOccurrenceStart(trigger.occurrences);
    const start = trigger.occurrences?.length ? latestOccurrence : trigger.firstSeen;
    if (start !== undefined && Number.isFinite(start) && start > after) reason = 'occurrence';
    else if (!trigger.occurrences?.length && last !== undefined && Number.isFinite(last) &&
      last > after && last - previousSeen >= 3_000) reason ??= 'resumed-trigger';
  }
  if (event.segments?.some(s => s.firstSeen !== undefined && Number.isFinite(s.firstSeen) && s.firstSeen > after &&
    (s.detections?.length || s.attributes?.length))) reason = 'segment';
  return { reason, lastSeen };
}

/**
 * Tristate movement observation across segment detections:
 * - `true`: at least one detection explicitly reports `moving: true`
 * - `false`: at least one detection explicitly reports `moving: false` (and none `true`)
 * - `undefined`: no detection carries an explicit boolean `moving` field
 */
export function observeMovingState(event: DetectionMotionEvent): boolean | undefined {
  let sawExplicitFalse = false;
  for (const segment of event.segments ?? []) {
    for (const detection of segment.detections ?? []) {
      if (detection.moving === true) return true;
      if (detection.moving === false) sawExplicitFalse = true;
    }
  }
  return sawExplicitFalse ? false : undefined;
}

/** True when any segment detection explicitly reports active movement (`moving: true`). */
export function hasMovingDetection(event: DetectionMotionEvent): boolean {
  return observeMovingState(event) === true;
}

/** Compact signature of segment index, per-label counts, and attribute count so newly classified objects wake stale events. */
export function detectionSegmentSignature(event: DetectionMotionEvent): string {
  const counts = new Map<string, number>();
  let attrCount = 0;
  for (const segment of event.segments ?? []) {
    for (const det of segment.detections ?? []) {
      const label = det.label?.toLowerCase();
      if (!label) continue;
      counts.set(label, Math.max(counts.get(label) ?? 0, det.maxCount ?? 1));
    }
    attrCount += segment.attributes?.length ?? 0;
  }
  const summary = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${k}:${v}`).join(',');
  return attrCount > 0 ? `${event.segmentIndex ?? ''}|${summary}|attr:${attrCount}` : `${event.segmentIndex ?? ''}|${summary}`;
}
