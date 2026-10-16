/** Only used with explicitly synthetic PCM fixtures, never microphone input. */
export class AudioSignalVerifier {
  toneHz(samples: Int16Array, sampleRate: number): number {
    let crossings = 0;
    for (let i = 1; i < samples.length; i++) if (samples[i - 1]! <= 0 && samples[i]! > 0) crossings++;
    return crossings * sampleRate / samples.length;
  }
  compare(reference: Int16Array, output: Int16Array, sampleRate: number) {
    if (sampleRate !== 8000 || reference.length < 24000 || output.length < 24000 || output.length > 128000) throw new Error('Signal verifier requires bounded 8 kHz synthetic PCM windows');
    const n = Math.min(output.length, 32000); let best = -1, offset = 0;
    const score = (lag: number) => { let xy = 0, xx = 0, yy = 0; for (let i = 0; i < n; i += 16) { const x = reference[(lag + i) % reference.length]!, y = output[i]!; xy += x * y; xx += x * x; yy += y * y; } return xy / Math.sqrt(xx * yy || 1); };
    for (let lag = 0; lag < reference.length; lag += 4) { const s = score(lag); if (s > best) { best = s; offset = lag; } }
    const coarse = offset;
    for (let lag = Math.max(0, coarse - 4); lag <= Math.min(reference.length - 1, coarse + 4); lag++) { const s = score(lag); if (s > best) { best = s; offset = lag; } }
    const frequencies = [0.25, 2.25].map((start, i) => {
      let begin = Math.round(start * sampleRate) - offset; while (begin < 0) begin += reference.length;
      const segment = output.subarray(begin, begin + 3200);
      const hz = segment.length === 3200 ? this.toneHz(segment, sampleRate) : undefined;
      return { expectedHz: i ? 880 : 440, observedHz: hz };
    });
    return { normalizedCorrelation: best, alignedSourceSample: offset, frequencies,
      signalPreserved: best >= 0.7 && frequencies.every(f => f.observedHz !== undefined && Math.abs(f.observedHz - f.expectedHz) / f.expectedHz < 0.03) };
  }
}
