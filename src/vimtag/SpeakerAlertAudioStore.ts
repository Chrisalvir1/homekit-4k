import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { AtomicJsonStore } from '../persistence/AtomicJsonStore.ts';
import { resolveCameraUiFfmpegPath } from '../hksv3/OpusRtpTranscoder.ts';
import { splitAdtsFrames } from './VimtagRtdpClient.ts';

const maxFileBytes = 25_000_000;
const maxEncodedChars = 850_000;

export class SpeakerAlertAudioStore {
  private pendingWrite: Promise<void> = Promise.resolve();
  private readonly store: AtomicJsonStore<string>;

  constructor(storagePath: string, cameraId: string) {
    const id = createHash('sha256').update(cameraId).digest('hex');
    this.store = new AtomicJsonStore(join(storagePath, 'speaker-alerts', id + '.json'), () => '', value => {
      if (typeof value !== 'string' || value.length > maxEncodedChars) throw new Error('Invalid saved speaker audio');
      return value;
    });
  }

  async read(): Promise<Buffer | undefined> {
    const saved = await this.store.read();
    return saved ? Buffer.from(saved, 'base64') : undefined;
  }

  clear(): Promise<void> {
    return this.write(async () => { await this.store.update(() => ''); });
  }

  import(input: string): Promise<void> {
    return this.write(() => this.convert(input));
  }

  private write(task: () => Promise<void>): Promise<void> {
    const result = this.pendingWrite.then(task);
    this.pendingWrite = result.catch(() => undefined);
    return result;
  }

  private async convert(input: string): Promise<void> {
    const source = input.trim();
    let bytes: Buffer;
    if (isAbsolute(source)) {
      const file = await open(source, constants.O_RDONLY | constants.O_NONBLOCK);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size === 0 || stat.size > maxFileBytes) {
          throw new Error('Selecciona un archivo de audio de hasta 25 MB.');
        }
        const buffer = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < buffer.length) {
          const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
          if (!bytesRead) break;
          offset += bytesRead;
        }
        bytes = buffer.subarray(0, offset);
      } finally {
        await file.close();
      }
    } else {
      const encoded = source.replace(/^data:audio\/[^,;]+;base64,/iu, '').replace(/\s/gu, '');
      if (encoded.length > maxEncodedChars || !/^[a-z0-9+/]+={0,2}$/iu.test(encoded) || encoded.length % 4 !== 0) {
        throw new Error('Pega audio en Base64 o la ruta absoluta de un archivo en el servidor Camera.UI.');
      }
      bytes = Buffer.from(encoded, 'base64');
    }

    const audio = await normalizeSpeakerAudio(bytes);
    await this.store.update(() => audio.toString('base64'));
  }
}

export const maxSpeakerMediaBytes = 8 * 1024 * 1024;

export async function normalizeSpeakerAudio(bytes: Buffer, maxSeconds: 30 | 120 = 30): Promise<Buffer> {
  if (!bytes.length || bytes.length > maxFileBytes) throw new Error('Invalid speaker audio size');
  const ffmpeg = await resolveCameraUiFfmpegPath();
  const temporary = await mkdtemp(join(tmpdir(), 'homekit4k-speaker-'));
  try {
    // A seekable input is needed for recordings such as M4A with a trailing index.
    const inputPath = join(temporary, 'recording');
    await writeFile(inputPath, bytes, { mode: 0o600 });
    const audio = await new Promise<Buffer>((resolve, reject) => {
      execFile(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe',
        '-format_whitelist', 'aac,ac3,aiff,amr,ape,asf,au,caf,eac3,flac,matroska,webm,mov,mp3,ogg,w64,wav,wv',
        '-i', inputPath, '-map', '0:a:0', '-t', String(maxSeconds), '-ar', '16000', '-ac', '1', '-c:a', 'aac', '-profile:a', 'aac_low',
        '-b:a', '32k', '-f', 'adts', 'pipe:1'], { encoding: 'buffer', timeout: 12_000, maxBuffer: 650_000, windowsHide: true },
      (error, output) => {
        if (error || !splitAdtsFrames(output).frames.length) reject(new Error('Camera.UI no pudo leer una pista de audio de ese archivo.'));
        else resolve(output);
      });
    });
    return audio;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
