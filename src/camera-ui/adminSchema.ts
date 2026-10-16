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
  const sections = ['overview', 'cameras', 'sessions', 'videoDiagnostics', 'audioDiagnostics', 'diagnostics', 'versions', 'featureFlags'] as const;
  const sectionTitles: Record<(typeof sections)[number], string> = {
    overview: 'RESUMEN', cameras: 'CÁMARAS', sessions: 'SESIONES', videoDiagnostics: 'MOTOR DE VIDEO', audioDiagnostics: 'MOTOR DE AUDIO',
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
    { type: 'submit', key: 'exportDiagnosticBundle', title: 'Exportar paquete de diagnóstico de HomeKit 4K', group: 'DIAGNÓSTICOS',
      description: 'Prepara un archivo ZIP con información del plugin, aplicando la eliminación de datos sensibles antes de ofrecer la descarga desde Camera.UI.',
      onClick: async () => {
        await admin.exportBundle();
        return { toast: { type: 'success', message: 'El paquete de diagnóstico está listo. Actualiza el campo de descarga para mostrar el enlace temporal.' } };
      } },
    { type: 'string', key: 'diagnosticDownload', title: 'Enlace de descarga del diagnóstico', group: 'DIAGNÓSTICOS',
      description: 'Enlace temporal de Camera.UI, válido por 10 minutos. Permite descargar el ZIP; trátalo como privado y no lo compartas.', readonly: true, store: false,
      onGet: async () => admin.getDownloadUrl() },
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
