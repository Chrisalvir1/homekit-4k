# Notas de cambios para próxima actualización (borrador `0.7.3`)

Resumen de las correcciones implementadas, verificadas y desplegadas en desarrollo sobre `HOMEKIT 4K` para la siguiente versión.

---

## 1. Luces / Flash en Home Assistant vía MQTT para todas las cámaras

### Problema resuelto
- Las cámaras Vimtag con luz blanca (`Luz blanca Vimtag`) solo adjuntaban el servicio `Lightbulb` al accesorio de HomeKit (`CameraAccessoryManager.attachVimtagLight`), pero no se exportaban al puente MQTT de Home Assistant (`MqttPtzBridge`).
- Además, cuando la opción **«Exportar solo avisos de voz»** (`speakerAlertsOnly`) estaba activa, `MqttPtzBridge` suprimía también las entidades `light` nativas de Camera.UI para el resto de cámaras.

### Cambios realizados
- [`src/accessories/CameraAccessoryManager.ts`](../src/accessories/CameraAccessoryManager.ts):
  - Se añadieron `vimtagLightCameras()`, `onVimtagLightsChanged()`, `onVimtagLightStateChanged()` y `setVimtagLight(cameraId, enabled)` para exponer las luces Vimtag activas y mantener sincronizado su estado entre HomeKit y MQTT.
  - Al cambiar el estado desde HomeKit (`onSet` / `onGet`) o desde MQTT, ambos lados se actualizan en tiempo real.
- [`src/mqtt/MqttPtzBridge.ts`](../src/mqtt/MqttPtzBridge.ts):
  - Publica el descubrimiento Home Assistant (`<discoveryPrefix>/light/<id>/config`, `schema: 'json'`, `supported_color_modes: ['onoff']`) bajo el dispositivo de la cámara (`homekit4k_camera_<id>`), junto con disponibilidad y estado `{"state":"ON"|"OFF"}`.
  - Procesa comandos en `<baseTopic>/entities/<id>/set` y limpia las entidades retenidas si la cámara se despublica.
  - Exporta tanto las luces nativas (`entity.domain === 'light'`) de todas las cámaras como `Luz blanca Vimtag` incluso cuando `speakerAlertsOnly` está habilitado.
- [`tests/mqtt-ptz.test.ts`](../tests/mqtt-ptz.test.ts):
  - Pruebas unitarias de descubrimiento, comandos MQTT, sincronización con HomeKit, limpieza de entidades removidas y exportación de luces con `speakerAlertsOnly: true` (5/5 pruebas pasando).

---

## 2. Recuperación automática de audio en grabación HKSV (todas las cámaras HEVC)

### Problema resuelto
- Cuando la fuente de video principal (`stream_1`) levantaba antes que la fuente de audio secundaria (`stream_2`), `AudioOnlyFmp4Session` activaba `silentAudioFallback: true` (`anullsrc`).
- Si `stream_1` se mantenía estable, el proceso FFmpeg de grabación nunca se reiniciaba y seguía grabando clips mudos indefinidamente aunque `stream_2` ya estuviera transmitiendo audio real.

### Cambios realizados
- [`src/recording/CameraUiHdsRecordingDelegate.ts`](../src/recording/CameraUiHdsRecordingDelegate.ts):
  - Detecta `silentAudioFallback: true` desde los diagnósticos de sesión (`rtsp-input` / `ffmpeg-started`) y programa un reintento automático cada **2 minutos** (`silentAudioRetryMs`, por defecto `120_000` ms).
  - Si hay una subida de clip HKSV activa (`consumers.size > 0` o `activeStreamId !== undefined`), pospone el reinicio 15 s para no cortar la grabación en curso.
- [`tests/hksv-recording.test.ts`](../tests/hksv-recording.test.ts):
  - Prueba unitaria que verifica el reinicio automático tras caer en `silentAudioFallback` (13/13 pruebas pasando).

---

## 3. Fallback de audio en stream en vivo HEVC (`LocalRtpDelegate`)

### Problema resuelto
- En cámaras HEVC con fuente de audio separada (`stream_2`), si `stream_2?audio=pcma` fallaba al iniciar (por ejemplo `404 Not Found` / `codecs not matched` en `go2rtc`) o se desconectaba en vivo, `LocalSecureVideoRtpDelegate` abortaba toda la sesión y HomeKit quedaba cargando sin video.

### Cambios realizados
- [`src/hksv3/LocalRtpDelegate.ts`](../src/hksv3/LocalRtpDelegate.ts):
  - Si falla `audioInput.startStream(...)` sobre la fuente secundaria (`stream_2`), registra `audio-source-fallback` y hace fallback automático al audio de la fuente principal (`source.generateRTSPUrl({ video: false, audio: 'pcma', backchannel: false })`).
  - Si la fuente de audio secundaria emite `onError` u `onEnded` durante una sesión activa, cierra solo la pista de audio secundaria sin interrumpir el video en vivo.
- [`tests/hksv3-local-rtp-protocol.test.ts`](../tests/hksv3-local-rtp-protocol.test.ts):
  - Prueba unitaria del fallback a la fuente principal cuando falla la fuente de audio separada (10/10 pruebas pasando).

---

## 4. Notas operativas y comportamiento observado (Mac mini / Vimtag)

- **Corte de audio durante movimiento PTZ (`JARDIN-VIMTAG` y `VIMTAG COCHERA`)**:
  - Comportamiento propio del firmware de las cámaras Vimtag PTZ: al girar los motores paso a paso (seguimiento automático o PTZ manual), el firmware aplica supresión de ruido de motor (*noise gate* / *AGC squelch*) y silencia/pausa la emisión de audio AAC hasta que el motor se detiene. No es provocado por `HOMEKIT 4K` ni por Camera.UI.
- **Límite de sesiones RTSP en Vimtag**:
  - Las cámaras Vimtag soportan pocas sesiones RTSP simultáneas (2–3). Para evitar saturación y errores `EOF`, Home Assistant (`192.168.110.147`) debe consumir el restream de `go2rtc` de la Mac mini (`rtsp://admin:admin@192.168.110.62:2101/<stream>`) en lugar de conectarse directamente a la IP de cada cámara.
- **Resiliencia ante cambios de IP / cortes de luz**:
  - Configurar IP estática en Ethernet (`192.168.110.62`) en la Mac mini y apuntar `Nooie IPC100D` a `rtsp://127.0.0.1:8554/nooie-ipc100d` evita desconexiones si Ethernet tarda en recibir DHCP tras un corte eléctrico.
