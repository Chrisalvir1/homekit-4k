import type { CameraDevice, JsonSchema } from '@camera.ui/sdk';
import type { AdminController } from '../admin/AdminController.ts';
import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';
import { brandedHomeKitPlaceholderQr } from '../accessories/CameraAccessoryManager.ts';

export interface CameraSettingsSchemaOptions {
  exportWaitMs?: number;
}

/** Camera.UI's supported per-camera Hub form, including this camera's branded QR. */
export function cameraSettingsSchema(
  camera: CameraDevice,
  admin: AdminController,
  publish: (sourceId: string) => Promise<void>,
  options?: CameraSettingsSchemaOptions,
): JsonSchema[] {
  const sources = camera.sources.map(source => source._id);
  const selected = camera.streamSource?._id ?? sources[0] ?? '';
  let pending = false;
  let activeJob: Promise<void> | undefined;
  let error: string | undefined;

  return [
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
    },
    {
      type: 'submit',
      key: 'homekit4kExport',
      title: 'Exportar esta cámara a Apple Home',
      group: 'HOMEKIT 4K',
      description: 'Publica un accesorio independiente para esta cámara. Detecta H.264 o HEVC desde la fuente; después aparece su QR y PIN. Si falla, muestra el error original.',
      onClick: async config => {
        if (!pending) {
          pending = true;
          error = undefined;
          const targetSource = typeof config.homekit4kSource === 'string' ? config.homekit4kSource : selected;
          activeJob = publish(targetSource)
            .catch(failure => {
              error = new SecretRedactor().text(failure instanceof Error ? failure.message : String(failure));
            })
            .finally(() => {
              pending = false;
              activeJob = undefined;
            });
        }
        if (activeJob) {
          const timeoutMs = options?.exportWaitMs ?? 15_000;
          await Promise.race([
            activeJob,
            new Promise(resolve => setTimeout(resolve, timeoutMs)),
          ]);
        }
        return {
          toast: {
            type: error ? 'error' : 'success',
            message: error
              ? `Error al exportar: ${error}`
              : '¡Cámara exportada a HomeKit! Escanea el código QR a continuación.',
          },
        };
      },
    },
    {
      type: 'string',
      key: 'homekit4kState',
      title: 'Estado de esta cámara',
      group: 'EMPAREJAMIENTO',
      readonly: true,
      store: false,
      description: 'Publicación, emparejamiento y error de esta cámara.',
      onGet: async () => JSON.stringify({ ...(await admin.snapshot()).accessories.find(item => item.cameraId === camera.id), pending, error }, null, 2),
    },
    {
      type: 'string',
      key: 'homekit4kQr',
      title: 'QR HomeKit — by Chrisalvir',
      group: 'EMPAREJAMIENTO',
      format: 'image',
      readonly: true,
      store: false,
      description: 'QR independiente de esta cámara con la etiqueta amarilla de HOMEKIT 4K. Se oculta al emparejar. Actualiza el panel después de publicar o quitarla de Apple Home.',
      onGet: async () => {
        if (pending) {
          return brandedHomeKitPlaceholderQr(
            'GENERANDO',
            [
              'Generando código QR...',
              'Publicando accesorio HomeKit independiente.',
              'Detectando códec de video y preparando transmisión.',
              'El código QR aparecerá en unos segundos.',
            ],
            'PUBLICANDO',
            camera.name || 'HOMEKIT 4K',
            'warn',
          );
        }
        return admin.accessoryPairingQr(camera.id);
      },
    },
    {
      type: 'string',
      key: 'homekit4kPin',
      title: 'Código manual de esta cámara',
      group: 'EMPAREJAMIENTO',
      readonly: true,
      store: false,
      description: 'Código manual independiente. Se oculta al emparejar.',
      onGet: async () => (await admin.accessoryPairing(camera.id))?.manualCode ?? '',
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
