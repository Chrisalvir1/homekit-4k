# Diagnósticos

Cada evento tiene timestamp, severity, component, stage y puede tener cameraId,
cameraName, sourceId, sessionId, protocol, errorCode y details. Las causas de
errores se conservan estructuradas y redactadas; los stacks no se exportan.
Un mensaje nativo sin contexto se registra como `origin: unknown`, sin cameraId.
No se instala un callback global asociado arbitrariamente a la primera cámara.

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
errors.json, plugin.log (JSONL), diagnostic-summary.txt. Límite de 8 MB antes y
después de comprimir; retención de tres exportaciones. Los límites de redacción
pueden truncar arrays muy grandes; la Fase 1 no ofrece un archivo histórico total.
Futuros audio/video/HKSV/RTP reports requieren nuevos contratos y mediciones.

Los estados VERIFIED_PASSTHROUGH, REMUX_REPACKETIZATION, VIDEO_TRANSCODING,
AUDIO_ONLY_TRANSCODING y UNKNOWN_NOT_VERIFIED existen como contratos. El
verificador inicial siempre devuelve UNKNOWN_NOT_VERIFIED. Misma resolución,
códec, reproducción o poca CPU no permiten promoverlo.

Las correcciones reales de Opus, AAC, temporización, WebRTC y SFrame están fuera
de esta fase. Los tests y ejemplos son desarrollo; no validan cámaras físicas.
