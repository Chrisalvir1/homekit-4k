import { isVimtag } from '../vimtag/VimtagLights.ts';
import type { CameraDevice, DeviceStorage, JsonSchema } from '@camera.ui/sdk';
import type { AdminController } from '../admin/AdminController.ts';

function videoCompatibilityMessage(view: { videoMode?: string; videoCodec?: string; width?: number; height?: number; sourceWidth?: number; sourceHeight?: number } | undefined): string {
  const sourceWidth = view?.sourceWidth ?? view?.width;
  const sourceHeight = view?.sourceHeight ?? view?.height;
  if (!view?.videoCodec || !sourceWidth || !sourceHeight) {
    return 'La fuente todavía no tiene un códec y resolución confirmados. Camera.UI volverá a sondearla tras una reconexión; no se cambia el emparejamiento HomeKit.';
  }
  const size = `${sourceWidth}×${sourceHeight}`;
  if (view.videoMode === 'HKSV3_LOCAL_HEVC') {
    return `Detectado: ${view.videoCodec} ${size}. Plan activo: HEVC/H.265 en passthrough para Live y HKSV3; solo se normaliza el audio.`;
  }
  if (sourceWidth <= 1920 && sourceHeight <= 1080) {
    return `Detectado: ${view.videoCodec} ${size}. Plan activo: H.264 en passthrough para Live y HKSV; solo se normaliza el audio.`;
  }
  return `Detectado: ${view.videoCodec} ${size}. Plan activo: H.264 se convierte a 1920×1080 cuando Apple Home inicia Live/HKSV. Para conservar 2K/4K sin convertir vídeo, cambia la fuente a H.265/HEVC; al confirmarlo Camera.UI, el plugin reconstruirá automáticamente la ruta HKSV3 y conservará el emparejamiento.`;
}

