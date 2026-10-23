import type { CameraDevice, JsonSchema } from '@camera.ui/sdk';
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
): JsonSchema[] {
  const sources = camera.sources.map(source => source._id);
  const selected = camera.streamSource?._id ?? sources[0] ?? '';

  return [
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
        await admin.enableHomeKitCamera(camera.id, selected);
        return { toast: { type: 'success', message: 'Accesorio publicado. Revisa el estado y el QR de HomeKit.' } };
      },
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
