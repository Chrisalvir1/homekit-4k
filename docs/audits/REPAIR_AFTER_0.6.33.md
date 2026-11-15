# Reparación local tras v0.6.33

Estado: preparado para v0.6.34. Los registros del usuario corresponden al paquete instalado v0.6.33.

## Cambios

- Se restauró la base de procesamiento multimedia de v0.6.32. AAC-ELD Live y AAC-LC recording conservan sus rutas originales.
- Se eliminó la fabricación de dimensiones y evidencia HEVC cuando Camera.UI devuelve UNAVAILABLE. La publicación espera mediciones reales.
- La reconciliación solo reconstruye accesorios ante cambios confirmados por un sondeo disponible; no trata declaraciones o fallos de sondeo como cambios de códec.
- Antes de cerrar/reemplazar un accesorio, se guarda ControllerStorage antes de cancelar su guardado pendiente. Esto evita perder cambios recientes de Active/RecordingAudioActive por el debounce. No fuerza audio sobre una elección guardada.
- La recuperación HDS refresca la fuente con probeStream(refresh=true), resuelve las referencias actuales y conserva una sola operación de sondeo pendiente. Reintenta con espera progresiva hasta60s; desactivar/cerrar cancela el temporizador. Un productor terminado se cierra antes de iniciar otro y se descarta su prebuffer. Si entrega init pero deja de emitir fragmentos45s, se cierra y recupera sin mantener un proceso atascado. El backoff solo se reinicia cuando llega un fragmento.
- El resondeo manual se ejecuta como trabajo en segundo plano, deduplicado por cámara. La interfaz confirma solicitud, no publicación final, y usa la fuente configurada actual. Los fallos permanecen en diagnóstico.
- Se registran cambios del indicador de audio de grabación.

## Evidencia y límites

Tapo C402: el log muestra AAC inicialmente, republicaciones posteriores y luego audio deshabilitado. El guardado pendiente era un riesgo real en el código; el registro no prueba que fuera la única causa del cambio observado.

Cochera: el RTSP local de vídeo stream_1 devuelve404; stream_2 se usa como audio. El plugin ahora solicita refresco al host antes de recuperar, pero no puede garantizar reparar una fuente que Camera.UI/go2rtc no consiga abrir. No se inventan codecs ni se cambian automáticamente las fuentes del usuario.

La suite local valida software, no grabación física en iCloud ni recuperación de alimentación en el host del usuario. AAC-ELD real requiere el FFmpeg de Camera.UI con ese encoder.

## Verificación local

- FFmpeg real:12 pruebas H.264 correctas y4 HEVC correctas.
- Bundle Camera.UI y smoke finales correctos; el smoke usa inyección SDK simulada, no un host físico.
- Suite completa final:304 pruebas,297 correctas,7 omitidas,0 fallos; incluye productor detenido45s, recuperación404, backoff, desactivación y fuente reemplazada. Build, tipos y lint correctos.