/** Camera.UI's supported per-camera Hub form, including this camera's branded QR. */
export function cameraSettingsSchema(
  camera: CameraDevice,
  admin: AdminController,
  publish: (sourceId: string) => Promise<void>,
  getStorage: () => DeviceStorage | undefined = () => undefined,
  nativeFields: JsonSchema[] = [],
): JsonSchema[] {
  const sources = camera.sources.map(source => source._id);
  const selected = camera.streamSource?._id ?? sources[0] ?? '';

  const speakerFields: JsonSchema[] = isVimtag(camera) ? [
    {
      type: 'string', key: 'homekit4kSpeakerAlertAudioStatus', title: 'Audio del aviso',
      group: 'ALTAVOZ VIMTAG', readonly: true, store: false, description: 'Archivo que reproducirá el botón de Home Assistant.',
      onGet: async () => await admin.hasCustomSpeakerAlertAudio(camera.id) ? 'Grabación personalizada' : 'Alerta. Se ha detectado movimiento.',
    },
    {
      type: 'string', key: 'homekit4kSpeakerAlertAudio', title: 'Cambiar audio del aviso',
      group: 'ALTAVOZ VIMTAG', format: 'textarea', store: false, defaultValue: '', maxLength: 850_000,
      description: 'Pega la ruta absoluta del archivo en el servidor Camera.UI o pega el audio en Base64. Pulsa Importar audio para guardar hasta 30 segundos.',
    },
    {
      type: 'submit', key: 'homekit4kImportSpeakerAlertAudio', title: 'Importar audio',
      group: 'ALTAVOZ VIMTAG', description: 'Convierte y guarda el archivo para el botón de Home Assistant.',
      onClick: async (value?: Record<string, unknown> & { config?: Record<string, unknown> }) => {
        const input = (value?.config ?? value)?.homekit4kSpeakerAlertAudio;
        if (typeof input !== 'string' || !input.trim()) {
          return { toast: { type: 'warning', message: 'Indica la ruta del archivo o pega el audio en Base64.' } };
        }
        try {
          await admin.setSpeakerAlertAudio(camera.id, input);
          return { toast: { type: 'success', message: 'Audio del aviso actualizado.' } };
        } catch (error) {
          const message = error instanceof Error && !('code' in error) ? error.message : 'No se pudo abrir o guardar ese archivo.';
          return { toast: { type: 'error', message } };
        }
      },
    },
    {
      type: 'submit', key: 'homekit4kResetSpeakerAlertAudio', title: 'Restaurar frase predeterminada',
      group: 'ALTAVOZ VIMTAG', description: 'Vuelve a usar la frase incluida con el plugin.',
      onClick: async () => {
        await admin.setSpeakerAlertAudio(camera.id, '');
        return { toast: { type: 'success', message: 'Se restauró el audio predeterminado.' } };
      },
    },
  ] : [];

  return [
    ...speakerFields,
    ...nativeFields,
    {
      type: 'string',
      key: 'homekit4kVideoCompatibility',
      title: 'Plan de video HomeKit',
      group: 'HOMEKIT 4K',
      readonly: true,
      store: false,
      description: 'Muestra el códec y la resolución confirmados por Camera.UI, y la ruta que usará HomeKit cuando inicie una sesión.',
      onGet: async () => videoCompatibilityMessage((await admin.snapshot()).accessories.find(item => item.cameraId === camera.id)),
    },
    {
      type: 'string',
      key: 'homekit4kSource',
      title: 'Fuente de video',
      group: 'HOMEKIT 4K',
      enum: sources,
      enumLabels: Object.fromEntries(camera.sources.map(source => [source._id, source.name || source._id])),
      defaultValue: selected,
      store: true,
      description: 'Selecciona la fuente nativa de esta cámara. El plugin conserva el video comprimido y convierte únicamente el audio.',
      onSet: async (newSourceId: string) => {
        if (newSourceId && newSourceId !== selected) {
          await publish(newSourceId);
        }
      },
    },
    {
      type: 'string',
      key: 'homekit4kState',
      title: 'Estado de esta cámara',
      group: 'EMPAREJAMIENTO',
      readonly: true,
      store: false,
      description: 'Publicación, emparejamiento y estado en vivo de esta cámara en Apple Home.',
      onGet: async () => JSON.stringify((await admin.snapshot()).accessories.find(item => item.cameraId === camera.id) ??
        { cameraId: camera.id, published: false, paired: false, status: 'NOT_PUBLISHED' }, null, 2),
    },
    {
      type: 'string',
      key: 'homekit4kQr',
      title: 'QR HomeKit — by Chrisalvir',
      group: 'EMPAREJAMIENTO',
      format: 'image',
      readonly: true,
      store: false,
      description: 'Código QR independiente generado automáticamente para esta cámara con la etiqueta amarilla de HOMEKIT 4K. Escanéalo en la app Casa de Apple.',
      onGet: async () => admin.accessoryPairingQr(camera.id),
    },
    {
      type: 'string',
      key: 'homekit4kPin',
      title: 'Código manual de esta cámara',
      group: 'EMPAREJAMIENTO',
      readonly: true,
      store: false,
      description: 'Código manual independiente de 8 dígitos para enlazar en Apple Home si no se usa el QR.',
      onGet: async () => (await admin.accessoryPairing(camera.id))?.manualCode ?? '--- -- ---',
    },
    {
      type: 'submit',
      key: 'homekit4kRetryPublication',
      title: 'Reintentar sondeo y publicación',
      group: 'HOMEKIT 4K',
      description: 'Vuelve a detectar el códec y la resolución de la fuente seleccionada. Si el accesorio no está emparejado, genera un QR nuevo al publicarlo.',
      onClick: async () => {
        if (!selected) throw new Error('Esta cámara no tiene una fuente de video seleccionable.');
        const configuredSource = (await admin.snapshot()).accessories.find(item => item.cameraId === camera.id)?.sourceId;
        const sourceId = typeof configuredSource === 'string' && sources.includes(configuredSource) ? configuredSource : selected;
        admin.queueHomeKitPublication(camera.id, sourceId);
        return { toast: { type: 'success', message: 'Sondeo solicitado. Revisa el resultado en Estado de esta cámara.' } };
      },
    },
    {
      type: 'string',
      key: 'homekit4kDiagnosticMode',
      title: 'Detalle del log de esta cámara',
      group: 'LOGS Y DIAGNÓSTICO',
      enum: ['NORMAL', 'VERBOSE', 'TRACE'],
      enumLabels: { NORMAL: 'Normal', VERBOSE: 'Detallado', TRACE: 'Trazado (30 min)' },
      store: false,
      description: 'VERBOSE añade etapas internas. TRACE registra eventos de bajo nivel durante 30 minutos y vuelve al nivel anterior automáticamente.',
      onGet: async () => admin.diagnosticMode(camera.id),
      onSet: async value => admin.setDiagnosticMode(value as 'NORMAL' | 'VERBOSE' | 'TRACE', camera.id),
    },
    {
      type: 'string',
      key: 'homekit4kDiagnosticLogPreview',
      title: 'Eventos recientes en vivo',
      group: 'LOGS Y DIAGNÓSTICO',
      format: 'textarea',
      readonly: true,
      store: false,
      description: 'Muestra los últimos eventos de esta cámara al abrir o actualizar esta vista. Para observarlos al instante, activa TRACE y consulta la consola del plugin en Camera.UI.',
      onGet: async () => admin.diagnosticLog(camera.id, 100),
    },
    {
      type: 'button',
      key: 'homekit4kRefreshCameraLog',
      title: 'Actualizar eventos recientes',
      group: 'LOGS Y DIAGNÓSTICO',
      color: 'info',
      description: 'Actualiza la muestra visible sin cambiar el nivel de diagnóstico.',
      onSet: async () => getStorage()?.changeSchema('homekit4kDiagnosticLogPreview', {
        type: 'string', key: 'homekit4kDiagnosticLogPreview', title: 'Eventos recientes en vivo',
        group: 'LOGS Y DIAGNÓSTICO', format: 'textarea', readonly: true, store: false,
        defaultValue: admin.diagnosticLog(camera.id, 100),
        description: 'Últimos eventos de esta cámara. Pulsa Actualizar para renovar esta muestra; TRACE también se muestra al instante en la consola del plugin.',
        onGet: async () => admin.diagnosticLog(camera.id, 100),
      }),
    },
    {
      type: 'submit',
      key: 'homekit4kDownloadCameraLog',
      title: 'Descargar log de esta cámara (.log.txt)',
      group: 'LOGS Y DIAGNÓSTICO',
      description: 'Genera un archivo con hasta los últimos 10.000 eventos atribuidos a esta cámara.',
      onClick: async () => {
        const url = await admin.downloadDiagnosticLog(camera.id);
        await getStorage()?.changeSchema('homekit4kCameraLogDownloadUrl', {
          type: 'string', key: 'homekit4kCameraLogDownloadUrl', title: 'URL de la última descarga',
          group: 'LOGS Y DIAGNÓSTICO', format: 'textarea', readonly: true, store: false,
          defaultValue: url, description: 'URL temporal para abrir o copiar la descarga; vence en 10 minutos.',
          onGet: async () => admin.diagnosticLogDownloadUrl(camera.id),
        });
        return { toast: { type: 'success', message: `Descarga lista. Abre esta URL: ${url}` } };
      },
    },
    {
      type: 'string',
      key: 'homekit4kCameraLogDownloadUrl',
      title: 'URL de la última descarga',
      group: 'LOGS Y DIAGNÓSTICO',
      format: 'textarea',
      readonly: true,
      store: false,
      description: 'URL temporal para abrir o copiar la descarga; vence en 10 minutos.',
      onGet: async () => admin.diagnosticLogDownloadUrl(camera.id),
    },
    {
      type: 'submit',
      key: 'homekit4kUnlink',
      title: 'Restablecer vínculo y generar QR',
      group: 'EMPAREJAMIENTO',
      color: 'warn',
      description: 'Primero elimina esta cámara desde la app Casa de Apple. Después, este botón borra el vínculo local, vuelve a publicar el accesorio y genera un nuevo QR.',
      onClick: async () => {
        await admin.unlinkHomeKitCamera(camera.id);
        return { toast: { type: 'success', message: 'Accesorio republicado. El nuevo QR está disponible arriba.' } };
      },
    },
    {
      type: 'submit',
      key: 'homekit4kStop',
      title: 'Dejar de exportar esta cámara',
      group: 'HOMEKIT 4K',
      description: 'Detiene la publicación de este accesorio y conserva su identidad y emparejamiento.',
      onClick: async () => {
        await admin.disableHomeKitCamera(camera.id);
        return { toast: { type: 'success', message: 'Publicación detenida.' } };
      },
    },
  ];
}
