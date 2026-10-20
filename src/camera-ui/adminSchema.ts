import type { DeviceStorage, JsonSchema } from '@camera.ui/sdk';
import type { AdminController } from '../admin/AdminController.ts';
import type { Diagnostics } from '../diagnostics/Diagnostics.ts';
import { ConfigurationError } from '../errors/errors.ts';
export function adminSchema(admin: AdminController, diagnostics: Diagnostics, storage: DeviceStorage): JsonSchema[] {
  const language = storage.values.adminLanguage === 'EN' ? 'EN' : 'ES';
  const fields: JsonSchema[] = [
    { type: 'string', key: 'adminLanguage', title: language === 'EN' ? 'Language' : 'Idioma',
      group: language === 'EN' ? 'PREFERENCES' : 'PREFERENCIAS',
      description: language === 'EN'
        ? 'Choose the language for HOMEKIT 4K settings. Save and reopen the panel to apply it.'
        : 'Elige el idioma de los ajustes de HOMEKIT 4K. Guarda y vuelve a abrir el panel para aplicarlo.',
      enum: ['ES', 'EN'], enumLabels: { ES: 'Español', EN: 'English' }, defaultValue: 'ES', store: true },
  ];
  fields.push(
    { type: 'string', key: 'ptzCameraId', title: language === 'EN' ? 'Camera.UI camera ID for PTZ' : 'ID de cámara Camera.UI para PTZ',
      group: 'PTZ', store: true, defaultValue: '',
      description: language === 'EN' ? 'Enter the exact assigned camera ID to inspect its PTZ capabilities and patrol state.'
        : 'Escribe el ID exacto de la cámara asignada para consultar sus capacidades PTZ y el estado de patrulla.' },
    { type: 'string', key: 'homeKitPtzUiBlocker', title: language === 'EN' ? 'PTZ live-view interface status' : 'Estado de interfaz PTZ con video en vivo',
      group: 'PTZ', readonly: true, store: false,
      description: language === 'EN'
        ? 'This Admin SDK cannot render the required live player. Position editing and manual movement stay unavailable here until Camera.UI provides an officially supported live-view extension.'
        : 'Este SDK del Admin no puede mostrar el reproductor en vivo requerido. La edición de posiciones y el movimiento manual permanecen deshabilitados aquí hasta que Camera.UI ofrezca una extensión oficial de video en vivo.',
      onGet: async () => 'BLOCKED_BY_CAMERA_UI_ADMIN_SDK' },
    { type: 'string', key: 'homeKitPtzState', title: language === 'EN' ? 'PTZ capability and saved positions' : 'Capacidades PTZ y posiciones guardadas',
      group: 'PTZ', format: 'textarea', readonly: true, store: false,
      description: language === 'EN' ? 'Shows SDK-declared axes and operations, the current position, five HomeKit 4K position slots, patrol selection and the default return slot. Native Camera.UI presets are informational only.'
        : 'Muestra ejes y operaciones declarados por el SDK, posición actual, cinco espacios HomeKit 4K, selección de patrulla y retorno predeterminado. Los presets nativos de Camera.UI son solo informativos.',
      onGet: async () => JSON.stringify(await admin.ptzInfo(String(storage.values.ptzCameraId ?? '')) ??
        { available: false, enabled: false, patrolEnabled: false, capabilities: [], positions: [null, null, null, null, null], patrolIntervalSeconds: 15 }, null, 2) },
    { type: 'boolean', key: 'homeKitPtzPatrolEnabled', title: language === 'EN' ? 'PTZ patrol enabled' : 'Patrullaje PTZ activado',
      group: 'PTZ', store: false,
      description: language === 'EN' ? 'ON patrols only saved HomeKit 4K positions marked for patrol. OFF sends STOP and commands the saved default position; a missing default is reported as incomplete.'
        : 'ACTIVADO recorre solo posiciones HomeKit 4K guardadas y marcadas para patrulla. APAGADO envía STOP y ordena volver a la posición predeterminada; si falta, informa configuración incompleta.',
      onGet: async () => (await admin.ptzInfo(String(storage.values.ptzCameraId ?? '')))?.patrolEnabled ?? false,
      onSet: async value => {
        if (typeof value !== 'boolean') throw new Error('PTZ patrol state must be enabled or disabled');
        await admin.setPtzPatrolEnabled(String(storage.values.ptzCameraId ?? ''), value);
      } },
    { type: 'boolean', key: 'homeKitPtzEnabled', title: language === 'EN' ? 'Enable PTZ commands' : 'Habilitar comandos PTZ',
      group: 'PTZ', store: false, defaultValue: false,
      description: language === 'EN' ? 'Turns this plugin’s PTZ controls on or off. It succeeds only when the assigned Camera.UI sensor declares relativeMove or absolutePosition.'
        : 'Activa o desactiva los controles PTZ de este plugin. Solo se habilita si el sensor Camera.UI asignado declara relativeMove o absolutePosition.',
      onGet: async () => (await admin.ptzInfo(String(storage.values.ptzCameraId ?? '')))?.enabled ?? false,
      onSet: async value => {
        if (typeof value !== 'boolean') throw new Error('PTZ state must be enabled or disabled');
        await admin.setPtzEnabled(String(storage.values.ptzCameraId ?? ''), value);
      } },
    { type: 'string', key: 'homeKitPtzAutotrackingNote', title: language === 'EN' ? 'Person / animal / vehicle tracking' : 'Seguimiento de personas / animales / vehículos',
      group: 'PTZ', readonly: true, store: false,
      description: language === 'EN'
        ? 'Camera.UI SDK exposes current autotracking settings as read-only. HOMEKIT 4K will not change tracking labels or start a duplicate detector until the SDK provides a supported write/control API.'
        : 'El SDK de Camera.UI expone los ajustes actuales de seguimiento como solo lectura. HOMEKIT 4K no cambiará las etiquetas ni iniciará un detector duplicado hasta que el SDK ofrezca un control de escritura compatible.',
      onGet: async () => language === 'EN' ? 'Read-only through the current Camera.UI SDK.' : 'Solo lectura en la versión actual del SDK Camera.UI.' },
  );
  for (const field of fields) {
    const handlers = field as JsonSchema & { onClick?: (...args: unknown[]) => unknown; onSet?: (...args: unknown[]) => unknown };
    const callback: 'onClick' | 'onSet' | undefined = handlers.onClick ? 'onClick' : handlers.onSet ? 'onSet' : undefined;
    if (!callback || !handlers[callback]) continue;
    const original = handlers[callback];
    Object.assign(field, { [callback]: async (...args: unknown[]) => {
      try { return await original(...args); }
      catch (cause) {
        const error = new ConfigurationError('Plugin configuration action failed', {
          code: 'ADMIN_ACTION_FAILED', component: 'admin', stage: field.key, cause });
        diagnostics.error(error); throw error;
      }
    } });
  }
  return fields;
}
