import type { DeviceStorage, JsonSchema } from '@camera.ui/sdk';
import type { AdminController } from '../admin/AdminController.ts';
import type { Diagnostics } from '../diagnostics/Diagnostics.ts';
import { ConfigurationError } from '../errors/errors.ts';
export function adminSchema(admin: AdminController, diagnostics: Diagnostics, storage: DeviceStorage): JsonSchema[] {
  const language = storage.values.adminLanguage === 'EN' ? 'EN' : 'ES';
  const fields: JsonSchema[] = [
    { type: 'string', key: 'homekit4kMqttHost', title: 'Servidor MQTT', group: 'HOME ASSISTANT · MQTT',
      description: 'IP o nombre del broker que usa Home Assistant.', store: false,
      onGet: async () => (await admin.mqttSettings())?.host ?? '' },
    { type: 'number', key: 'homekit4kMqttPort', title: 'Puerto MQTT', group: 'HOME ASSISTANT · MQTT',
      description: 'Puerto del broker MQTT.', store: false, minimum: 1, maximum: 65535,
      onGet: async () => (await admin.mqttSettings())?.port ?? 1883 },
    { type: 'string', key: 'homekit4kMqttUser', title: 'Usuario MQTT', group: 'HOME ASSISTANT · MQTT',
      description: 'Usuario del broker MQTT.', store: false,
      onGet: async () => (await admin.mqttSettings())?.username ?? '' },
    { type: 'string', key: 'homekit4kMqttPassword', title: 'Contraseña MQTT', group: 'HOME ASSISTANT · MQTT',
      description: 'Déjala vacía para conservar la contraseña guardada.', format: 'password', store: false },
    { type: 'boolean', key: 'homekit4kMqttTls', title: 'Usar TLS', group: 'HOME ASSISTANT · MQTT',
      description: 'Conecta de forma cifrada si el broker usa MQTT sobre TLS.', store: false,
      onGet: async () => (await admin.mqttSettings())?.tls ?? false },
    { type: 'string', key: 'homekit4kMqttDiscovery', title: 'Prefijo de descubrimiento', group: 'HOME ASSISTANT · MQTT',
      description: 'Prefijo configurado en Home Assistant. Normalmente homeassistant.', store: false,
      onGet: async () => (await admin.mqttSettings())?.discoveryPrefix ?? 'homeassistant' },
    { type: 'boolean', key: 'homekit4kMqttSpeakerOnly', title: 'Exportar solo avisos de voz', group: 'HOME ASSISTANT · MQTT',
      description: 'Actívalo si Camera.UI ya exporta las demás entidades.', store: false,
      onGet: async () => {
        const settings = await admin.mqttSettings();
        return settings?.speakerAlertsOnly ?? !settings?.host;
      } },
    { type: 'submit', key: 'homekit4kConnectMqtt', title: 'Guardar conexión MQTT', group: 'HOME ASSISTANT · MQTT',
      description: 'Guarda la conexión y publica las entidades por MQTT Discovery.',
      onClick: async (value?: Record<string, unknown> & { config?: Record<string, unknown> }) => {
        const fields = value?.config ?? value;
        if (typeof fields?.homekit4kMqttHost !== 'string') {
          return { toast: { type: 'error', message: 'Indica el servidor MQTT.' } };
        }
        await admin.configureMqtt({
          host: fields.homekit4kMqttHost,
          port: Number(fields.homekit4kMqttPort ?? 1883),
          tls: fields.homekit4kMqttTls === true,
          username: typeof fields.homekit4kMqttUser === 'string' ? fields.homekit4kMqttUser : undefined,
          password: typeof fields.homekit4kMqttPassword === 'string' ? fields.homekit4kMqttPassword : undefined,
          discoveryPrefix: typeof fields.homekit4kMqttDiscovery === 'string' ? fields.homekit4kMqttDiscovery : undefined,
          speakerAlertsOnly: fields.homekit4kMqttSpeakerOnly !== false,
        });
        return { toast: { type: 'success', message: 'Configuración MQTT guardada.' } };
      } },

    { type: 'string', key: 'adminLanguage', title: language === 'EN' ? 'Language' : 'Idioma',
      group: language === 'EN' ? 'PREFERENCES' : 'PREFERENCIAS',
      description: language === 'EN'
        ? 'Choose the language for HOMEKIT 4K settings. Save and reopen the panel to apply it.'
        : 'Elige el idioma de los ajustes de HOMEKIT 4K. Guarda y vuelve a abrir el panel para aplicarlo.',
      enum: ['ES', 'EN'], enumLabels: { ES: 'Español', EN: 'English' }, defaultValue: 'ES', store: true },
    { type: 'string', key: 'homeKitVimtagUsername', title: language === 'EN' ? 'Vimtag account' : 'Cuenta Vimtag',
      group: 'Vimtag', store: true, defaultValue: '',
      description: language === 'EN' ? 'Account used to discover white lights on assigned Vimtag cameras. Save and restart the plugin.'
        : 'Cuenta para descubrir la luz blanca de las Vimtag asignadas. Guarda y reinicia el plugin.' },
    { type: 'string', key: 'homeKitVimtagPassword', title: language === 'EN' ? 'Vimtag password' : 'Contraseña de Vimtag',
      group: 'Vimtag', format: 'password', store: true,
      description: language === 'EN' ? 'Enter the password for the Vimtag account.' : 'Introduce la contraseña de la cuenta Vimtag.' },
    { type: 'boolean', key: 'homeKitVimtagImported', title: 'Vimtag account import', description: 'Saved account import completed.',
      group: 'Vimtag', hidden: true, store: true, defaultValue: false },
    { type: 'string', key: 'homeKitVimtagCameraMap', title: language === 'EN' ? 'Vimtag camera associations' : 'Asociaciones de cámaras Vimtag',
      group: 'Vimtag', format: 'textarea', store: true, defaultValue: '',
      description: language === 'EN' ? 'Optional JSON map from Camera.UI camera IDs to Vimtag serial numbers or alias:Canny Cam name.'
        : 'Mapa JSON opcional de IDs de Camera.UI a números de serie Vimtag o alias:nombre en Canny Cam.' },
    { type: 'string', key: 'homeKitTalkbackRoutes', title: language === 'EN' ? 'H.264 speaker routes (experimental)' : 'Rutas de altavoz H.264 (experimental)',
      group: 'Talk', format: 'textarea', store: true, defaultValue: '',
      description: language === 'EN'
        ? 'JSON map of exact camera IDs to local go2rtc RTSP aliases. Use ?backchannel=pcma for native Tapo speakers. Save and restart the plugin to apply.'
        : 'Mapa JSON de IDs exactos de cámara a alias RTSP de go2rtc local. Usa ?backchannel=pcma para altavoces Tapo nativos. Guarda y reinicia el plugin para aplicar.' },
    { type: 'string', key: 'homekit4kGlobalDiagnosticMode', title: language === 'EN' ? 'Global diagnostic detail' : 'Detalle del log global',
      group: language === 'EN' ? 'GLOBAL DIAGNOSTICS' : 'DIAGNÓSTICO GLOBAL', store: false,
      description: language === 'EN'
        ? 'Controls console detail for all cameras. TRACE lasts 30 minutes and then returns to the previous mode.'
        : 'Controla el detalle de consola para todas las cámaras. TRACE dura 30 minutos y luego vuelve al nivel anterior.',
      enum: ['NORMAL', 'VERBOSE', 'TRACE'], enumLabels: { NORMAL: 'Normal', VERBOSE: 'Detallado', TRACE: 'Trazado (30 min)' },
      onGet: async () => diagnostics.modes.get(),
      onSet: async value => admin.setDiagnosticMode(value as 'NORMAL' | 'VERBOSE' | 'TRACE') },
    { type: 'string', key: 'homekit4kGlobalLogPreview', title: language === 'EN' ? 'Recent events — all cameras' : 'Eventos recientes — todas las cámaras',
      group: language === 'EN' ? 'GLOBAL DIAGNOSTICS' : 'DIAGNÓSTICO GLOBAL', format: 'textarea', readonly: true, store: false,
      description: language === 'EN' ? 'Latest events across the plugin, in time order. Reopen or refresh this settings view to update the preview; the plugin console receives events as they occur.'
        : 'Últimos eventos del plugin en orden temporal. Vuelve a abrir o actualizar esta vista para renovar la muestra; la consola del plugin recibe los eventos al ocurrir.',
      onGet: async () => admin.diagnosticLog(undefined, 100) },
    { type: 'button', key: 'homekit4kRefreshGlobalLog', title: language === 'EN' ? 'Refresh recent events' : 'Actualizar eventos recientes',
      group: language === 'EN' ? 'GLOBAL DIAGNOSTICS' : 'DIAGNÓSTICO GLOBAL', color: 'info',
      description: language === 'EN' ? 'Refreshes the preview without changing the logging mode.' : 'Renueva la vista previa sin cambiar el nivel de registro.',
      onSet: async () => storage.changeSchema('homekit4kGlobalLogPreview', {
        type: 'string', key: 'homekit4kGlobalLogPreview', title: language === 'EN' ? 'Recent events — all cameras' : 'Eventos recientes — todas las cámaras',
        group: language === 'EN' ? 'GLOBAL DIAGNOSTICS' : 'DIAGNÓSTICO GLOBAL', format: 'textarea', readonly: true, store: false,
        defaultValue: admin.diagnosticLog(undefined, 100),
        description: language === 'EN' ? 'Latest events across the plugin, in time order. Press Refresh to update this snapshot.'
          : 'Últimos eventos del plugin en orden temporal. Pulsa Actualizar para renovar esta muestra.',
        onGet: async () => admin.diagnosticLog(undefined, 100),
      }) },
    { type: 'submit', key: 'homekit4kDownloadGlobalLog', title: language === 'EN' ? 'Prepare global .log.txt download' : 'Preparar descarga del log global .log.txt',
      group: language === 'EN' ? 'GLOBAL DIAGNOSTICS' : 'DIAGNÓSTICO GLOBAL',
      description: language === 'EN' ? 'Exports up to the latest 10,000 events from all cameras and plugin-wide events.'
        : 'Exporta hasta los últimos 10.000 eventos de todas las cámaras y del plugin.',
      onClick: async () => {
        const url = await admin.downloadDiagnosticLog();
        await storage.changeSchema('homekit4kGlobalLogDownloadUrl', {
          type: 'string', key: 'homekit4kGlobalLogDownloadUrl', title: language === 'EN' ? 'Latest download URL' : 'URL de la última descarga',
          group: language === 'EN' ? 'GLOBAL DIAGNOSTICS' : 'DIAGNÓSTICO GLOBAL', format: 'textarea', readonly: true, store: false,
          defaultValue: url, description: language === 'EN' ? 'Temporary download URL, valid for 10 minutes.' : 'URL temporal de descarga, válida por 10 minutos.',
          onGet: async () => admin.diagnosticLogDownloadUrl(),
        });
        return { toast: { type: 'success', message: `${language === 'EN' ? 'Download ready. Open this URL:' : 'Descarga lista. Abre esta URL:'} ${url}` } };
      } },
    { type: 'string', key: 'homekit4kGlobalLogDownloadUrl', title: language === 'EN' ? 'Latest download URL' : 'URL de la última descarga',
      group: language === 'EN' ? 'GLOBAL DIAGNOSTICS' : 'DIAGNÓSTICO GLOBAL', format: 'textarea', readonly: true, store: false,
      description: language === 'EN' ? 'Temporary download URL, valid for 10 minutes.' : 'URL temporal de descarga, válida por 10 minutos.',
      onGet: async () => admin.diagnosticLogDownloadUrl() },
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
