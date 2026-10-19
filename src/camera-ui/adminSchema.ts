import { audioAdminSchema } from './audioAdminSchema.ts';
import type { DeviceStorage, JsonSchema } from '@camera.ui/sdk';
import type { AdminController } from '../admin/AdminController.ts';
import type { Diagnostics } from '../diagnostics/Diagnostics.ts';
import { featureFlags } from '../config/FeatureFlagStore.ts';
import type { FeatureFlagStore } from '../config/FeatureFlagStore.ts';
import type { DiagnosticMode } from '../types/diagnostics.ts';
import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';
import { ConfigurationError } from '../errors/errors.ts';
export function adminSchema(admin: AdminController, diagnostics: Diagnostics, flags: FeatureFlagStore,
  storage: DeviceStorage): JsonSchema[] {
  const redactor = new SecretRedactor();
  const language = storage.values.adminLanguage === 'EN' ? 'EN' : 'ES';
  const scope = (): string | undefined => {
    const value: unknown = storage.values.diagnosticCameraId;
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  };
  const sections = ['overview', 'cameras', 'sessions', 'accessories', 'videoDiagnostics', 'audioDiagnostics', 'diagnostics', 'versions', 'featureFlags'] as const;
  const sectionTitles: Record<(typeof sections)[number], string> = {
    overview: 'RESUMEN', cameras: 'CÁMARAS', sessions: 'SESIONES', accessories: 'HOMEKIT Y EMPAREJAMIENTO',
    videoDiagnostics: 'MOTOR DE VIDEO', audioDiagnostics: 'MOTOR DE AUDIO',
    diagnostics: 'DIAGNÓSTICOS', versions: 'VERSIONES', featureFlags: 'BANDERAS EXPERIMENTALES',
  };
  const fields: JsonSchema[] = [
    { type: 'string', key: 'adminLanguage', title: language === 'EN' ? 'Language' : 'Idioma',
      group: language === 'EN' ? 'PREFERENCES' : 'PREFERENCIAS',
      description: language === 'EN'
        ? 'Choose the language for all HOMEKIT 4K settings. Save the choice and reopen the panel to apply labels and explanations.'
        : 'Elige el idioma de todos los ajustes de HOMEKIT 4K. Guarda la opción y vuelve a abrir el panel para aplicar las etiquetas y explicaciones.',
      enum: ['ES', 'EN'], enumLabels: { ES: 'Español', EN: 'English' }, defaultValue: 'ES', store: true },
    ...sections.map(section => ({ type: 'string' as const, key: `admin.${section}`,
    title: sectionTitles[section], group: 'ADMINISTRACIÓN HOMEKIT 4K', description: 'Vista de solo lectura. Actualiza o vuelve a abrir este panel para consultar el estado más reciente.',
    format: 'textarea' as const, readonly: true, store: false,
    onGet: async () => {
      const snapshot = await admin.snapshot();
      if (section === 'videoDiagnostics') {
        const { latestCaptureSummary, ...details } = snapshot.videoDiagnostics;
        const summary = latestCaptureSummary?.[language] ?? (language === 'EN'
          ? 'No source-to-output video comparison has been captured yet.'
          : 'Todavía no se ha capturado una comparación de video entre fuente y salida.');
        // Keep the current-language result and newest bounded evidence first. Camera.UI
        // renders long read-only fields in a scrollable text area.
        return JSON.stringify(redactor.redact({ summary, ...details }), null, 2);
      }
      return JSON.stringify(redactor.redact(snapshot[section]), null, 2);
    } }))
  ];
  fields.push(
    { type: 'string', key: 'diagnosticCameraId', title: 'ID de cámara para diagnóstico', group: 'MODO DE DIAGNÓSTICO',
      description: 'Opcional. Copia un ID del panel CÁMARAS para limitar el diagnóstico a esa cámara. Déjalo vacío para aplicarlo globalmente.', store: true, defaultValue: '' },
    { type: 'number', key: 'diagnosticMinutes', title: 'Duración de TRACE (minutos)', group: 'MODO DE DIAGNÓSTICO',
      description: 'Elige 15, 30 o 60 minutos. Este límite se usa cuando seleccionas RASTREO TEMPORAL (TRACE); los demás modos no expiran por este ajuste.', defaultValue: 15, store: true, minimum: 15, maximum: 60, step: 15 },
    { type: 'string', key: 'diagnosticModeSelection', title: 'Modo de diagnóstico', group: 'MODO DE DIAGNÓSTICO',
      description: 'Elige el detalle de los registros y luego pulsa Aplicar. APAGADO detiene el diagnóstico adicional; NORMAL conserva los mensajes habituales; DETALLADO añade contexto para investigar; RASTREO TEMPORAL activa TRACE durante el tiempo elegido y después vuelve al modo anterior.', store: true,
      enum: ['OFF', 'NORMAL', 'VERBOSE', 'TRACE'], enumLabels: { OFF: 'APAGADO — sin diagnóstico adicional', NORMAL: 'NORMAL — actividad habitual', VERBOSE: 'DETALLADO — más contexto', TRACE: 'RASTREO TEMPORAL — máximo detalle, con expiración' }, defaultValue: 'NORMAL' },
    { type: 'string', key: 'diagnosticMode', title: 'Modo actualmente activo', group: 'MODO DE DIAGNÓSTICO',
      description: 'Modo vigente para la cámara indicada o para todo el plugin si el ID está vacío.', store: false, readonly: true,
      enum: ['OFF', 'NORMAL', 'VERBOSE', 'TRACE'], enumLabels: { OFF: 'APAGADO', NORMAL: 'NORMAL', VERBOSE: 'DETALLADO', TRACE: 'RASTREO TEMPORAL' }, onGet: async () => diagnostics.modes.get(scope()) },
    { type: 'submit', key: 'applyDiagnosticMode', title: 'Aplicar modo de diagnóstico', group: 'MODO DE DIAGNÓSTICO',
      description: 'Guarda el modo elegido para el alcance indicado. Si eliges TRACE, también programa su expiración y restaura el modo anterior.',
      onClick: async (config: Record<string, unknown>) => {
        const cameraId = typeof config.diagnosticCameraId === 'string' && config.diagnosticCameraId.trim()
          ? config.diagnosticCameraId.trim() : undefined;
        if (cameraId && !(await admin.snapshot()).cameras.some(c => c.id === cameraId)) throw new Error('No se encontró ese ID de cámara');
        const minutes = Number(config.diagnosticMinutes ?? 15);
        const mode = config.diagnosticModeSelection;
        if (![15, 30, 60].includes(minutes)) throw new Error('La duración debe ser 15, 30 o 60 minutos');
        if (typeof mode !== 'string' || !['OFF', 'NORMAL', 'VERBOSE', 'TRACE'].includes(mode)) throw new Error('El modo de diagnóstico seleccionado no es válido');
        diagnostics.modes.set(mode as DiagnosticMode, cameraId, minutes as 15 | 30 | 60);
        await diagnostics.persistModes();
        return { toast: { type: 'success', message: `Modo de diagnóstico ${mode} aplicado y guardado.` } };
      } },
    { type: 'submit', key: 'disableExperimentalFlags', title: 'Apagar todas las funciones experimentales',
      group: 'BANDERAS EXPERIMENTALES', description: 'Guarda como desactivadas todas las funciones experimentales, globalmente o solo para la cámara seleccionada en MODO DE DIAGNÓSTICO.',
      onClick: async () => {
        const cameraId = scope();
        if (cameraId && !(await admin.snapshot()).cameras.some(c => c.id === cameraId)) throw new Error('No se encontró ese ID de cámara');
        for (const flag of featureFlags) await flags.set(flag, false, cameraId);
        return { toast: { type: 'success', message: 'Todas las funciones experimentales están apagadas y guardadas.' } };
      } },
    { type: 'string', key: 'videoCameraId', title: 'ID o nombre exacto de la cámara', group: 'MOTOR DE VIDEO',
      description: 'Escribe el ID o nombre exacto de una cámara ya asignada a este plugin en Camera.UI. Se necesita para inspeccionar una fuente o crear un plan de video.', store: true, defaultValue: '' },
    { type: 'submit', key: 'loadVideoCamera', title: 'Cargar cámara seleccionada desde Camera.UI', group: 'MOTOR DE VIDEO',
      description: 'Busca únicamente el ID o nombre exacto escrito arriba mediante el SDK de Camera.UI. No busca todas las cámaras ni inicia una transmisión.',
      onClick: async (config: Record<string, unknown>) => {
        const selector = typeof config.videoCameraId === 'string' ? config.videoCameraId.trim() : '';
        if (!selector) throw new Error('Escribe el ID o nombre exacto de una cámara de Camera.UI');
        const cameraId = await admin.loadVideoCamera(selector);
        return { toast: { type: 'success', message: `Cámara cargada desde Camera.UI: ${cameraId}. Actualiza CÁMARAS para ver sus datos.` } };
      } },
    { type: 'string', key: 'videoSourceId', title: 'ID de la fuente de video', group: 'MOTOR DE VIDEO',
      description: 'Escribe el ID exacto de una fuente de la cámara. Solo hace falta para solicitar una inspección puntual; puedes copiarlo de CÁMARAS.', store: true, defaultValue: '' },
    { type: 'string', key: 'videoRequestedRole', title: 'Calidad o perfil de fuente solicitado', group: 'MOTOR DE VIDEO',
      description: 'Indica qué perfil se quiere consultar. DEFAULT deja que Camera.UI elija su fuente predeterminada; ALTA, MEDIA y BAJA solicitan esos perfiles si la cámara los ofrece. No cambia la configuración de la cámara.', enum: ['DEFAULT', 'HIGH', 'MEDIUM', 'LOW'], enumLabels: { DEFAULT: 'Predeterminada — selección de Camera.UI', HIGH: 'Alta — fuente de mayor calidad', MEDIUM: 'Media — fuente intermedia', LOW: 'Baja — fuente de menor calidad' }, store: true, defaultValue: 'DEFAULT' },
    { type: 'string', key: 'videoRequestedRoute', title: 'Ruta de video que se quiere evaluar', group: 'MOTOR DE VIDEO',
      description: 'Selecciona la arquitectura candidata para una decisión de metadatos. Aún no inicia esa ruta ni determina passthrough; las rutas se deben implementar y validar antes de usarse.', enum: ['CLASSIC_CAMERA', 'MULTI_TIER_RTP', 'WEBRTC', 'SECURE_VIDEO'], enumLabels: { CLASSIC_CAMERA: 'Cámara clásica — ruta directa de Camera.UI', MULTI_TIER_RTP: 'RTP de varios niveles — Multi-Tier RTP', WEBRTC: 'WebRTC — transporte WebRTC', SECURE_VIDEO: 'Video seguro — ruta protegida de HomeKit' }, store: true, defaultValue: 'CLASSIC_CAMERA' },
    { type: 'submit', key: 'createVideoPlan', title: 'Crear plan de evaluación solo de video', group: 'MOTOR DE VIDEO',
      description: 'Registra una decisión basada en metadatos para la cámara y ruta elegidas. No abre una transmisión, no procesa audio y no publica un accesorio HomeKit.',
      onClick: async (config: Record<string, unknown>) => {
        const cameraId = typeof config.videoCameraId === 'string' ? config.videoCameraId.trim() : '';
        if (!cameraId || !(await admin.snapshot()).cameras.some(camera => camera.id === cameraId)) throw new Error('ID de cámara vacío o desconocido');
        const roles = ['DEFAULT', 'HIGH', 'MEDIUM', 'LOW'] as const;
        const routes = ['CLASSIC_CAMERA', 'MULTI_TIER_RTP', 'WEBRTC', 'SECURE_VIDEO'] as const;
        if (!roles.includes(config.videoRequestedRole as typeof roles[number]) || !routes.includes(config.videoRequestedRoute as typeof routes[number])) {
          throw new Error('El perfil o la ruta de video seleccionados no son válidos');
        }
        await admin.planVideo(cameraId, config.videoRequestedRole as typeof roles[number], config.videoRequestedRoute as typeof routes[number]);
        return { toast: { type: 'success', message: 'Plan de solo video guardado; no se inició ninguna transmisión.' } };
      } },
    { type: 'submit', key: 'probeVideoSource', title: 'Inspeccionar fuente ahora', group: 'MOTOR DE VIDEO',
      description: 'Solicita una única inspección de la fuente indicada a Camera.UI para leer sus metadatos. No mantiene una supervisión continua ni cambia el stream.',
      onClick: async (config: Record<string, unknown>) => {
        const cameraId = typeof config.videoCameraId === 'string' ? config.videoCameraId.trim() : '';
        const sourceId = typeof config.videoSourceId === 'string' ? config.videoSourceId.trim() : '';
        await admin.probeVideoSource(cameraId, sourceId);
        return { toast: { type: 'success', message: 'Inspección puntual completada. Actualiza MOTOR DE VIDEO para consultar los metadatos.' } };
      } },
    { type: 'string', key: 'videoMediaFormat', title: 'Formato de muestra de video', group: 'MOTOR DE VIDEO',
      description: 'Elige RTP o FMP4. La captura observa hasta 5 segundos de paquetes o segmentos de video; FMP4 puede esperar hasta 15 segundos cada etapa de inicio. Solo solicita video, sin audio, guarda contadores y hashes, y no publica accesorios HomeKit.',
      enum: ['RTP', 'FMP4'], enumLabels: { RTP: 'RTP — paquetes de video', FMP4: 'FMP4 — segmentos de video' }, defaultValue: 'RTP', store: true },
    { type: 'string', key: 'videoFixturePath', title: 'Ruta del fixture sintético local', group: 'MOTOR DE VIDEO',
      description: 'Opcional para comparar contenido comprimido: indica la ruta del MP4 sintético correspondiente dentro de .lab-artifacts. Camera.UI la guarda localmente solo como selector de laboratorio; HomeKit 4K la borra al terminar cada captura. Valida códec, tamaño y resolución, procesa el fixture en memoria y nunca incorpora la ruta o el contenido a los diagnósticos. Sin fixture, la clasificación permanece sin verificar.',
      defaultValue: '', store: true },
    { type: 'submit', key: 'captureVideoMediaSample', title: 'Capturar muestra breve de video', group: 'MOTOR DE VIDEO',
      description: 'Encola una captura acotada de video-only para evitar el límite de 10 s del RPC de Camera.UI; el trabajo sondea y lee la muestra en segundo plano. El ID/estado aparece en MOTOR DE VIDEO. Si indicas el fixture sintético original, compara access units y conserva solo métricas/digests. No guarda paquetes, cuadros, audio, ruta ni hashes por AU. Requiere 30 AU consecutivas, un segundo y cero pérdidas/incompletas para verificar identidad.',
      onClick: async (config: Record<string, unknown>) => {
        const cameraId = typeof config.videoCameraId === 'string' ? config.videoCameraId.trim() : '';
        const sourceId = typeof config.videoSourceId === 'string' ? config.videoSourceId.trim() : '';
        const format = config.videoMediaFormat;
        if (format !== 'RTP' && format !== 'FMP4') throw new Error('Elige RTP o FMP4 como formato de muestra');
        const fixturePath = typeof config.videoFixturePath === 'string' ? config.videoFixturePath : undefined;
        try {
          const jobId = admin.startVideoMediaSample(cameraId, sourceId, format, fixturePath);
          return { toast: { type: 'success', message: `Captura ${format} iniciada (${jobId}). Actualiza MOTOR DE VIDEO para consultar el estado y la evidencia.` } };
        } finally {
          await storage.setValue('videoFixturePath', '');
        }
      } },
    { type: 'string', key: 'homeKitCameraId', title: language === 'EN' ? 'Exact Camera.UI camera ID' : 'ID exacto de la cámara Camera.UI',
      group: language === 'EN' ? 'HOMEKIT CAMERA' : 'CÁMARA HOMEKIT', store: true, defaultValue: '',
      description: language === 'EN'
        ? 'Use the exact ID of the one Camera.UI camera to export as its own HomeKit accessory. This does not add or modify a Camera.UI camera.'
        : 'Escribe el ID exacto de una cámara de Camera.UI para exportarla como accesorio HomeKit independiente. No agrega ni modifica cámaras de Camera.UI.' },
    { type: 'string', key: 'homeKitVideoMode', title: language === 'EN' ? 'HomeKit video protocol' : 'Protocolo de video HomeKit',
      group: language === 'EN' ? 'HOMEKIT CAMERA' : 'CÁMARA HOMEKIT', store: true, defaultValue: 'CLASSIC_H264',
      enum: ['CLASSIC_H264', 'HKSV3_LOCAL_HEVC'],
      enumLabels: language === 'EN' ? { CLASSIC_H264: 'Classic H.264 — existing route', HKSV3_LOCAL_HEVC: 'Secure Video local HEVC — experimental' }
        : { CLASSIC_H264: 'H.264 clásico — ruta existente', HKSV3_LOCAL_HEVC: 'Video seguro HEVC local — experimental' },
      description: language === 'EN'
        ? 'Export the native H.264 or HEVC source without video encoding. HEVC live and CMAF recording use audio converted to Opus by this plugin. The separate HDS compatibility path negotiates AAC. Native HEVC export does not require an extra H.264 source. Apple Home playback and recording must still be verified.'
        : 'Exporta la fuente nativa H.264 o HEVC sin recodificar video. El live HEVC y la grabación CMAF usan audio convertido a Opus por este plugin. La ruta de compatibilidad HDS negocia AAC por separado. La exportación HEVC nativa no exige otra fuente H.264. Falta verificar reproducción y grabación en Apple Home.' },
    { type: 'string', key: 'homeKitSourceId', title: language === 'EN' ? 'Exact video source ID' : 'ID exacto de la fuente de video',
      group: language === 'EN' ? 'HOMEKIT CAMERA' : 'CÁMARA HOMEKIT', store: true, defaultValue: '',
      description: language === 'EN'
        ? 'Select a native source belonging to this camera. The plugin measures its codec, dimensions and frame rate. It does not resize video to fabricate other qualities.'
        : 'Elige una fuente nativa de esta cámara. El plugin mide su codec, resolución y fps. No redimensiona el video para fabricar otras calidades.' },
    { type: 'submit', key: 'enableHomeKitCamera', title: language === 'EN' ? 'Publish selected camera to HomeKit' : 'Publicar la cámara seleccionada en HomeKit',
      group: language === 'EN' ? 'HOMEKIT CAMERA' : 'CÁMARA HOMEKIT',
      description: language === 'EN'
        ? 'Publishes one independent accessory. HEVC uses SecureVideoController with native video, Opus live and CMAF recording, plus a separate HDS compatibility path. This does not pair automatically: use this camera’s QR and PIN after publication. End-to-end Apple Home validation is pending.'
        : 'Publica un accesorio independiente. HEVC usa SecureVideoController con video nativo, Opus live y grabación CMAF, además de una ruta HDS de compatibilidad separada. No empareja automáticamente: usa el QR y PIN de esta cámara después de publicarla. Falta la validación de extremo a extremo en Apple Home.',
      onClick: async (config: Record<string, unknown>) => {
        const cameraId = typeof config.homeKitCameraId === 'string' ? config.homeKitCameraId.trim() : '';
        const sourceId = typeof config.homeKitSourceId === 'string' ? config.homeKitSourceId.trim() : '';
        const mode = config.homeKitVideoMode === 'HKSV3_LOCAL_HEVC' ? 'HKSV3_LOCAL_HEVC' : 'CLASSIC_H264';
        await admin.enableHomeKitCamera(cameraId, sourceId, mode);
        return { toast: { type: 'success', message: language === 'EN'
          ? 'The HomeKit camera is published on the local network. Pair it with the QR or manual code below.'
          : 'La cámara HomeKit está publicada en la red local. Empareja con el QR o código manual de abajo.' } };
      } },
    { type: 'string', key: 'homeKitPairingState', title: language === 'EN' ? 'Accessory and pairing state' : 'Estado del accesorio y emparejamiento',
      group: language === 'EN' ? 'PAIRING' : 'EMPAREJAMIENTO', format: 'textarea', readonly: true, store: false,
      description: language === 'EN'
        ? 'Shows LINKED or WAITING TO PAIR. Camera.UI SDK does not push live form updates: reload/reopen this panel after pairing or removing the accessory to refresh its state.'
        : 'Muestra EMPAREJADO o PENDIENTE DE EMPAREJAR. Camera.UI SDK no actualiza este formulario en vivo: recarga o vuelve a abrir el panel después de enlazar o eliminar el accesorio para consultar el estado nuevo.',
      onGet: async () => JSON.stringify((await admin.snapshot()).accessories.filter(item =>
        item.cameraId === storage.values.homeKitCameraId).map(item => ({
        ...item, pairingStatus: item.paired ? (language === 'EN' ? 'LINKED' : 'EMPAREJADO')
          : (language === 'EN' ? 'WAITING_TO_PAIR' : 'PENDIENTE DE EMPAREJAR'),
      })), null, 2) },
    { type: 'string', key: 'homeKitPairingQr', title: language === 'EN' ? 'HomeKit setup QR' : 'QR de configuración HomeKit',
      group: language === 'EN' ? 'PAIRING' : 'EMPAREJAMIENTO', format: 'image', readonly: true, store: false,
      description: language === 'EN'
        ? 'This camera’s QR is available here and in Camera > Plugins > Hub > HOMEKIT 4K. Publish the selected camera first. The QR is available only while the accessory is published and unpaired. After removing it from Apple Home, refresh this Admin to see the newly rotated code.'
        : 'El QR de esta cámara está disponible aquí y en Cámara > Plugins > Hub > HOMEKIT 4K. Publica primero la cámara seleccionada. El QR aparece solo cuando el accesorio está publicado y aún no está emparejado. Después de eliminarlo de Apple Home, actualiza este Admin para ver el código nuevo.',
      onGet: async () => admin.accessoryPairingQr(String(storage.values.homeKitCameraId ?? '')) },
    { type: 'string', key: 'homeKitPairingCode', title: language === 'EN' ? 'Manual HomeKit setup code' : 'Código manual de HomeKit',
      group: language === 'EN' ? 'PAIRING' : 'EMPAREJAMIENTO', readonly: true, store: false,
      description: language === 'EN' ? 'Enter this eight-digit code in Apple Home if QR scanning is unavailable. Hidden after pairing.'
        : 'Introduce este código de ocho dígitos en Apple Home si no puedes escanear el QR. Se oculta al emparejar.',
      onGet: async () => (await admin.accessoryPairing(String(storage.values.homeKitCameraId ?? '')))?.manualCode ?? '' },
    { type: 'submit', key: 'disableHomeKitCamera', title: language === 'EN' ? 'Stop publishing selected accessory' : 'Dejar de publicar el accesorio seleccionado',
      group: language === 'EN' ? 'PAIRING' : 'EMPAREJAMIENTO',
      description: language === 'EN' ? 'Stops the HAP server for this camera and keeps its identity/pairing data for later re-enable.'
        : 'Detiene el servidor HAP de esta cámara y conserva su identidad y datos de emparejamiento para volver a habilitarla.',
      onClick: async (config: Record<string, unknown>) => {
        const cameraId = typeof config.homeKitCameraId === 'string' ? config.homeKitCameraId.trim() : '';
        await admin.disableHomeKitCamera(cameraId);
        return { toast: { type: 'success', message: language === 'EN' ? 'HomeKit accessory unpublished.' : 'Accesorio HomeKit dejado de publicar.' } };
      } },
    { type: 'submit', key: 'unlinkHomeKitCamera', title: language === 'EN' ? 'Clear local HomeKit pairing' : 'Borrar el emparejamiento HomeKit local',
      group: language === 'EN' ? 'PAIRING' : 'EMPAREJAMIENTO', color: 'warn',
      description: language === 'EN'
        ? 'Unpublishes the accessory and clears its local HAP pairing records. Remove the tile from Apple Home on the iPhone separately if it remains there.'
        : 'Deja de publicar el accesorio y borra sus registros de emparejamiento HAP locales. Si el mosaico sigue en Apple Home, elimínalo también desde el iPhone.',
      onClick: async (config: Record<string, unknown>) => {
        const cameraId = typeof config.homeKitCameraId === 'string' ? config.homeKitCameraId.trim() : '';
        await admin.unlinkHomeKitCamera(cameraId);
        return { toast: { type: 'success', message: language === 'EN'
          ? 'Local HAP pairing data cleared. Check Apple Home on the iPhone for any remaining tile.'
          : 'Se borraron los datos HAP locales. Revisa Apple Home en el iPhone y elimina el mosaico si todavía aparece.' } };
      } },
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
      onGet: async () => JSON.stringify(await admin.ptzInfo(String(storage.values.homeKitCameraId ?? '')) ??
        { available: false, enabled: false, patrolEnabled: false, capabilities: [], positions: [null, null, null, null, null], patrolIntervalSeconds: 15 }, null, 2) },
    { type: 'boolean', key: 'homeKitPtzPatrolEnabled', title: language === 'EN' ? 'PTZ patrol enabled' : 'Patrullaje PTZ activado',
      group: 'PTZ', store: false,
      description: language === 'EN' ? 'ON patrols only saved HomeKit 4K positions marked for patrol. OFF sends STOP and commands the saved default position; a missing default is reported as incomplete.'
        : 'ACTIVADO recorre solo posiciones HomeKit 4K guardadas y marcadas para patrulla. APAGADO envía STOP y ordena volver a la posición predeterminada; si falta, informa configuración incompleta.',
      onGet: async () => (await admin.ptzInfo(String(storage.values.homeKitCameraId ?? '')))?.patrolEnabled ?? false,
      onSet: async value => {
        if (typeof value !== 'boolean') throw new Error('PTZ patrol state must be enabled or disabled');
        await admin.setPtzPatrolEnabled(String(storage.values.homeKitCameraId ?? ''), value);
      } },
    { type: 'boolean', key: 'homeKitPtzEnabled', title: language === 'EN' ? 'Enable PTZ commands' : 'Habilitar comandos PTZ',
      group: 'PTZ', store: false, defaultValue: false,
      description: language === 'EN' ? 'Turns this plugin’s PTZ controls on or off. It succeeds only when the assigned Camera.UI sensor declares relativeMove or absolutePosition.'
        : 'Activa o desactiva los controles PTZ de este plugin. Solo se habilita si el sensor Camera.UI asignado declara relativeMove o absolutePosition.',
      onGet: async () => (await admin.ptzInfo(String(storage.values.homeKitCameraId ?? '')))?.enabled ?? false,
      onSet: async value => {
        if (typeof value !== 'boolean') throw new Error('PTZ state must be enabled or disabled');
        await admin.setPtzEnabled(String(storage.values.homeKitCameraId ?? ''), value);
      } },
    { type: 'string', key: 'homeKitPtzAutotrackingNote', title: language === 'EN' ? 'Person / animal / vehicle tracking' : 'Seguimiento de personas / animales / vehículos',
      group: 'PTZ', readonly: true, store: false,
      description: language === 'EN'
        ? 'Camera.UI SDK exposes current autotracking settings as read-only. HOMEKIT 4K will not change tracking labels or start a duplicate detector until the SDK provides a supported write/control API.'
        : 'El SDK de Camera.UI expone los ajustes actuales de seguimiento como solo lectura. HOMEKIT 4K no cambiará las etiquetas ni iniciará un detector duplicado hasta que el SDK ofrezca un control de escritura compatible.',
      onGet: async () => language === 'EN' ? 'Read-only through the current Camera.UI SDK.' : 'Solo lectura en la versión actual del SDK Camera.UI.' },
    { type: 'string', key: 'homeKitMqttHost', title: language === 'EN' ? 'MQTT broker host' : 'Host del broker MQTT', group: 'MQTT / HOME ASSISTANT',
      store: false, defaultValue: '', description: language === 'EN' ? 'Hostname or IP address only. Leave empty to disable MQTT. HomeKit 4K never starts a broker.'
        : 'Solo nombre de host o dirección IP. Déjalo vacío para desactivar MQTT. HomeKit 4K nunca inicia un broker.',
      onGet: async () => (await admin.mqttSettings())?.host ?? '' },
    { type: 'number', key: 'homeKitMqttPort', title: language === 'EN' ? 'MQTT broker port' : 'Puerto del broker MQTT', group: 'MQTT / HOME ASSISTANT',
      store: false, defaultValue: 1883, minimum: 1, maximum: 65535, step: 1,
      description: language === 'EN' ? 'TCP port exposed by your existing MQTT broker.' : 'Puerto TCP del broker MQTT que ya tienes configurado.',
      onGet: async () => (await admin.mqttSettings())?.port ?? 1883 },
    { type: 'boolean', key: 'homeKitMqttTls', title: language === 'EN' ? 'Use TLS' : 'Usar TLS', group: 'MQTT / HOME ASSISTANT',
      store: false, defaultValue: false, description: language === 'EN' ? 'Enable mqtts:// for an existing TLS-enabled broker.'
        : 'Activa mqtts:// para un broker existente con TLS habilitado.', onGet: async () => (await admin.mqttSettings())?.tls ?? false },
    { type: 'string', key: 'homeKitMqttUsername', title: language === 'EN' ? 'MQTT username (optional)' : 'Usuario MQTT (opcional)', group: 'MQTT / HOME ASSISTANT',
      store: false, defaultValue: '', description: language === 'EN' ? 'Optional broker account name.' : 'Nombre opcional de la cuenta del broker.',
      onGet: async () => (await admin.mqttSettings())?.username ?? '' },
    { type: 'string', key: 'homeKitMqttPassword', title: language === 'EN' ? 'MQTT password (optional)' : 'Contraseña MQTT (opcional)', group: 'MQTT / HOME ASSISTANT',
      format: 'password', store: false, defaultValue: '', description: language === 'EN' ? 'Saved in a local owner-only file; never included in diagnostics. Leave blank to keep the saved value.'
        : 'Se guarda en un archivo local solo accesible por el propietario y nunca se incluye en diagnósticos. Déjala vacía para conservar el valor guardado.',
      onGet: async () => '' },
    { type: 'boolean', key: 'homeKitMqttClearPassword', title: language === 'EN' ? 'Clear saved MQTT password' : 'Borrar la contraseña MQTT guardada', group: 'MQTT / HOME ASSISTANT',
      store: false, defaultValue: false, description: language === 'EN' ? 'Select only when removing the saved broker password.'
        : 'Actívalo solo para eliminar la contraseña del broker guardada.' },
    { type: 'string', key: 'homeKitMqttBaseTopic', title: language === 'EN' ? 'MQTT topic prefix' : 'Prefijo de temas MQTT', group: 'MQTT / HOME ASSISTANT',
      store: false, defaultValue: 'homekit4k', description: language === 'EN' ? 'Base path for Home Assistant entity states/commands and one PTZ patrol switch per camera.'
        : 'Ruta base para los estados/comandos de entidades de Home Assistant y un switch de patrullaje PTZ por cámara.',
      onGet: async () => (await admin.mqttSettings())?.baseTopic ?? 'homekit4k' },
    { type: 'string', key: 'homeKitHaDiscoveryPrefix', title: language === 'EN' ? 'Home Assistant discovery prefix' : 'Prefijo de descubrimiento de Home Assistant', group: 'MQTT / HOME ASSISTANT',
      store: false, defaultValue: 'homeassistant', description: language === 'EN' ? 'Usually homeassistant; change only if your Home Assistant MQTT integration uses another prefix.'
        : 'Normalmente homeassistant; cámbialo solo si la integración MQTT de Home Assistant usa otro prefijo.',
      onGet: async () => (await admin.mqttSettings())?.discoveryPrefix ?? 'homeassistant' },
    { type: 'string', key: 'homeKitMqttState', title: language === 'EN' ? 'MQTT and Home Assistant status' : 'Estado MQTT y Home Assistant',
      group: 'MQTT / HOME ASSISTANT', format: 'textarea', readonly: true, store: false,
      description: language === 'EN' ? 'Connection state, discovered Camera.UI entity count, and one PTZ patrol switch per compatible camera. No credentials are shown.'
        : 'Estado de conexión, entidades de Camera.UI descubiertas y un switch PTZ por cámara compatible. No muestra credenciales.',
      onGet: async () => JSON.stringify((await admin.snapshot()).mqtt, null, 2) },
    { type: 'submit', key: 'saveHomeKitMqtt', title: language === 'EN' ? 'Save MQTT settings and connect' : 'Guardar ajustes MQTT y conectar',
      group: 'MQTT / HOME ASSISTANT', description: language === 'EN' ? 'Connects to your configured broker, discovers Camera.UI entities such as light, siren, motion, and battery, plus one retained PTZ patrol switch per camera using HomeKit 4K saved positions.'
        : 'Conecta con el broker configurado, descubre entidades de Camera.UI como luz, sirena, movimiento y batería, y publica un único switch retained de patrullaje PTZ por cámara que usa posiciones guardadas por HomeKit 4K.',
      onClick: async config => {
        const settings = { host: String(config.homeKitMqttHost ?? '').trim(), port: Number(config.homeKitMqttPort ?? 1883),
          tls: config.homeKitMqttTls === true, username: String(config.homeKitMqttUsername ?? '').trim() || undefined,
          password: typeof config.homeKitMqttPassword === 'string' ? config.homeKitMqttPassword : undefined,
          baseTopic: String(config.homeKitMqttBaseTopic ?? 'homekit4k'),
          discoveryPrefix: String(config.homeKitHaDiscoveryPrefix ?? 'homeassistant') };
        if (config.homeKitMqttClearPassword === true) await admin.clearMqttPassword(settings);
        else await admin.configureMqtt(settings);
        return { toast: { type: 'success', message: language === 'EN' ? 'MQTT settings saved; connection status is shown below.' : 'Ajustes MQTT guardados; el estado de conexión aparece abajo.' } };
      } },
    { type: 'submit', key: 'exportDiagnosticBundle', title: 'Exportar paquete de diagnóstico de HomeKit 4K', group: 'DIAGNÓSTICOS',
      description: 'Prepara un archivo ZIP con información del plugin, aplicando la eliminación de datos sensibles antes de ofrecer la descarga desde Camera.UI.',
      onClick: async () => {
        await admin.exportBundle();
        return { toast: { type: 'success', message: 'El paquete de diagnóstico está listo. Actualiza el campo de descarga para mostrar el enlace temporal.' } };
      } },
    { type: 'string', key: 'diagnosticDownload', title: 'Enlace de descarga del diagnóstico', group: 'DIAGNÓSTICOS',
      description: 'Enlace temporal de Camera.UI, válido por 10 minutos. Permite descargar el ZIP; trátalo como privado y no lo compartas.', readonly: true, store: false,
      onGet: async () => admin.getDownloadUrl() },
    { type: 'string', key: 'gitHubUpdateStatus', title: language === 'EN' ? 'GitHub update status' : 'Estado de actualización de GitHub',
      group: 'ACTUALIZACIONES DE GITHUB',
      format: 'textarea', readonly: true, store: false,
      description: language === 'EN'
        ? 'Latest version info fetched from GitHub repository tags.'
        : 'Información de la versión más reciente consultada en las etiquetas del repositorio de GitHub.',
      onGet: async () => {
        const snapshot = await admin.snapshot();
        const update = snapshot.versions.gitHubUpdate;
        const lines = [
          language === 'EN' ? `Installed version: v${snapshot.versions.packageVersion}` : `Versión instalada: v${snapshot.versions.packageVersion}`,
          language === 'EN' ? `Latest version on GitHub: ${update?.latestTag ?? 'Not checked'}` : `Última versión en GitHub: ${update?.latestTag ?? 'Sin comprobar'}`,
          language === 'EN' ? `Status: ${update?.updateAvailable ? 'UPDATE AVAILABLE' : 'UP TO DATE'}` : `Estado: ${update?.updateAvailable ? 'ACTUALIZACIÓN DISPONIBLE' : 'ACTUALIZADO'}`,
        ];
        if (update?.checkedAt) {
          lines.push(language === 'EN' ? `Checked at: ${update.checkedAt}` : `Comprobado el: ${update.checkedAt}`);
        }
        if (update?.error) {
          lines.push(language === 'EN' ? `Error: ${update.error}` : `Error: ${update.error}`);
        }
        return lines.join('\n');
      } },
    { type: 'submit', key: 'checkGitHubUpdate', title: language === 'EN' ? 'Check for updates on GitHub' : 'Comprobar actualizaciones en GitHub',
      group: 'ACTUALIZACIONES DE GITHUB',
      description: language === 'EN'
        ? 'Queries GitHub releases/tags for new versions of HOMEKIT 4K.'
        : 'Consulta los tags y versiones en el repositorio GitHub de HOMEKIT 4K.',
      onClick: async () => {
        const info = await admin.checkForGitHubUpdate();
        if (info.error) {
          return { toast: { type: 'warning', message: language === 'EN'
            ? `Update check failed: ${info.error}`
            : `Error al comprobar actualizaciones: ${info.error}` } };
        }
        if (info.updateAvailable) {
          return { toast: { type: 'info', message: language === 'EN'
            ? `New version available: ${info.latestTag} (Current: v${info.currentVersion}). Click "Apply update from GitHub" to install.`
            : `Nueva versión disponible: ${info.latestTag} (Actual: v${info.currentVersion}). Pulsa "Actualizar a la última versión" para instalar.` } };
        }
        return { toast: { type: 'success', message: language === 'EN'
          ? `Plugin is up to date (v${info.currentVersion}).`
          : `El plugin está actualizado (v${info.currentVersion}).` } };
      } },
    { type: 'submit', key: 'applyGitHubUpdate', title: language === 'EN' ? 'Apply update from GitHub' : 'Actualizar a la última versión de GitHub',
      group: 'ACTUALIZACIONES DE GITHUB',
      color: 'warn',
      description: language === 'EN'
        ? 'Fetches latest code from GitHub, builds, installs the bundle, and restarts the plugin worker process.'
        : 'Descarga el código más reciente de GitHub, compila e instala la actualización y reinicia el proceso del plugin.',
      onClick: async () => {
        const result = await admin.applyUpdateFromGitHub();
        return { toast: { type: 'success', message: result.message } };
      } },
  );
  fields.push(...audioAdminSchema(admin, storage, language === 'EN'));
  const flagLabels: Record<(typeof featureFlags)[number], string> = {
    'audio.opusExperimental': 'Audio Opus experimental',
    'audio.classicTimestampFix': 'Corrección experimental de tiempos de audio clásico',
    'video.multiTierExperimental': 'Video RTP de varios niveles experimental',
    'video.hevcExperimental': 'Video HEVC experimental',
    'recording.cmafExperimental': 'Grabación CMAF experimental',
  };
  const flagDescriptions: Record<(typeof featureFlags)[number], string> = {
    'audio.opusExperimental': 'Prueba futura de la ruta de audio Opus. Aún no implementa streaming de audio; mantenla apagada.',
    'audio.classicTimestampFix': 'Activa una corrección experimental de marcas de tiempo en audio de la ruta clásica. Aún no se debe usar en streaming real.',
    'video.multiTierExperimental': 'Prueba futura de video RTP con varios niveles de calidad. La ruta todavía no está habilitada para uso real.',
    'video.hevcExperimental': 'Prueba futura de video HEVC. No habilita todavía una transmisión HEVC a HomeKit.',
    'recording.cmafExperimental': 'Prueba futura de grabación CMAF. No habilita todavía grabación HKSV.',
  };
  const flagDescriptionsEnglish: Record<(typeof featureFlags)[number], string> = {
    'audio.opusExperimental': 'Future Opus audio route experiment. Audio streaming is not implemented; keep this off.',
    'audio.classicTimestampFix': 'Enables an experimental timestamp correction for classic-route audio. Do not use it for real streaming yet.',
    'video.multiTierExperimental': 'Future multi-tier RTP video experiment. This route is not enabled for real use.',
    'video.hevcExperimental': 'Future HEVC video experiment. This does not enable HEVC streaming to HomeKit.',
    'recording.cmafExperimental': 'Future CMAF recording experiment. This does not enable HKSV recording.',
  };
  for (const flag of featureFlags) fields.push({ type: 'boolean', key: `feature.${flag}`, title: flagLabels[flag],
    group: 'BANDERAS EXPERIMENTALES', description: language === 'EN'
      ? `${flag}: ${flagDescriptionsEnglish[flag]} It is off by default and must stay off during this phase. Use the camera ID in DIAGNOSTIC MODE to scope this setting; leave it empty for a global change.`
      : `${flag}: ${flagDescriptions[flag]} El valor predeterminado es apagado y debe permanecer así durante esta fase. Usa el ID de cámara de MODO DE DIAGNÓSTICO para limitar el ajuste a esa cámara; si está vacío, el cambio es global.`, store: false,
    onGet: async () => flags.enabled(flag, scope()), onSet: async (value: unknown) => {
      if (typeof value !== 'boolean') throw new Error('Boolean required');
      const cameraId = scope();
      if (cameraId && !(await admin.snapshot()).cameras.some(c => c.id === cameraId)) throw new Error('No se encontró ese ID de cámara');
      await flags.set(flag, value, cameraId);
    } });
  if (language === 'EN') {
    const titles: Record<string, string> = {
      'RESUMEN': 'OVERVIEW', 'CÁMARAS': 'CAMERAS', 'SESIONES': 'SESSIONS', 'MOTOR DE VIDEO': 'VIDEO ENGINE', 'MOTOR DE AUDIO': 'AUDIO ENGINE',
      'DIAGNÓSTICOS': 'DIAGNOSTICS', 'VERSIONES': 'VERSIONS', 'BANDERAS EXPERIMENTALES': 'EXPERIMENTAL FLAGS',
      'ID de cámara para diagnóstico': 'Diagnostic camera ID', 'Duración de TRACE (minutos)': 'TRACE duration (minutes)',
      'Modo de diagnóstico': 'Diagnostic mode', 'Modo actualmente activo': 'Currently active mode',
      'Aplicar modo de diagnóstico': 'Apply diagnostic mode', 'Apagar todas las funciones experimentales': 'Turn off all experimental features',
      'ID o nombre exacto de la cámara': 'Exact camera ID or name', 'Cargar cámara seleccionada desde Camera.UI': 'Load selected camera from Camera.UI',
      'ID de la fuente de video': 'Video source ID', 'Calidad o perfil de fuente solicitado': 'Requested source quality or profile',
      'Ruta de video que se quiere evaluar': 'Video route to evaluate', 'Crear plan de evaluación solo de video': 'Create a video-only evaluation plan',
      'Inspeccionar fuente ahora': 'Inspect source now', 'Formato de muestra de video': 'Video sample format',
      'Ruta del fixture sintético local': 'Local synthetic fixture path',
      'Capturar muestra breve de video': 'Start a short video sample',
      'Exportar paquete de diagnóstico de HomeKit 4K': 'Export HomeKit 4K diagnostic bundle',
      'Enlace de descarga del diagnóstico': 'Diagnostic download link',
      'Audio Opus experimental': 'Experimental Opus audio', 'Corrección experimental de tiempos de audio clásico': 'Experimental classic audio timestamp correction',
      'Video RTP de varios niveles experimental': 'Experimental multi-tier RTP video', 'Video HEVC experimental': 'Experimental HEVC video',
      'Grabación CMAF experimental': 'Experimental CMAF recording',
    };
    const descriptions: Record<string, string> = {
      'Vista de solo lectura. Actualiza o vuelve a abrir este panel para consultar el estado más reciente.': 'Read-only view. Refresh or reopen this panel to see the latest state.',
      'Opcional. Copia un ID del panel CÁMARAS para limitar el diagnóstico a esa cámara. Déjalo vacío para aplicarlo globalmente.': 'Optional. Copy an ID from CAMERAS to limit diagnostics to that camera. Leave it empty to apply globally.',
      'Elige 15, 30 o 60 minutos. Este límite se usa cuando seleccionas RASTREO TEMPORAL (TRACE); los demás modos no expiran por este ajuste.': 'Choose 15, 30, or 60 minutes. This limit applies to TEMPORARY TRACE; other modes do not expire because of this setting.',
      'Elige el detalle de los registros y luego pulsa Aplicar. APAGADO detiene el diagnóstico adicional; NORMAL conserva los mensajes habituales; DETALLADO añade contexto para investigar; RASTREO TEMPORAL activa TRACE durante el tiempo elegido y después vuelve al modo anterior.': 'Choose the logging detail, then select Apply. OFF stops additional diagnostics; NORMAL keeps routine messages; VERBOSE adds investigation context; TRACE enables maximum detail for the selected time and then restores the previous mode.',
      'Modo vigente para la cámara indicada o para todo el plugin si el ID está vacío.': 'Mode currently active for the selected camera, or for the whole plugin when the ID is empty.',
      'Guarda el modo elegido para el alcance indicado. Si eliges TRACE, también programa su expiración y restaura el modo anterior.': 'Save the selected mode for this scope. TRACE also schedules expiration and restores the previous mode.',
      'Guarda como desactivadas todas las funciones experimentales, globalmente o solo para la cámara seleccionada en MODO DE DIAGNÓSTICO.': 'Save all experimental features as disabled, globally or only for the camera selected under DIAGNOSTIC MODE.',
      'Escribe el ID o nombre exacto de una cámara ya asignada a este plugin en Camera.UI. Se necesita para inspeccionar una fuente o crear un plan de video.': 'Enter the exact ID or name of a camera already assigned to this plugin in Camera.UI. Required to inspect a source or create a video plan.',
      'Busca únicamente el ID o nombre exacto escrito arriba mediante el SDK de Camera.UI. No busca todas las cámaras ni inicia una transmisión.': 'Use the Camera.UI SDK to look up only the exact ID or name above. This does not search all cameras or start a stream.',
      'Escribe el ID exacto de una fuente de la cámara. Solo hace falta para solicitar una inspección puntual; puedes copiarlo de CÁMARAS.': 'Enter the exact ID of a camera source. Only needed for a one-time inspection; you can copy it from CAMERAS.',
      'Indica qué perfil se quiere consultar. DEFAULT deja que Camera.UI elija su fuente predeterminada; ALTA, MEDIA y BAJA solicitan esos perfiles si la cámara los ofrece. No cambia la configuración de la cámara.': 'Choose which profile to inspect. DEFAULT lets Camera.UI select its default source; HIGH, MEDIUM, and LOW request those profiles when available. This does not change camera settings.',
      'Selecciona la arquitectura candidata para una decisión de metadatos. Aún no inicia esa ruta ni determina passthrough; las rutas se deben implementar y validar antes de usarse.': 'Select a candidate architecture for a metadata-based decision. This does not start the route or determine passthrough; each route must be implemented and validated before use.',
      'Registra una decisión basada en metadatos para la cámara y ruta elegidas. No abre una transmisión, no procesa audio y no publica un accesorio HomeKit.': 'Record a metadata-based decision for the selected camera and route. It does not open a stream, process audio, or publish a HomeKit accessory.',
      'Solicita una única inspección de la fuente indicada a Camera.UI para leer sus metadatos. No mantiene una supervisión continua ni cambia el stream.': 'Ask Camera.UI once to inspect the selected source metadata. This does not monitor continuously or change the stream.',
      'Elige RTP o FMP4. La captura observa hasta 5 segundos de paquetes o segmentos de video; FMP4 puede esperar hasta 15 segundos cada etapa de inicio. Solo solicita video, sin audio, guarda contadores y hashes, y no publica accesorios HomeKit.': 'Choose RTP or FMP4. The capture observes up to 5 seconds of video packets or segments; FMP4 may wait up to 15 seconds for each startup stage. It requests video only, without audio, stores counters and hashes, and does not publish HomeKit accessories.',
      'Opcional para comparar contenido comprimido: indica la ruta del MP4 sintético correspondiente dentro de .lab-artifacts. La aplicación valida códec, tamaño y resolución; procesa el fixture solo en memoria y no conserva su ruta ni su contenido. Sin fixture, la clasificación permanece sin verificar.': 'Optional compressed-bitstream comparison: enter the path to the matching synthetic MP4 inside .lab-artifacts. The app validates codec, size, and resolution, processes the fixture in memory only, and does not retain its path or contents. Without a fixture, classification remains unverified.',
      'Encola una captura acotada de video-only para evitar el límite de 10 s del RPC de Camera.UI; el trabajo sondea y lee la muestra en segundo plano. El ID/estado aparece en MOTOR DE VIDEO. Si indicas el fixture sintético original, compara access units y conserva solo métricas/digests. No guarda paquetes, cuadros, audio, ruta ni hashes por AU. Requiere 30 AU consecutivas, un segundo y cero pérdidas/incompletas para verificar identidad.': 'Queue a bounded video-only capture to stay within Camera.UI’s 10-second RPC deadline; the probe and sample run in the background. The job ID and status appear in VIDEO ENGINE. With the original synthetic fixture, it compares access units and retains only metrics and aggregate digests. Packets, frames, audio, fixture path, and per-AU hashes are not stored. Verification requires 30 consecutive AUs, one second, and zero loss/incomplete AUs.',
      'Prepara un archivo ZIP con información del plugin, aplicando la eliminación de datos sensibles antes de ofrecer la descarga desde Camera.UI.': 'Prepare a ZIP with plugin information, redact sensitive data, and offer the download through Camera.UI.',
      'Enlace temporal de Camera.UI, válido por 10 minutos. Permite descargar el ZIP; trátalo como privado y no lo compartas.': 'Temporary Camera.UI link, valid for 10 minutes. It downloads the ZIP; treat it as private and do not share it.',
      'Prueba futura de la ruta de audio Opus. Aún no implementa streaming de audio; mantenla apagada. El valor predeterminado es apagado y debe permanecer así durante esta fase. Usa el ID de cámara de MODO DE DIAGNÓSTICO para limitar el ajuste a esa cámara; si está vacío, el cambio es global.': 'Future Opus audio route experiment. Audio streaming is not implemented; keep this off. It is off by default and must stay off during this phase. Use the camera ID in DIAGNOSTIC MODE to scope this setting; leave it empty for a global change.',
      'Activa una corrección experimental de marcas de tiempo en audio de la ruta clásica. Aún no se debe usar en streaming real. El valor predeterminado es apagado y debe permanecer así durante esta fase. Usa el ID de cámara de MODO DE DIAGNÓSTICO para limitar el ajuste a esa cámara; si está vacío, el cambio es global.': 'Enables an experimental timestamp correction for classic-route audio. Do not use it for real streaming yet. It is off by default and must stay off during this phase. Use the camera ID in DIAGNOSTIC MODE to scope this setting; leave it empty for a global change.',
      'Prueba futura de video RTP con varios niveles de calidad. La ruta todavía no está habilitada para uso real. El valor predeterminado es apagado y debe permanecer así durante esta fase. Usa el ID de cámara de MODO DE DIAGNÓSTICO para limitar el ajuste a esa cámara; si está vacío, el cambio es global.': 'Future multi-tier RTP video experiment. This route is not enabled for real use. It is off by default and must stay off during this phase. Use the camera ID in DIAGNOSTIC MODE to scope this setting; leave it empty for a global change.',
      'Prueba futura de video HEVC. No habilita todavía una transmisión HEVC a HomeKit. El valor predeterminado es apagado y debe permanecer así durante esta fase. Usa el ID de cámara de MODO DE DIAGNÓSTICO para limitar el ajuste a esa cámara; si está vacío, el cambio es global.': 'Future HEVC video experiment. This does not enable HEVC streaming to HomeKit. It is off by default and must stay off during this phase. Use the camera ID in DIAGNOSTIC MODE to scope this setting; leave it empty for a global change.',
      'Prueba futura de grabación CMAF. No habilita todavía grabación HKSV. El valor predeterminado es apagado y debe permanecer así durante esta fase. Usa el ID de cámara de MODO DE DIAGNÓSTICO para limitar el ajuste a esa cámara; si está vacío, el cambio es global.': 'Future CMAF recording experiment. This does not enable HKSV recording. It is off by default and must stay off during this phase. Use the camera ID in DIAGNOSTIC MODE to scope this setting; leave it empty for a global change.',
    };
    const groups: Record<string, string> = {
      'ADMINISTRACIÓN HOMEKIT 4K': 'HOMEKIT 4K ADMIN', 'MODO DE DIAGNÓSTICO': 'DIAGNOSTIC MODE',
      'BANDERAS EXPERIMENTALES': 'EXPERIMENTAL FLAGS', 'MOTOR DE VIDEO': 'VIDEO ENGINE', 'MOTOR DE AUDIO': 'AUDIO ENGINE', 'DIAGNÓSTICOS': 'DIAGNOSTICS',
      'MQTT / HOME ASSISTANT': 'MQTT / HOME ASSISTANT',
      'ACTUALIZACIONES DE GITHUB': 'GITHUB UPDATES',
    };
    const enumLabels: Record<string, Record<string, string>> = {
      diagnosticModeSelection: { OFF: 'OFF — no extra diagnostics', NORMAL: 'NORMAL — routine activity', VERBOSE: 'VERBOSE — more context', TRACE: 'TEMPORARY TRACE — maximum detail, expires automatically' },
      diagnosticMode: { OFF: 'OFF', NORMAL: 'NORMAL', VERBOSE: 'VERBOSE', TRACE: 'TEMPORARY TRACE' },
      videoRequestedRole: { DEFAULT: 'Default — selected by Camera.UI', HIGH: 'High — highest quality source', MEDIUM: 'Medium — intermediate source', LOW: 'Low — lowest quality source' },
      videoRequestedRoute: { CLASSIC_CAMERA: 'Classic camera — direct Camera.UI route', MULTI_TIER_RTP: 'Multi-tier RTP — layered RTP route', WEBRTC: 'WebRTC — WebRTC transport', SECURE_VIDEO: 'Secure video — protected HomeKit route' },
      videoMediaFormat: { RTP: 'RTP — video packets', FMP4: 'FMP4 — video segments' },
    };
    for (const field of fields) {
      const translatedTitle = field.title ? titles[field.title] : undefined;
      const translatedDescription = field.description ? descriptions[field.description] : undefined;
      const translatedGroup = field.group ? groups[field.group] : undefined;
      if (translatedTitle) field.title = translatedTitle;
      if (translatedDescription) field.description = translatedDescription;
      if (translatedGroup) field.group = translatedGroup;
      const translated = enumLabels[field.key];
      const localizedField = field as JsonSchema & { enumLabels?: Record<string, string> };
      if (translated && localizedField.enumLabels) localizedField.enumLabels = translated;
    }
  }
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
