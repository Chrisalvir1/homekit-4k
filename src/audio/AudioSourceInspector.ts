import type { ProbeStream } from '@camera.ui/sdk';
import type { AudioCodec, AudioSourceInspection } from './AudioTypes.ts';
export function audioCodec(value: string | undefined): AudioCodec {
  const codec = value?.toUpperCase().replaceAll(/[-_ .]/gu, '');
  if (['PCMA', 'G711A', 'PCMALAW'].includes(codec ?? '')) return 'PCMA';
  if (['PCMU', 'G711U', 'PCMMULAW'].includes(codec ?? '')) return 'PCMU';
  if (codec?.startsWith('AAC') || codec === 'MPEG4GENERIC') return 'AAC';
  if (codec === 'OPUS') return 'OPUS';
  if (codec === 'PCM' || codec?.startsWith('PCMS') || codec === 'L16') return 'PCM';
  return 'UNKNOWN';
}
export class AudioSourceInspector {
  inspect(sourceId: string, probe: Pick<ProbeStream, 'audio'> | undefined): AudioSourceInspection[] {
    if (!probe?.audio.length) return [{ sourceId, codec: 'UNKNOWN', provenance: 'PROBED', warnings: ['No audio track exposed; absence of a probe is not proof that audio is absent.'] }];
    return probe.audio.map(track => {
      const codec = audioCodec(track.codec); const p = track.properties;
      const clock = Number.isFinite(p.sampleRate) && p.sampleRate > 0 ? p.sampleRate : undefined;
      return { sourceId, codec, sampleRate: codec === 'OPUS' ? undefined : clock,
        rtpClockRate: clock, channels: p.channels > 0 ? p.channels : undefined,
        payloadType: p.payloadType, provenance: 'PROBED', warnings: codec === 'OPUS'
          ? ['Opus probe rate is the RTP clock; capture/decoder sample rate is not established by SDP.'] : [] };
    });
  }
}
