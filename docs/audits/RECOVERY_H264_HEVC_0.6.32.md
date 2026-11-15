# Auditoría de grabación H.264 y HEVC — v0.6.32

Base exacta GitHub: e71e2d0e0d94a3be7f8102e085cd544cf8d73a4e. Sin cambios productivos.

Captura: 14 noviembre 2026, 21:34–23:25 Costa Rica. El archivo log-2 es prefijo exacto de log-3; contabilizar solo log-3. No contiene arranque/apagón, no demuestra causalidad del corte eléctrico.

## Evidencia

- H.264: 136 eventos h264-recording-failed; dimensiones distintas, watchdog sin medios y parámetros H.264 incompletos. 174 hds-stream-end, 108 sin fragmentos; 107 de estos no marcados aborted.
- HEVC: 625 hds-stream-end, 620 sin fragmentos; 246 sin fragmentos no marcados aborted. Los abortados también pueden ser cierre del controlador: no equiparar todo cierre con fallo interno.
- HEVC: 250 audio-input-fallback por input-closed (220 en cámara ffd37848…, 30 en c0abed4c…). La causa registrada es entrada RTSP inválida, no prueba de defecto de audio. Se intenta vídeo con audio sintético sin resolver la causa de apertura del vídeo. 246 errores HDS sin estructura JSON: Recording FFmpeg ended.
- HEVC: otras cámaras registran inicio de stream y luego cierre abortado sin fragmentos (p.ej. c47abc56…:186;25237d2a…:91). No atribuir esos cierres a la misma causa sin código de cierre/controlador.
- 2 errores Fragment timeout. Un error hap-hksv3 audio-transcode en la ruta live. No hay evidencia de fallo de licencias.

## Hallazgos de código

1. CameraUiHdsRecordingDelegate compartido: startSession limpia y lanza si inicio falla; no agenda recuperación propia. collect agenda un reinicio tras1s, pero si ese inicio falla solo reporta session-restart-failed. Espera nueva solicitud/configuración para otro intento.
2. HEVC AudioOnlyFmp4Session no tiene watchdog después del init: proceso vivo sin stdout puede quedar esperando para siempre; nextFragment falla tras30s pero no invalida/reconstruye productor. H.264 sí dispone de watchdog30s, sin resolver por sí solo datos obsoletos.
3. HEVC triggerFallback se ejecuta para cualquier cierre de entrada previo a init; etiqueta como audio y cambia a silencio aunque error sea RTSP/vídeo. No arregla la entrada inválida.
4. HEVC directCameraRtspUrl se resuelve al publicar y se captura como inputOverride para grabación y live RTP. No se renueva al reintentar; si cambia endpoint/ruta/credencial se reutiliza hasta reconstruir. Posible contribuyente, no demostrado por captura.
5. scheduleSourceReconcile depende de eventos y reinicia su timer en cada evento. Consulta fallida no reprograma; no hay comprobación periódica de salud del productor. Si codec/resolución no cambian solo actualiza inspection/status: no reinicia stream detenido ni vuelve a resolver endpoint directo.
6. H264RecordingSession valida tamaño real contra videoPlan capturado al publicar; fallo no solicita reconciliar fuente. Un nuevo intento puede repetir mismo plan incorrecto.
7. Re-publicación por cambio de fuente: exportEnabled se pone false antes del publish; si publish falla queda false y reconcile no agenda recuperación general aquí. Otros recorridos tienen reintentos limitados: no garantiza recuperación permanente.

## Plan de reparación definido en la auditoría inicial

Recuperación compartida con exclusión por cámara, cancelación al desactivar, espera progresiva y reintentos mientras usuario mantenga exportación. Vigilar fragmentos reales HEVC/H264, invalidar productor bloqueado, resondear y renovar fuente después de fallos de entrada/dimensiones; preservar identidad y pairing. Diferenciar fallo vídeo/RTSP de audio, no ocultarlo bajo fallback silencioso. Registrar causa de cierre HDS para separar fallo de cancelación normal de Apple. Validar recuperación de ambos codecs tras fallo al inicio, corte durante grabación y reconexión sin cambio de metadatos.

## Reparaciones locales

- El delegado HDS compartido reintenta inicio y reinicio con espera1–60s mientras la grabación siga activa. El contador vuelve a cero al recibir fragmentos. Cierra y libera el productor anterior antes de reintentar; cancela al desactivar/cerrar.
- Vigila la llegada de fragmentos después del init en ambos codecs. Un productor detenido30s se invalida y reconstruye. Los errores de petición se registran estructurados y no invalidan una sesión posterior; los consumidores se cierran al sustituir productor para no mezclar clips.
- La grabación HEVC resuelve de nuevo el endpoint directo al iniciar cada productor; conserva rutas SDK separadas de audio y vídeo cuando no hay dirección directa. H264 obtiene la URL del source actual de Camera.UI.
- La caída genérica de RTSP/vídeo ya no activa silencio sintético: se informa y recupera la entrada real. Se conserva fallback de audio únicamente ante un error explícito de mapa de audio ausente.
- Fallos de grabación solicitan reconciliar códec/resolución. Consultas fallidas/incompletas vuelven a intentarse; eventos frecuentes no posponen indefinidamente el sondeo.
- La publicación automática sigue reintentándose tras apagones largos (espera hasta60s), respeta desactivación incluso si un sondeo estaba en curso, y evita competir con la cola de aprovisionamiento.
- Un fallo de publicación en una cámara al iniciar no interrumpe la recuperación de las demás. Las reconstrucciones conservan identidad/PIN y emparejamiento; no se borran registros HAP.

