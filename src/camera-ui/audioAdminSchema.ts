import type { DeviceStorage, JsonSchema } from '@camera.ui/sdk';
import type { AdminController } from '../admin/AdminController.ts';
export function audioAdminSchema(admin: AdminController, storage: DeviceStorage, english: boolean): JsonSchema[] {
  const text = (es: string, en: string) => english ? en : es;
  const group = text('MOTOR DE AUDIO', 'AUDIO ENGINE');
  const read = (config: Record<string, unknown>, key: string) => typeof config[key] === 'string' ? (config[key] as string).trim() : '';
  return [
    { type: 'string', key: 'audioCameraId', group, title: text('Cámara sintética de audio', 'Synthetic audio camera'),
      description: text('ID exacto de HOMEKIT 4K LAB CAMERA. Solo esa cámara de laboratorio puede iniciar estas capturas.', 'Exact HOMEKIT 4K LAB CAMERA ID. Only this laboratory camera may start these captures.'), store: true, defaultValue: '' },
    { type: 'string', key: 'audioSourceId', group, title: text('Fuente sintética de audio', 'Synthetic audio source'),
      description: text('ID exacto de la fuente combinada de video y audio sintéticos. Usa Cargar cámara seleccionada para asignarla y consulta CÁMARAS.', 'Exact source ID for the combined synthetic video/audio source. Use Load selected camera to attach it and inspect CAMERAS.'), store: true, defaultValue: '' },
    { type: 'string', key: 'audioFixtureId', group, title: text('Señal de entrada', 'Input signal'),
      description: text('Selecciona el fixture que realmente está sirviendo el origen loopback. Se comprueban SHA, códec y canales antes de capturar.', 'Select the fixture actually served by loopback. SHA, codec and channels are checked before capture.'),
      enum: ['pcma-8k-mono', 'pcmu-8k-mono', 'opus-48k-mono', 'aac-48k-mono', 'pcm-8k-mono', 'pcm-16k-mono', 'pcm-48k-mono'], defaultValue: 'pcma-8k-mono', store: true },
    { type: 'string', key: 'audioLabTarget', group, title: text('Salida de audio del laboratorio', 'Laboratory audio output'),
      description: text('Live y grabación solicitan Opus a 48 kHz desde el audio de la fuente. Esta prueba mide el componente RTP y empaqueta una copia Ogg solo para análisis; no ejecuta HKSV, la grabación por eventos ni el contenedor de Apple.', 'Live and recording request 48 kHz Opus from the source audio. This test measures the RTP component and wraps a copy in Ogg for analysis only; it does not run HKSV, event recording, or Apple’s container.'),
      enum: ['LIVE_OPUS_COMPONENT', 'RECORDING_OPUS_COMPONENT'], enumLabels: { LIVE_OPUS_COMPONENT: text('Opus RTP — componente de live', 'Opus RTP — live component'), RECORDING_OPUS_COMPONENT: text('Opus RTP — componente de grabación', 'Opus RTP — recording component') }, defaultValue: 'LIVE_OPUS_COMPONENT', store: true },
    { type: 'string', key: 'audioVideoFixtureId', group, title: text('Video que acompaña la señal', 'Video accompanying the signal'),
      description: text('Elige el video sintético del origen. Sus unidades comprimidas se comparan con Fase 3 para detectar reencode accidental.', 'Select the source synthetic video. Compressed access units are compared with Phase 3 to detect accidental video reencoding.'),
      enum: ['h264-1080p', 'hevc-1080p'], defaultValue: 'h264-1080p', store: true },
    { type: 'string', key: 'audioLabDirectory', group, title: text('Carpeta local de fixtures de audio', 'Local audio fixture directory'),
      description: text('Carpeta .lab-artifacts/audio. Contiene únicamente señales sintéticas; los archivos temporales de salida se guardan allí para decodificación independiente y se eliminan al limpiar el laboratorio. La ruta se borra de los ajustes al enviar y no entra al diagnóstico.', 'The .lab-artifacts/audio directory contains synthetic signals only. Temporary outputs are written there for independent decoding and removed during laboratory cleanup. The path is cleared from settings on submit and excluded from diagnostics.'), store: true, defaultValue: '' },
    { type: 'submit', key: 'captureAudioLab', group, title: text('Capturar audio sintético y comprobar video', 'Capture synthetic audio and check video'),
      description: text('Encola unos cinco segundos de RTP/FMP4 en Camera.UI real. La señal/pitch queda pendiente de decodificación independiente; reloj correcto por sí solo no prueba ausencia de distorsión. Consulta MOTOR DE AUDIO para ver TODOS los intentos.', 'Queue about five seconds of real Camera.UI RTP/FMP4. Signal/pitch remains pending independent decoding; a valid clock alone does not prove undistorted audio. Inspect AUDIO ENGINE for ALL attempts.'),
      onClick: async (config: Record<string, unknown>) => {
        try {
          const target = read(config, 'audioLabTarget'); if (!['LIVE_OPUS_COMPONENT', 'RECORDING_OPUS_COMPONENT'].includes(target)) throw new Error(text('Salida de audio inválida', 'Invalid audio output'));
          const attempt = admin.startAudioLab(read(config, 'audioCameraId'), read(config, 'audioSourceId'), read(config, 'audioFixtureId'),
            read(config, 'audioVideoFixtureId'), target === 'RECORDING_OPUS_COMPONENT', read(config, 'audioLabDirectory'));
          return { toast: { type: 'success' as const, message: text(`Captura encolada: ${attempt}`, `Capture queued: ${attempt}`) } };
        } finally { await storage.setValue('audioLabDirectory', ''); }
      } },
  ];
}
