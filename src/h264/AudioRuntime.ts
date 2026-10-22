import { spawn, type ChildProcess } from 'node:child_process';
import { access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';
import { resolveCameraUiFfmpegPath } from '../hksv3/OpusRtpTranscoder.ts';
import type { H264VideoEncoder } from './VideoProcessing.ts';

export interface H264AudioRuntime { binary: string; opus: boolean; aacLc: boolean; aacEld: boolean;
  h264VideoToolbox?: boolean; h264VideoEncoder?: H264VideoEncoder }
export interface H264InputAudio { codec: string; sampleRate: number; channels: number }
const runtimes = new Map<string, Promise<H264AudioRuntime>>();
const probes = new Map<string, { expires: number; result: Promise<H264InputAudio> }>();
export const safeError = (error: unknown): Error => new Error(new SecretRedactor().text(error instanceof Error ? error.message : String(error)));
export function inputArgs(input: string): string[] {
  return /^rtsps?:/iu.test(input)
    ? ['-fflags', '+discardcorrupt+nobuffer', '-flags', 'low_delay', '-thread_queue_size', '1024', '-probesize', '1000000', '-analyzeduration', '1500000', '-rtsp_transport', 'tcp', '-i', input]
    : ['-i', input];
}
export async function capture(binary: string, args: string[], timeoutMs = 10_000): Promise<string> {
  return await new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let output = ''; let timedOut = false;
    const collect = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-128 * 1024); };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs); timer.unref();
    child.once('error', error => { clearTimeout(timer); reject(safeError(error)); });
    child.once('close', code => {
      clearTimeout(timer);
      if (timedOut || code !== 0) reject(safeError(new Error(`H264 audio inspection ${timedOut ? 'timed out' : `exited ${String(code)}`}: ${output.slice(-2000)}`)));
      else resolve(output);
    });
  });
}
export async function inspectH264AudioRuntime(binary?: string): Promise<H264AudioRuntime> {
  const resolved = binary ?? await resolveCameraUiFfmpegPath();
  let result = runtimes.get(resolved);
  if (!result) {
    result = (async () => {
      const encoders = await capture(resolved, ['-hide_banner', '-encoders']);
      const opus = /\blibopus\s/u.test(encoders), aacLc = /\baac\s/u.test(encoders);
      const h264VideoToolbox = /\bh264_videotoolbox\s/u.test(encoders);
      const candidates: H264VideoEncoder[] = [
        ...(h264VideoToolbox ? ['h264_videotoolbox' as const] : []),
        ...(/\blibx264\s/u.test(encoders) ? ['libx264' as const] : []),
      ];
      let h264VideoEncoder: H264VideoEncoder | undefined;
      for (const encoder of candidates) {
        try {
          await capture(resolved, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=1',
            '-frames:v', '1', '-vf', 'format=yuv420p', '-c:v', encoder, ...(encoder === 'libx264' ? ['-preset', 'ultrafast'] : ['-realtime', '1']),
            '-f', 'null', '-']);
          h264VideoEncoder = encoder; break;
        } catch { /* A listed encoder may be unusable on this host; try the next verified option. */ }
      }
      let aacEld = false;
      if (/\blibfdk_aac\s/u.test(encoders)) {
        // Verify actual 480-sample ELD encoding, rather than trusting the codec name.
        try { await capture(resolved, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono',
          '-t', '0.04', '-c:a', 'libfdk_aac', '-profile:a', 'aac_eld', '-frame_length', '480', '-flags:a', '+global_header', '-b:a', '48k', '-f', 'null', '-']); aacEld = true; }
        catch { /* Do not advertise an unusable fallback. */ }
      }
      if (!opus || !aacLc) throw new Error('H264 normalization requires FFmpeg libopus and AAC-LC encoders');
      return { binary: resolved, opus, aacLc, aacEld, h264VideoToolbox, h264VideoEncoder };
    })();
    runtimes.set(resolved, result); void result.catch(() => runtimes.delete(resolved));
  }
  return await result;
}
export async function probeH264Audio(input: string, binary: string): Promise<H264InputAudio> {
  const key = `${binary}\0${input}`, cached = probes.get(key);
  if (cached && cached.expires > Date.now()) return await cached.result;
  const result = (async () => {
    const probe = join(dirname(binary), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
    let hasProbe = false;
    try { await access(probe); hasProbe = true; } catch { /* Camera.UI may bundle FFmpeg alone. */ }
    if (hasProbe) {
      const output = await capture(probe, ['-v', 'error', ...inputArgs(input).slice(0, -2), '-show_streams', '-of', 'json', input]);
      const parsed = JSON.parse(output) as { streams?: Array<{ codec_type?: string; codec_name?: string; sample_rate?: string; channels?: number }> };
      const audio = parsed.streams?.find(stream => stream.codec_type === 'audio');
      if (parsed.streams?.find(stream => stream.codec_type === 'video')?.codec_name !== 'h264') throw new Error('H264 normalizer refuses a non-H264 video source');
      if (!audio?.codec_name || !(Number(audio.sample_rate) > 0) || !(audio.channels! > 0)) throw new Error('H264 source has no usable audio track');
      // A short decode verifies availability of the input decoder as well as its metadata.
      await capture(binary, ['-hide_banner', '-loglevel', 'error', ...inputArgs(input), '-map', '0:a:0', '-vn', '-t', '0.1', '-f', 'null', '-']);
      return { codec: audio.codec_name, sampleRate: Number(audio.sample_rate), channels: audio.channels! };
    }
    const output = await capture(binary, ['-hide_banner', '-loglevel', 'info', ...inputArgs(input), '-map', '0:a:0', '-vn', '-t', '0.1', '-f', 'null', '-']);
    const inputDescription = output.split('Output #')[0]!;
    const match = /Audio:\s*([^,\s]+)[^\n]*?,\s*(\d+) Hz,\s*([^,\n]+)/u.exec(inputDescription);
    if (!/Video:\s*h264\b/u.test(inputDescription)) throw new Error('H264 normalizer refuses a non-H264 video source');
    const layout = match?.[3]?.trim();
    const channels = layout === 'mono' ? 1 : layout === 'stereo' ? 2 : layout?.match(/^(\d+) channels/u)?.[1] ?? ({ '2.1': 3, '3.0': 3, '4.0': 4, 'quad': 4, '5.0': 5, '5.1': 6, '5.1(side)': 6, '7.1': 8 } as Record<string, number>)[layout ?? ''];
    if (!match || !(Number(channels) > 0)) throw new Error('H264 audio metadata is unavailable or channel layout is unsupported');
    return { codec: match[1]!, sampleRate: Number(match[2]), channels: Number(channels) };
  })();
  if (probes.size >= 32) probes.delete(probes.keys().next().value!);
  probes.set(key, { expires: Date.now() + 3_600_000, result });
  void result.catch(() => probes.delete(key));
  return await result;
}
export async function stopChild(child: ChildProcess | undefined, exited: Promise<void> | undefined): Promise<void> {
  if (!child || !exited) return;
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 1_500); timer.unref();
  try { await exited; } finally { clearTimeout(timer); }
}
