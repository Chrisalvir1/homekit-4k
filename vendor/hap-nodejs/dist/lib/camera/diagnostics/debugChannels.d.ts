import type { Channel } from 'node:diagnostics_channel';
export declare const DEBUG_NAMES: readonly ["HAP-NodeJS:Camera:BufferRecorder", "HAP-NodeJS:Camera:CMAFRecording", "HAP-NodeJS:Camera:Controller", "HAP-NodeJS:Camera:Ingest", "HAP-NodeJS:Camera:MultiTier", "HAP-NodeJS:Camera:Recording", "HAP-NodeJS:Camera:RecordingManagement", "HAP-NodeJS:Camera:ServedRecording", "HAP-NodeJS:Camera:Tier", "HAP-NodeJS:Camera:WebRTC", "HAP-NodeJS:Camera:WebRTC:engine", "HAP-NodeJS:RecordingProvisioning"];
export type DebugName = typeof DEBUG_NAMES[number];
/**
 * A debug event, as a camera's reporter publishes it on its debug name's channel: its camera's accessory UUID, absent where the camera holds no accessory
 * yet, its kind, its sentence, and the values its sentence names under the names its call site holds them by. `accessoryUUID`, `kind` and `sentence` are
 * promised on every event, and every field of these events is promised too: `recording-ended` on `HAP-NodeJS:Camera:BufferRecorder` carries `dropped`,
 * `outcome`, `seconds`, `segments`, `sensorUUID`, `streamId` and `tierIds`, its `seconds` the length of the video in the segments it counts, the prebuffer
 * among them where the camera keeps one, and `reason`, the reason a hub named as it closed the recording, present only where a hub's close ended it,
 * and `clip-finalized` on `HAP-NodeJS:Camera:CMAFRecording` carries `clipID`, `seconds` and `segments`, its `seconds` the durations its media playlist
 * states for the segments it uploaded, summed. A sentence's wording is never a promise, and every other event's kind and details may change in any
 * release.
 */
export interface CameraDebugEvent {
    readonly accessoryUUID?: string;
    readonly kind: string;
    readonly sentence: string;
    readonly [detail: string]: unknown;
}
/**
 * The channel of one debug name.
 * @param name - The debug name.
 * @returns The channel named exactly as the debug name.
 */
export declare function debugChannel(name: DebugName): Channel;
/**
 * A value as a debug event's sentence shows it, the form the debug package's `%o` writes with its colors off: inspected, each line trimmed and the lines
 * joined by a space. An array long enough for inspect to break over several lines stays on one.
 * @param value - The value.
 * @returns The value's text.
 */
export declare function inspectInline(value: unknown): string;
/**
 * Attaches the printer of each debug name the DEBUG setting turns on and the process's registry does not yet hold. A channel's name is the process's, which is why the
 * registry, kept on `globalThis`, lets a second copy of the library loaded in the same process, or a second call, attach no second printer, and each line
 * prints once. A name joins the registry once and never leaves it, as its printer is never removed. Each printer hands the debug package the sentence as an
 * argument of `%s`, and a `%` in a sentence prints as itself.
 */
export declare function attachDebugPrinters(): void;