No se atribuyen todos los cierres abortados de Apple a un único defecto, ni se garantiza que una cámara o red inaccesible pueda producir grabaciones. El audio live HEVC usa su ruta propia; su único error de transcodificación registrado no demuestra la misma causa que las grabaciones fallidas. Sin prueba física en la instalación del usuario.

## Verificación de las reparaciones

- `npm run build`, `npm run typecheck`, `npm run lint` y `git diff --check`: correctos.
- Suite normal final: 309 pruebas contabilizadas, 300 pasan, 9 opcionales omitidas, 0 fallos. Incluye recuperación para ambos codecs, parada durante inicialización, publicación después de más de seis intentos, sondeo fallido repetido, conservación de identidad/PIN/pareado y parada del usuario durante una consulta en curso.
- Pruebas reales H264 con FFmpeg Linux: 12 pasan, incluida normalización de siete formatos de audio y grabación AAC-LC.
- Pruebas reales HEVC con fixture sintético: copia de vídeo sin alterar VCL, audio AAC/Opus, fallo real de entrada sin fallback silencioso y recuperación automática que entrega fragmentos tras una primera apertura fallida.
- Bundle Camera.UI construido y extraído/cargado mediante `smoke:bundle`: correcto, con runtime HAP fijado y sin documentos de auditoría dentro del paquete.
- Una ejecución opcional de toda la suite con el FFmpeg de Linux detectó dos pruebas AAC-ELD incompatibles con ese ejecutable (`frame_length`/libfdk_aac). No se alteró la política de audio nativo para ocultar esa incompatibilidad. Se requiere el binario real de Camera.UI para verificarlas. La suite normal las omite expresamente.
- Se ajustó una prueba previa del resolvedor FFmpeg que suponía ausencia de binarios en Linux, aunque el código ya admitía `/usr/bin/ffmpeg`. No se cambió ese resolvedor de producción.
- Se repitió la suite en secuencia después de detectar que reconstruir el runtime vendorizado durante pruebas podía retirar temporalmente archivos cargados por otros procesos. Resultado secuencial: 0 fallos.

Estado: reparaciones locales en `fix/recording-recovery`, basadas en v0.6.32. No versión nueva, commit, push ni tag. No se reprodujo un apagón con cámaras físicas ni se probó el almacenamiento iCloud de Apple.


## Segunda auditoría solicitada

Se encontraron y corrigieron casos adicionales antes de publicar:

1. El cierre tardío de una petición HDS podía liberar el identificador reutilizado por otra. Ahora cada petición tiene identidad propia y cancelación independiente, también mientras espera que arranque la cámara.
2. El desbordamiento de la cola de un cliente lento se trataba como fallo del productor. Ahora cierra esa petición sin reiniciar un productor sano.
3. Errores al leer la configuración dentro de un callback de reintento podían dejar de reintentar o producir rechazos no manejados. Se registran y reprograman; se respeta el stop del usuario.
4. Una escritura fallida al reconciliar una nueva resolución podía ocurrir después de retirar el accesorio. La intención se persiste antes de retirar el accesorio; errores posteriores no suprimen el reintento.
5. El productor HEVC conservaba objetos SDK de fuentes anteriores a la caída cuando no había endpoint directo. Obtiene de nuevo los objetos actuales de vídeo y audio en cada arranque.
6. Un error de persistencia al recuperar un patrullaje podía detener el arranque del resto de cámaras. Se registra por cámara y continúa con las siguientes.

Pruebas específicas añadidas para estos casos. `npm run check` final (build, tipos, lint y suite): 300 pasan, 9 opcionales omitidas, 0 fallos. La verificación física y AAC-ELD con el FFmpeg real de Camera.UI siguen pendientes. Las correcciones continúan locales, sin cambio de versión ni publicación.


## Auditoría final y preparación de v0.6.33

Se integró main8d16185, incluidas sus actualizaciones de tipos Node y workflows, sobre la base auditada0.6.32. Último hallazgo reparado: el resultado sin códec de un sondeo automático también debe serializarse con la desactivación del usuario; se añadió una regresión que guarda el stop entre la lectura y la actualización.

Versión preparada0.6.33. Comprobación final: build/tipos/lint correctos, 310pruebas (301pasan,9opcionalesomitidas,0fallos) en Node22.23.5,24.19.0,26.13.1; H264real12 y HEVCreal6 pasan. Peer dependencies sin conflictos y audit sin vulnerabilidades conocidas. El permiso de publicación lo otorgó el usuario después de estas auditorías. El estado de publicación se registra en la memoria de trabajo; las limitaciones físicas y de AAC-ELD siguen vigentes.
