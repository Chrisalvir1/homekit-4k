# Diagnósticos

Cada evento tiene timestamp, severity, component, stage y puede tener cameraId,
cameraName, sourceId, sessionId, protocol, errorCode y details. Las causas y
stacks de errores se conservan redactados en los logs descargables y en el sink
de consola; los datos sensibles pasan por SecretRedactor antes de guardarse.
Un mensaje nativo sin contexto se registra como `origin: unknown`, sin cameraId.
No se instala un callback global asociado arbitrariamente a la primera cámara.

Retención de logs en vivo (versión 0.6.28): un historial JSONL global y uno
independiente por cámara, hasta 10.000 eventos por historial, con límite de 4
MiB por historial y 8 KiB por evento. La vista por cámara está en
`LOGS Y DIAGNÓSTICO`; la vista combinada está en `DIAGNÓSTICO GLOBAL`. Ambas
permiten actualizar una vista previa y descargar hasta 10.000 eventos como
`.log.txt`. El historial vive en memoria y se reinicia cuando el plugin vuelve
a iniciar. NORMAL, VERBOSE y TRACE controlan el detalle; TRACE desde la interfaz
dura 30 minutos y luego restaura el modo anterior. Las URLs temporales de
descarga duran 10 minutos.

Rate limiting: clave por cámara/origen, componente, etapa y código o mensaje
normalizado. Primera aparición inmediata, resumen como máximo cada 30 segundos
al recibir repeticiones, contador acumulado, primera y última aparición. Flush
al apagar. Máximo 256 grupos; eventos recientes en ring buffer de 500 entradas.
TRACE sigue sujeto a los límites de seguridad. No se crean archivos de log
continuos: la retención del sink de Camera.UI pertenece al host.

Modos OFF/NORMAL/VERBOSE/TRACE: globales o por cámara. TRACE exige 15/30/60 min;
el nivel efectivo vuelve automáticamente al anterior por comparación del reloj
en cada consulta/evento, sin temporizador permanente. Las opciones de la UI
aplican siempre una duración; la API de núcleo permite NORMAL/VERBOSE permanentes.

Exportación: ZIP con manifest.json, environment.json, cameras.json, sessions.json,
errors.json, video-diagnostics.json, plugin.log (JSONL), diagnostic-summary.txt. Límite de 8 MB antes y
después de comprimir; retención de tres exportaciones. Los límites de redacción
pueden truncar arrays muy grandes; la Fase 1 no ofrece un archivo histórico total.
Futuros audio/video/HKSV/RTP reports requieren nuevos contratos y mediciones.

Los estados VERIFIED_PASSTHROUGH, REMUX_REPACKETIZATION, VIDEO_TRANSCODING,
AUDIO_ONLY_TRANSCODING y UNKNOWN_NOT_VERIFIED siguen siendo estados separados.
Fase 3 añade `video-diagnostics.json` con inspecciones sanitizadas, planes y
evidencia estructurada. No guarda URL, SDP, payload, imágenes ni frames. Eventos
de otra sesión no prueban passthrough: la traza y comparación deben compartir
sessionId. Códec, resolución, reproducción o poca CPU no lo promueven.

Las correcciones reales de Opus, AAC, temporización, WebRTC y SFrame están fuera
de esta fase. Los tests y ejemplos son desarrollo; no validan cámaras físicas.

## Fase 2

El manifest exportado identifica phase=2. environment.json obtiene Node/Electron
del proceso actual y versiones Camera.UI/SDK mediante resolución de módulos del
host, leyendo únicamente sus package.json; no inicia el servidor. Si no se puede
resolver una versión queda null. En el harness de desarrollo Camera.UI sigue null.
Los ejemplos phase1-output.json son evidencia histórica de Fase 1.

Los errores ADMIN_ACTION_FAILED conservan la causa y el campo que falló. La
agrupación ahora distingue también sensor, fuente, sesión, severidad y origen;
no mezcla eventos de sensores diferentes. El modo persistido conserva OFF,
NORMAL, VERBOSE y el vencimiento de TRACE de 15/30/60 minutos. La expiración se
aplica al consultar o registrar; no existe un temporizador que mantenga el proceso
vivo. Las pruebas con reloj controlado no equivalen a esperar 15 minutos en host.

Un bundle generado por tests o smoke conserva su condición de harness: su mera
existencia no demuestra que lo haya exportado Camera.UI real. Ver el informe de
Fase 2 para esa evidencia específica.

En el laboratorio Camera.UI 2.3.0 del MacBook se generó un ZIP desde el Admin
autenticado después de cargar HAP con el proveedor portable. `unzip -t` pasó y
los siete archivos definidos arriba están presentes. El environment registra
Camera.UI 2.3.0, SDK 1.4.0, Electron 44.4.5, Node 24.21.0, OpenSSL 0.0.0 y
`hapInspection.cryptoProvider=PORTABLE`; cámaras y sesiones son arrays vacíos.
Incluye errores de validación controlados con `ADMIN_ACTION_FAILED`, causa
`Unknown camera ID`, y el resumen rate-limited con occurrences=2, first y last.
El archivo permanece en almacenamiento privado local, fuera del repositorio.

## Diagnóstico de audio — Fase 4

El bundle añade audio-diagnostics.json: runId, attemptId, sessionId, fixture
SHA/manifest SHA, códecs, tasas, canales, reloj, timestamps, muestras AAC,
clasificación y causas. Todos los intentos se conservan, incluidos UNKNOWN.
Un reloj válido no demuestra pitch correcto: la señal permanece pendiente de
decodificación independiente hasta que el laboratorio verifica el audio real.
No se exportan payloads, grabaciones, rutas locales, URLs, claves ni frames.
Las muestras sintéticas temporales se separan físicamente del directorio de
diagnósticos y se eliminan al terminar las mediciones.

## MQTT y PTZ

El estado administrativo de MQTT informa si hay broker configurado/conectado,
el prefijo de discovery, el tema base y los conteos de entidades y switches PTZ;
omite usuario/contraseña. Fallos del broker, discovery o comandos se agrupan
bajo el componente `mqtt`, sin registrar el payload de comandos ni credenciales.
El estado PTZ incluye capabilities declaradas, las cinco posiciones guardadas,
cuáles participan en patrulla, la posición predeterminada y el valor persistido
`patrolEnabled`. Este estado confirma el ciclo de control del plugin, no que la
cámara haya terminado físicamente de moverse. No se guarda video en los
diagnósticos. La vista en vivo junto al joystick queda bloqueada por
`BLOCKED_BY_CAMERA_UI_ADMIN_SDK`.
