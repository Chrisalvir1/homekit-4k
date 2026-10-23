/** SDK event data only; labels belong to the detector and are not a fixed vocabulary. */
export interface DetectionMotionEvent {
  id?: string;
  state?: string;
  /** Camera.UI SDK deadline for this aggregate event, expressed as Unix milliseconds. */
  expectedEndTime?: number;
  types?: string[];
  triggers?: Array<{ type: string }>;
  det?: Array<{ label?: string }>;
  detections?: Array<{ label?: string }>;
  segments?: Array<{ detections?: Array<{ label?: string }>; attributes?: Array<{ type?: string; label?: string }> }>;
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

export function applyDetectionMotion(active: Set<string>, type: string, event: DetectionMotionEvent): boolean {
  // Terminal messages often omit detection details. Always release their event.
  if (type === 'end' || event.state === 'ended') {
    if (event.id) active.delete(event.id);
    else active.clear();
    return true;
  }
  // Audio-only events should not trigger visual motion unless visual cues exist
  const isAudioOnly = (event.types?.length && event.types.every(t => t === 'audio'))
    && (!event.triggers?.length || event.triggers.every(t => t.type === 'audio'))
    && (!event.det?.length && !event.detections?.length && !event.segments?.length);
  if (isAudioOnly) return false;

  const visualTriggers = new Set([
    'motion', 'line-crossing', 'occupancy', 'person', 'vehicle', 'animal', 'package', 'face',
    'car', 'truck', 'bus', 'motorcycle', 'bicycle', 'dog', 'cat', 'bird', 'pet', 'object',
    'detector', 'opencv', 'coreml', 'yolo', 'smart', 'custom',
  ]);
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

export function encodeContributingSensors(sensorUUIDs: string[]): Buffer {
  if (!sensorUUIDs.length) return Buffer.alloc(0);
  const parts: Buffer[] = [];
  for (const id of sensorUUIDs) {
    const raw = Buffer.from(id.replace(/-/g, ''), 'hex');
    if (raw.length === 16) {
      parts.push(Buffer.concat([Buffer.from([0x01, 0x10]), raw]));
    }
  }
  if (!parts.length) return Buffer.alloc(0);
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([0x01, body.length]), body]);
}

