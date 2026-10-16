import type { AudioSourceInspection, AudioTarget, AudioTranscodePlan } from './AudioTypes.ts';
export function audioTranscodePlan(input: AudioSourceInspection, output: AudioTarget): AudioTranscodePlan {
  const known = input.codec !== 'UNKNOWN' && !!input.channels && (input.codec === 'OPUS' || !!input.sampleRate);
  const same = input.codec === output.codec && input.channels === output.channels &&
    (input.codec === 'OPUS' ? input.rtpClockRate === output.rtpClockRate : input.sampleRate === output.sampleRate);
  return { input, output, decode: known && !same, resample: known && !same && input.sampleRate !== output.sampleRate,
    encode: known && !same, plannedProcessing: !known ? 'UNKNOWN' : same ? 'COPY_CANDIDATE' : 'TRANSCODE',
    video: 'KEEP_EXISTING_VIDEO_POLICY' };
}
