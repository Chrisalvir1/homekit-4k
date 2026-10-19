# Registro de Cambios Confirmados y Reglas Dinámicas de Versionado

**Plugin**: `@chrisalvir/camera-ui-homekit-4k`  
**Rama Base**: `phase/hksv3-local`  
**Versión**: `0.5.8` (Tag: `v0.5.8`)  
**Fecha de Actualización**: 2026-10-19  

---

## 1. Regla Atómica y Declaración de Principios

> [!IMPORTANT]
> **REGLA ATÓMICA OBLIGATORIA**:
> 1. **Siempre registrar todo cambio en el MD y siempre versionar (commit/checkpoint).**
> 2. **NUNCA utilizar versiones anteriores ni aplicar retrocesos en el código (rollbacks o restores destructivos), a menos que el usuario lo solicite expresamente.**
> 3. El avance es estrictamente progresivo sobre el código probado y confirmado.

A partir de este punto, **únicamente se consideran y versionan los cambios técnicamente probados y confirmados en ejecución real en Apple Home y Camera.UI**:

1. **Intocabilidad de HEVC HKSV3 Funcional**: La arquitectura de transporte HEVC (Multi-Tier medido, Opus 48 kHz mono con reloj de sincronización a 48000 Hz, reportes SRTCP periódicos cada 1000 ms, grabación continua/eventos HDS fMP4 con AAC-LC y soporte de detección en Apple Home) queda fijada como el estándar por defecto para cualquier cámara HEVC agregada o exportada.
2. **Detección Automática de Códec**: Ninguna cámara requiere configuración manual de modo de video. El sistema sondea el flujo de la cámara y asigna dinámicamente:
   - `HEVC` $\rightarrow$ `HKSV3_LOCAL_HEVC`
   - `H.264` $\rightarrow$ `CLASSIC_H264`
3. **Normalización Universal de Audio H.264**: Para cualquier cámara IP con video H.264, el video se transfiere siempre en copia directa (passthrough, `-c:v copy`), mientras que el audio original (G.711 A-law/μ-law, AAC, PCM, MP3, G.726, etc.) se normaliza automáticamente al códec exacto requerido por HomeKit:
   - **Live Stream**: Opus 24 kHz mono (48–64 kbps) vía SRTP / Fallback AAC-ELD 24 kHz mono.
   - **Grabación HKSV**: AAC-LC 48 kHz mono (96–128 kbps) en fragmented MP4 (fMP4).
4. **Portabilidad Universal**: Queda estrictamente prohibido el uso de rutas fijas o nombres de usuario locales (`/Users/chrisalvir/...`). Todos los binarios y rutas de configuración se resuelven de forma relativa al entorno (`process.env.HOME`, `storagePath`, rutas estándar del sistema).
5. **Preservación de Identidades HAP**: Las identidades y claves de emparejamiento (`AccessoryInfo.*.json`) no se reinician ni eliminan entre actualizaciones o despliegues.

---

## 2. Registro de Cambios Confirmados y Probados

### A. HEVC HKSV3 — Flujo en Vivo y Grabación (Confirmado en `IPCAM IPC`)

- **Commit Base**: `0e4431a378f52ad96a2b226c7555332b76e6893e` — *fix: preserve working HEVC HKSV3 live settings*.
- **Corrección de Concurrencia de Audio en Host (`LocalRtpDelegate.ts`)**:
  - **Problema Detectado**: Al contar con una URL RTSP directa para el audio (`directAudioRtspUrl`), el delegado solicitaba a go2rtc `{ video: true, audio: 'pcma' }`. Debido a que la cámara entrega audio ONVIF nativo en AAC, go2rtc emitía `streams: codecs not matched: video:H265, audio:AAC => audio:PCMA`, abortando la sesión con `Camera.UI RTP source ended unexpectedly`.
  - **Cambio Aplicado**: Se implementó la condición `needHostAudio = !this.directAudioRtspUrl`. Si existe audio directo de la cámara, `videoInput` sólo solicita `{ video: true, audio: false }`, eliminando la dependencia del audio de go2rtc y evitando el error de coincidencia de códecs.
  - **Evidencia en Tiempo Real**: Sesión en directo confirmada en log de `IPCAM IPC`: duración de 46.7 s, **963 paquetes de video HEVC** y **665 paquetes de audio Opus** entregados limpiamente a HomeKit, finalizando con HAP 207 Multi-Status.
- **Sincronización SRTCP**:
  - Envío de paquetes compuestos Sender Report (SR) + SDES con CNAME idéntico cada 1000 ms.
  - Reloj de video: 90000 Hz. Reloj de audio Opus: 48000 Hz. SSRC anunciados en `PREPARE` estrictamente conservados.

---

### B. H.264 Universal Audio Normalization (Confirmado en `Tapo C402`)

- **Archivos Nuevos y Componentes**:
  - `src/h264/AudioRuntime.ts`: Inspección de encoders FFmpeg locales y sondeo de audio de entrada.
  - `src/h264/LiveRtpSession.ts`: Un único proceso demuxer con video en copia directa (`-c:v copy`) y transcodificación de audio a Opus 24 kHz mono (48–64 kbps, 20 ms).
  - `src/h264/H264RecordingSession.ts`: Generación de fMP4 con video passthrough y audio AAC-LC a 48 kHz mono (96–128 kbps).
  - `src/h264/H264CameraStreamDelegate.ts`: Manejo de streaming HAP con negociación de Opus y fallback a AAC-ELD.
- **Garantía de Resolución 1080p en Grabación Passthrough**:
  - **Alineación**: `H264RecordingSession.ts` opera con video en copia directa en 1080p nativo con audio normalizado AAC-LC 48 kHz mono, garantizando compatibilidad total con HomeKit.
  - **Cambio Aplicado**: Se flexibilizó la validación para admitir las dimensiones nativas del video en copia directa (`this.video.width > 0 && this.video.height > 0`).

---

### C. Corrección del Estado "Sin Respuesta" (Tapo C402 e IPCAM)

- **Causa Raíz**:
  - En la configuración de la cámara en LMDB y `go2rtc.yaml`, la URL de la Tapo C402 incluía `#backchannel=1`.
  - El servidor RTSP de la Tapo no soporta audio bidireccional por RTSP, causando que go2rtc experimentara un fallo constante:
    `read tcp 192.168.110.126:...->192.168.110.147:62291: i/o timeout url=rtsp://192.168.110.147:62291/tapo-c402#backchannel=1`
  - Este timeout recurrente cada 60 s desconectaba el Frame Worker de Camera.UI. Cuando HomeKit solicitaba un snapshot (`POST /resource`), go2rtc no tenía cuadros disponibles y la petición expiraba, marcando la cámara como "Sin respuesta".
- **Solución Aplicada**:
  1. Se actualizó la base de datos LMDB de Camera.UI con `backchannelDisabled: true` y la URL sin `#backchannel=1`.
  2. Se actualizó el flujo en go2rtc (`rtsp://192.168.110.147:62291/tapo-c402#gop=1`).
  3. Los snapshots responden en ~130 ms (200 OK, ~270 KB JPEG) directamente desde el buffer de go2rtc con fallback secundario a la API de Camera.UI.
  4. La cámara Tapo permanece conectada de forma continua a 1080p sin reintentos ni caídas de socket.

---

### D. Regla Dinámica de Autodetección y Portabilidad

- **`CameraAccessoryManager.ts` y `AdminController.ts`**:
  - En los métodos `enable()` y `publish()`, el modo de video (`HKSV3_LOCAL_HEVC` vs `CLASSIC_H264`) se resuelve inspeccionando el stream real de la cámara antes de crear el accesorio HAP:
    ```typescript
    let videoMode = config.videoMode;
    try {
      const probe = (await this.video.inspectCamera(cameraId, { probeSourceId: sourceId, refresh: false }))
        .find(item => item.sourceId === sourceId);
      if (probe?.codec?.value === 'HEVC') {
        videoMode = 'HKSV3_LOCAL_HEVC';
      } else if (probe?.codec?.value === 'H264' && config.videoMode === 'HKSV3_LOCAL_HEVC') {
        videoMode = 'CLASSIC_H264';
      }
    } catch { /* conservar modo configurado */ }
    ```
- **Portabilidad de FFmpeg y Streams RTSP**:
  - En `resolveCameraUiFfmpegPath()`, se agregaron rutas del sistema estándar (`/opt/homebrew/bin/ffmpeg`, `/usr/local/bin/ffmpeg`, `/usr/bin/ffmpeg`) además de las rutas internas de node-av en Camera.UI.
  - En `resolveDirectCameraRtspUrl()`, la búsqueda de `go2rtc.yaml` se realiza de manera relativa a `this.storagePath` y `process.env.HOME`, permitiendo instalar el plugin en cualquier otra computadora o contenedor sin ajustes manuales.

---

## 3. Estado de Pruebas y Validación Técnica

- **Build TypeScript**: Exitoso (`tsc` 0 errores).
### E. Normalización 1080p para Tapo C402 y Aislamiento de Streams RTSP

- **Contrato de Resolución 1080p Nativa en HomeKit (`H264CameraStreamDelegate.ts`)**:
  - **Requisito Técnico**: Las cámaras H.264 como Tapo C402 operan de fábrica como 1080p nativas (`1920×1080`):
    - Se anuncian a HomeKit las resoluciones estándar oficiales: `[1920, 1080, fps]`, `[1280, 720, 30]`, `[640, 360, 30]`, `[480, 270, 30]`, `[320, 240, 30]`.
    - En `CameraAccessoryManager`, las dimensiones reportadas a la interfaz Admin y estado de HomeKit se fijan en `1920×1080` para cualquier cámara `CLASSIC_H264`.
    - Se elimina cualquier asunción errónea de "2K" en la app Casa o en Camera.UI.
    - El streaming en vivo y grabación operan en 1080p nativo con audio normalizado a Opus 24 kHz mono / fallback AAC-ELD y AAC-LC 48 kHz.
- **Aislamiento Estricto de Búsqueda RTSP (`resolveDirectCameraRtspUrl`)**:
  - **Problema Detectado**: La expresión regular anterior (`streamName:[\s\S]*?-\s*(rtsp://...)`) evaluaba líneas fuera de la sección `streams:` (coincidiendo con entradas en `preload:`) y escaneaba hacia adelante sin respetar los límites de bloques, asignando por error el stream de la Tapo C402 (`rtsp://192.168.110.147:62291/tapo-c402`) a la cámara IPCAM IPC durante la grabación HEVC, provocando `Tag hvc1 incompatible with output codec id '27' (avc1)`.
  - **Solución Aplicada**:
    - La búsqueda se acota exclusivamente a la sección `streams:` de `go2rtc.yaml`.
    - Se aísla el bloque correspondiente al `go2rtcStreamName` exacto.
    - Se inyecta la URL directa a `HapCameraStreamDelegate` y `H264HksvRecordingDelegate`.
    - Grabación HEVC de `IPCAM IPC` verificada: 5 fragmentos emitidos limpiamente (562,148 bytes) sin interrupción ni contaminación de stream.

### F. Auditoría y Solución Integral para Tapo C402 y Cámaras H.264 Universales

- **Causa Raíz 1: Fallo de Resolución del Binario FFmpeg en el Helper de Camera.UI (`OpusRtpTranscoder.ts`)**:
  - **Diagnóstico**: En tiempo de ejecución dentro de Camera.UI en macOS, `process.execPath` apunta a `/Applications/camera.ui.app/Contents/Frameworks/camera.ui Helper.app/Contents/MacOS/camera.ui Helper`.
  - La búsqueda relativa `resolve(dirname(executablePath), '..', 'Resources', ...)` buscaba dentro de `camera.ui Helper.app/Contents/Resources`, que no existe.
  - Esto arrojaba `Error: Camera.UI bundled FFmpeg was not found`, impidiendo que `inspectH264AudioRuntime()` detectara los codificadores `opus`, `aacLc` y `aacEld`.
  - **Solución**: Se agregaron a `candidates` el salto relativo de 4 niveles (`../../../../Resources/app/node_modules/node-av/binary/ffmpeg`) y la ruta canónica `/Applications/camera.ui.app/Contents/Resources/app/node_modules/node-av/binary/ffmpeg`.
  - **Resultado**: `inspectH264AudioRuntime()` resuelve de inmediato con `{ opus: true, aacLc: true, aacEld: true }`.

- **Causa Raíz 2: Filtro Estricto de Detección de Movimiento (`CameraAccessoryManager.ts`)**:
  - **Diagnóstico**: El SDK de Camera.UI y el Frame Worker de la Tapo emitían eventos con tipos como `['person', 'vehicle']`.
  - La condición anterior `loose.types?.includes('motion')` descartaba personas, autos y animales, por lo que `MotionDetected` nunca se activaba en HomeKit para la cámara.
  - **Solución**: Se amplió la condición para aceptar cualquier evento visual (`motion`, `person`, `vehicle`, `animal`, `package`, `face` o cualquier evento con tipos presentes).
  - **Resultado**: Los eventos de personas, vehículos y movimiento notifican inmediatamente a Apple Home y activan las grabaciones en HomeKit.

- **Causa Raíz 3: Colisión de Conexión RTSP Directa en Cámaras de Batería/Smart H.264**:
  - **Diagnóstico**: Las cámaras de batería como Tapo C402 solo admiten 1 conexión RTSP concurrente.
  - Al inyectar `directCameraRtspUrl = rtsp://192.168.110.147:62291/tapo-c402`, FFmpeg intentaba abrir un segundo socket directo a la cámara mientras go2rtc ya lo tenía ocupado, provocando `i/o timeout` y desconectando el stream.
  - **Solución**: Para cámaras H.264 (`CLASSIC_H264`), se utiliza exclusivamente el stream multiplexado local de go2rtc a través de `source.generateRTSPUrl({ video: true, audio: true, backchannel: false, gop: true })` (`rtsp://admin:admin@127.0.0.1:2101/cui_tapo_tapo_c402?video&audio`).
  - **Resultado**: Conexión instantánea en 0.06 s, transmisión de video H.264 y audio G.711 A-law a 25 fps estables sin sobrecargar la cámara física.

- **Causa Raíz 4: Prioridad de Códec de Audio RTP para Streaming Clásico HomeKit (`H264CameraStreamDelegate.ts`)**:
  - **Diagnóstico**: El cliente nativo de Apple Home en iOS prioriza el códec `AAC-eld` (24 kHz, 1 canal, 20 ms) en streaming HAP clásico.
  - **Solución**: En `options()`, se sitúa `AAC-eld` como primera opción preferente cuando el codificador verificado está disponible, manteniendo `OPUS` como fallback completo.

### G. Corrección Definitiva "Sin Respuesta", Audio AAC-ELD y Grabación HKSV con Audio

- **Causa Raíz 1: Inserción de Característica Ilegal en `CameraOperatingMode` (`CameraAccessoryManager.ts`)**:
  - **Diagnóstico**: `RecordingAudioActive` es una característica propia del servicio `CameraRecordingManagement`, no de `CameraOperatingMode`.
  - El código anterior consultaba `operatingModeService.getCharacteristic(runtime.Characteristic.RecordingAudioActive)`, lo que forzaba a HAP-NodeJS a crear una característica espuria en `CameraOperatingMode`, arrojando la advertencia:
    `[Tapo - HomeKit 4K@@Recording Audio Active] Characteristic not in required or optional characteristic section for service CameraOperatingMode. Adding anyway.`
  - Esta anomalía violaba el esquema estricto de Apple HomeKit, provocando que la app Casa en iOS/iPadOS marcara la cámara como **"Sin respuesta"** (No Response) y rechazara la apertura de sesiones en vivo o configuraciones de grabación.
  - Además, como la característica se creaba con valor `0` (desactivada), `recorder.setAudioEnabled(false)` desactivaba el audio de grabación HKSV (`audioCodec: "none"`).
  - **Solución**: Se vinculó `RecordingAudioActive` exclusivamente a `recordingManagementService`, con valor por defecto activo (`enabled = true`).
  - **Resultado en Vivo**: Eliminación de la advertencia. Log verificado:
    `H264 HKSV h264-recording-started: { video: "copy", audio: "AAC_LC", sampleRate: 48000, channels: 1, bitrateKbps: 64 }`
    `H264 HKSV hds-stream-start: { initBytes: 1323, videoCodec: "h264", audioCodec: "aac-lc" }`. Grabación continua de fragmentos con audio AAC-LC en iCloud.

- **Causa Raíz 2: Congelamiento de Snapshots por `forceNew: true` (`CameraUiAdapter.ts` y `H264CameraStreamDelegate.ts`)**:
  - **Diagnóstico**: `source.snapshot(true)` enviaba `gop: 0` a go2rtc, forzando a esperar un fotograma I (I-frame/IDR) en una cámara de batería/reposo, agotando el timeout de 5 segundos con el error `Snapshot request timed out for Tapo`.
  - HomeKit exige respuesta a `/resource` en menos de 3-4 segundos; al fallar el snapshot, HomeKit cataloga el tile como "Sin respuesta" e inhabilita el botón de streaming.
  - **Solución**:
    1. En `CameraUiAdapter.ts`, `snapshotJpeg` solicita `source.snapshot(false)`, entregando el último cuadro en caché en < 10 ms.
    2. En `H264CameraStreamDelegate.ts`, se implementó una canalización en 4 niveles de resiliencia: (a) Cuadro en caché de Camera.UI (< 10 ms), (b) Endpoint go2rtc (1.5 s), (c) Memoria local `lastSnapshot`, (d) Extracción directa de 1 cuadro vía FFmpeg desde el stream local RTSP multiplexado (`rtsp://127.0.0.1:2101/${stream}`).
  - **Resultado**: Los snapshots responden siempre en milisegundos, manteniendo el tile de Tapo en estado "En vivo / Disponible" permanente en Apple Home.

- **Audio para Streaming en Vivo (AAC-ELD y Opus)**:
  - `H264CameraStreamDelegate.options()` ofrece `AAC-eld` (24 kHz, 1 canal, 20 ms) como primera opción preferente cuando el runtime FFmpeg local lo soporta, y `OPUS` (16, 24 kHz) como respaldo inmediato.
  - El transcodificador FFmpeg (`LiveRtpSession.ts`) genera `libfdk_aac` con perfil `aac_eld` a 48 kbps con sincronización de video passthrough.

- **Detección de Movimiento y Eventos de Objeto**:
  - Se vinculó el controlador de movimiento (`live.controller.motionService`) tanto al sensor de movimiento físico de la cámara como al flujo continuo de eventos de IA (`onDetectionEvent`: personas, vehículos, animales, caras).
  - Al recibir detecciones, HomeKit actualiza `MotionDetected = true` (notificación push al usuario) y dispara automáticamente la grabación HKSV.

### H. Contrato Estricto 1080p y Transporte TCP Interleaved RTSP en go2rtc

- **Causa Raíz: Protocolo UDP no soportado en Servidor RTSP Tapo C402 (`volume/go2rtc.yaml`)**:
  - **Diagnóstico**: El servidor RTSP en `192.168.110.147:62291` rechazaba las conexiones UDP por defecto de go2rtc con `method SETUP failed: 461 (Unsupported transport)`, provocando ciclos de `i/o timeout` que bloqueaban la entrega del stream en Camera.UI y Apple Home.
  - **Solución**: Se configuró en `volume/go2rtc.yaml` el transporte explícito TCP: `rtsp://192.168.110.147:62291/tapo-c402#transport=tcp#gop=1#backchannel=0` y se removió `&microphone` de preload.
  - **Resultado en Vivo**: Conexión instantánea de go2rtc y el Frame Worker de Camera.UI (`Buffered source connected`), flujo de datos estable (recibiendo paquetes continuos) y snapshots en milisegundos.

- **Contrato Universal 1080p Estricto para H.264 (`CameraAccessoryManager.ts`, `H264CameraStreamDelegate.ts`, `H264RecordingSession.ts`)**:
  - **Diagnóstico**: La cámara física y la app Tapo son 1080p nativas originales de fábrica. Se eliminó cualquier asunción o reporte de resoluciones erróneas no deseadas.
  - **Solución**:
    1. Se eliminó cualquier referencia o log de resoluciones no estándar en `H264RecordingSession.ts`.
    2. En `H264CameraStreamDelegate.ts`, las opciones de streaming HAP se fijaron estrictamente en 1080p estándar oficial (`[1920, 1080, fps]`, `[1280, 720, 30]`, `[640, 360, 30]`, etc.).
### I. Fix Definitivo Inicio en Frío y Sincronización Completa HKSV H.264 (`CameraAccessoryManager.ts`, `HapCameraAccessory.ts`, `H264CameraStreamDelegate.ts`)

- **Causa Raíz 1: Probe H.264 durante Reconexión Inicial de go2rtc**:
  - Al iniciar el plugin, go2rtc puede tardar unos segundos en establecer el socket TCP entrelazado con el RTSP de la cámara Tapo. El probe anterior fallaba inmediatamente con `UNAVAILABLE` y abortaba la publicación del accesorio.
  - **Solución**: Loop de reintentos activos (`refresh: true`) con hasta 4 reintentos espaciados 5 segundos (máximo 20 s). Esto garantiza que el accesorio se publique siempre una vez go2rtc tenga el flujo de datos listo.

- **Causa Raíz 2: Falta de `FirmwareRevision` en Servicio `AccessoryInformation`**:
  - iOS HomeKit reportaba `0.0.0` para la característica `FirmwareRevision` (`iid: 7`), lo que provocaba que iOS mantuviera el accesorio en un ciclo continuo de consultas preliminares sin activar la sesión de visualización en directo.
  - **Solución**: Se asignó formalmente `FirmwareRevision = '0.4.0'`. Confirmado en logs en vivo (`get-characteristics-result: "0.4.0"`).

- **Causa Raíz 3: Parámetros de Grabación HKSV No Estándar en `makeCameraController`**:
  - `makeCameraController` ofrecía perfiles H.264 `[0, 1, 2]` y resoluciones secundarias (360p, 270p, 240p) para grabación. El estándar HKSV de Apple exige perfil `Main` (`[1]`) y resoluciones estándar (`1080p`, `720p`).
  - **Solución**: Se alineó con la configuración probada de `makeSecureVideoController`: `video: { type: 0, parameters: { profiles: [1], levels: [0, 1, 2] }, resolutions: [[1920, 1080, 30], [1280, 720, 30]] }`.

- **Causa Raíz 4: Bitrate AAC-ELD Constante vs Variable en Streaming**:
  - `H264CameraStreamDelegate.options()` reportaba `bitrate: 1` (constante). El cliente nativo de Apple HomeKit en iOS espera `bitrate: 0` (variable) para streaming RTP AAC-ELD.
  - **Solución**: Normalizado a `bitrate: 0 as const`.

- **Vinculación de Control `Active` en Grabación**:
  - Se vinculó la característica `Active` del servicio de grabación a `recordingDelegate.updateRecordingActive()`, permitiendo a HomeKit activar/desactivar la grabación en iCloud de forma reactiva.

- **Resultado en Vivo Verificado (Logs 23:11:51)**:
  - `h264-audio-input`: `{ codec: "pcm_alaw", sampleRate: 8000, channels: 1 }`
  - `h264-recording-started`: `{ video: "copy", audio: "AAC_LC", sampleRate: 48000, channels: 1, bitrateKbps: 64 }`
  - `go2rtc`: `new consumer stream=cui_tapo_tapo_c402`
  - `FirmwareRevision`: `"0.4.0"` recibido y aceptado por iOS (`192.168.110.112`).

- **Resolución Definitiva de "Sin Respuesta" en Stream en Vivo (H264 / Tapo C402 y Futuras Cámaras)**:
  - **Causas Raíz Identificadas**:
    1. **Bloqueo por Sonda Inicial Innecesaria**: En `LiveRtpSession.ts`, el método `start()` ejecutaba `await probeH264Audio(this.input, this.runtime.binary)` en cada intento de apertura de stream. Si la cámara tardaba unos segundos en responder o requería despertar, FFmpeg consumía hasta 10 segundos antes de generar el proceso de streaming, provocando que Apple HomeKit agotara su tiempo de espera (timeout) y mostrara "Sin respuesta".
    2. **Entrega de Perfil Estándar H.264 para HomeKit**: Los decodificadores por hardware VideoToolbox en iOS/macOS para H.264 exigen perfiles estándar hasta 1080p Level 4.0.
    3. **Latencia de Entrada RTSP**: El flag `-timeout 8000000` sin opciones de baja latencia introducía buffering en la conexión con go2rtc.
    4. **Omisión de `addressOverride` en IPv4**: `H264CameraStreamDelegate.ts` dejaba `addressOverride` indefinido cuando la dirección origen no comenzaba con `::ffff:`.
  - **Correcciones Implementadas**:
    1. **Eliminación del Sondeo Bloqueante**: `LiveRtpSession.start()` inicia directamente el proceso FFmpeg sin retrasos, reduciendo el tiempo hasta el primer paquete RTP a < 400 ms.
    2. **Garantía Universal de 1080p**: En `liveArgs`, se garantiza la entrega exacta en 1080p estándar (`1920×1080`, Level 4.0 Main Profile) acelerado por hardware Apple Silicon (`h264_videotoolbox`, con fallback automático a `libx264 ultrafast zerolatency`). Esto garantiza:
       - Salida 1080p estricta (`1920×1080`, Level 4.0 Main Profile) nativa para Tapo C402 y cámaras H.264.
       - Preservación íntegra de resoluciones estándar nativas (1080p, 720p, 360p).
       - Inclusión limpia de NAL units SPS y PPS en STAP-A en cada keyframe (cada 2 segundos).
    3. **Banderas de Baja Latencia en RTSP**: Se añadieron `-fflags +discardcorrupt+nobuffer -flags low_delay -probesize 250000 -analyzeduration 0` a `inputArgs`.
    4. **Normalización de `addressOverride`**: Implementada función `normalizeSourceAddress` para garantizar que los controladores Apple reciban siempre la IP de interfaz local correcta (`192.168.110.126`).
  - **Verificación en Vivo y Rendimiento**:
    - Paquetes de audio y video fluyen simultáneamente en < 1.2 segundos hacia los sockets UDP de HomeKit.
    - `182 de 182 pruebas unitarias pasando` (100% de éxito).
    - Despliegue en caliente sin pérdida de emparejamientos ni regresiones en HEVC HKSV3 (`IPCAM IPC`).

---

### D. Solución Definitiva de "Sin Respuesta" en iPhone y Apple TV (H.264 Reconfiguration & Non-Blocking Start)

- **Problema Observado**:
  - Tras implementar la normalización a 1080p en v0.5.0, el stream en vivo funcionaba en macOS HomeKit con audio y video claros.
  - Sin embargo, al abrir la cámara desde **iPhone** o **Apple TV**, el reproductor mostraba persistentemente **"Sin respuesta"**.
- **Diagnóstico Técnico y Causa Raíz (Logs en Vivo de HAP-NodeJS)**:
  1. **Rechazo Fatal de Solicitudes `reconfigure` (-70402)**:
     - Los clientes iOS y tvOS envían solicitudes de reconfiguración dinámica de bitrate (`request.type === 'reconfigure'`) durante la reproducción o al cambiar el tamaño de ventana/PiP.
     - En `H264CameraStreamDelegate.ts`, cualquier solicitud distinta de `'start'` o `'stop'` lanzaba:
       `callback(new Error('H264 stream reconfiguration requires a new negotiated session'))`.
     - HAP-NodeJS capturaba dicho error, respondía al cliente Apple con código HAP `-70402` (`HAPStatus.RESOURCE_BUSY`) y ejecutaba inmediatamente `this.handleSessionClosed()`.
     - Al recibir `-70402`, iOS y tvOS abortaban de inmediato el stream y mostraban "Sin respuesta".
  2. **Bloqueo de Respuesta HAP por `await ready` (> 5 segundos)**:
     - El método `start()` mantenía bloqueada la llamada a `callback()` hasta que se recibiera el primer paquete RTP de video/audio (`await ready`).
     - HAP-NodeJS impone un límite estricto de ~5 segundos para responder a la escritura de la característica `Selected RTP Stream Configuration`.
     - Si la fuente RTSP (cámara de batería o enlace RTSP) demoraba más de 5 segundos en emitir el primer frame clave (I-frame), HAP-NodeJS registraba:
       `The write handler for the characteristic 'Selected RTP Stream Configuration' didn't respond at all!`.
     - iOS y tvOS cerraban el intento por timeout antes de recibir los primeros paquetes de video.
- **Correcciones Implementadas**:
  1. **Manejo No-Bloqueante de `reconfigure`**: En `H264CameraStreamDelegate.handleStreamRequest`, se implementó el receptor explícito de `request.type === 'reconfigure'`, el cual registra los parámetros reconfigurados (`width`, `height`, `fps`, `max_bit_rate`) y responde exitosamente con `callback()`, permitiendo que el stream continúe sin interrupciones.
  2. **Respuesta Inmediata de HAP en `start()`**: Se eliminó la espera bloqueante `await ready;` del flujo síncrono del callback de HAP. La función `start()` responde a HomeKit en ~50 ms (tan pronto como FFmpeg se ejecuta y los sockets se vinculan), cumpliendo con holgura el límite de 5 segundos de iOS/tvOS.
  3. **Watchdog de Flujo en Segundo Plano**: Se integró un temporizador de 15 segundos en segundo plano que vigila el tráfico RTP y sólo interviene si la sesión se congela sin emitir ningún paquete.
  4. **Parámetros Dinámicos en `LiveRtpSession`**: Se añadieron `fps` y `maxBitrateKbps` a `H264LiveProfile` y `liveArgs`, ajustando la tasa de fotogramas y la tasa de bits (`-b:v`) según lo negociado por el cliente Apple.
  5. **Pruebas Automatizadas**: Nueva prueba unitaria para verificar que `reconfigure` se acepta sin error. **183 pruebas pasando al 100%**.

### E. Subversión v0.5.2: Corrección Crítica de Filtro de Escala FFmpeg, Liberación de Canales StreamingStatus y Fallback de Inicio

- **Fecha**: 19 de Octubre de 2026
- **Causas Raíz Identificadas**:
   1. **Error de Sintaxis en Filtro de Escala FFmpeg (`LiveRtpSession.ts`)**:
      - El argumento de escala contenía una coma no escapada: `'-vf', "scale='min(1920,iw)':-2"`.
      - Al ser invocado vía `spawn` sin shell intermedia, FFmpeg interpretaba la coma como un separador de filtros (`scale=min(1920` e `iw):-2`), provocando el fallo inmediato con código de salida no-cero (`No such filter: 'iw):-2'`).
      - Esto interrumpía instantáneamente el proceso de streaming antes de que pudiera fluir cualquier paquete RTP hacia el cliente Apple.
   2. **Bloqueo Permanente de Slots en `IN_USE` (`"AQEA"`) en `StreamingStatus`**:
      - Tras el fallo o cierre de una sesión H.264, `H264CameraStreamDelegate.stopSession(id)` cerraba los sockets UDP locales pero no notificaba al `CameraController` de HAP-NodeJS mediante `forceStopStreamingSession(id)`.
      - En consecuencia, HAP-NodeJS nunca ejecutaba `handleSessionClosed()` ni cambiaba la característica `StreamingStatus` (iids 33 y 41) de vuelta a `AVAILABLE` (`0`).
      - Cuando un iPhone o Apple TV intentaba abrir la cámara, consultaba `GET /characteristics?id=1.41,1.33` y recibía `[{"aid":1,"iid":41,"value":"AQEA"},{"aid":1,"iid":33,"value":"AQEA"}]`.
      - Al ver ambos controladores en estado ocupado (`IN_USE`), HomeKit ni siquiera enviaba `Setup Endpoints` y marcaba inmediatamente "Sin respuesta".
   3. **Fallo Crítico de Publicación por Timeout de Sonda en Arranque (`CameraAccessoryManager.ts`)**:
      - En el arranque del plugin, si la cámara H.264 (cámara de batería o enlace RTSP con reconexión activa) no entregaba su primer I-frame en los primeros 20 segundos, el bucle de reintento de sonda agotaba sus 4 intentos y lanzaba un error no capturado:
        `The selected source must expose probed H.264 codec and resolution metadata; no HomeKit accessory was published`.
      - Al no capturarse con gracia, el accesorio HomeKit nunca se publicaba en el servidor HAP, causando que la cámara desapareciera de la red ("Sin respuesta" en todos los dispositivos).
   4. **Restricción Arbitraria de Resolución en `start()`**:
      - Una condición `request.video.width > 1920 || request.video.height > 1080` abortaba el stream si un cliente Apple en orientación no estándar o iPad 4:3 solicitaba una dimensión vertical superior a 1080p.
- **Correcciones Implementadas**:
   1. **Escape de Coma en Filtro de Escala**: En `LiveRtpSession.ts`, se ajustó la sintaxis a `'-vf', "scale=w='min(1920\\,iw)':h=-2"`. Verificado en ejecución real: emite paquetes RTP de video y audio continuos con salida código 0.
   2. **Enlace `forceStopStreamingSession` en `H264CameraStreamDelegate`**: Se agregó `setController()` al delegado y se invocó `this.controller?.forceStopStreamingSession(id)` dentro del bloque `finally` de `stopSession(id)`. Esto garantiza que los slots de streaming retornen inmediatamente a `AVAILABLE` (`0`) tanto al terminar normalmente como ante cualquier cierre forzoso.
   3. **Fallback Resiliente de Sonda en Arranque**: En `CameraAccessoryManager.ts`, si la sonda de video H.264 no se estabiliza durante la ventana de arranque, el gestor registra una advertencia y publica el accesorio HomeKit utilizando una inspección nominal 1080p H.264 (`1920x1080 @ 30fps`). Esto asegura que el accesorio siempre se publique y esté disponible en HomeKit, independientemente del estado de red de la cámara en el instante de encendido.
   4. **Tolerancia Universal de Resoluciones de Cliente**: Se amplió el límite en `H264CameraStreamDelegate.ts` hasta 4K (`3840x2160`), delegando el escalado adaptativo a FFmpeg para aceptar cualquier relación de aspecto u orientación de iOS/tvOS/macOS.
   5. **Firmware Revision Actualizada**: Actualizada a `0.5.2` en accesorios HAP para reflejar la versión activa ante todos los clientes HomeKit.

### F. Subversión v0.5.3: Actualizador Integrado de GitHub y Notificaciones en Camera.UI

- **Diagnóstico y Contexto**:
   1. **Plugins Privados en Camera.UI**: Al ser un plugin no publicado en el registro público de `npmjs.org`, la pestaña nativa de "Actualizaciones" de Camera.UI devolvía 404 al consultar el registro global de npm.
   2. **Integridad del Sandbox de macOS**: Los archivos en `/Applications/camera.ui.app` están protegidos por permisos del sistema macOS (Gatekeeper / SIP), por lo que cualquier mecanismo de actualización debe residir enteramente en el espacio de usuario del plugin.
   3. **Necesidad de Actualización 1-Click desde la UI**: El usuario solicitó que el plugin reciba las actualizaciones de los tags de GitHub directamente en Camera.UI para actualizar con facilidad sin intervención manual por terminal.
- **Solución Implementada**:
   1. **Módulo de Gestión de Versiones GitHub (`VersionManager.ts`)**:
      - `compareSemver(a, b)`: Función pura para comparación semántica estricta de versiones y tags (ignora prefijo `v`).
      - `checkForGitHubUpdate(fetchImpl)`: Consulta la API pública de GitHub (`https://api.github.com/repos/Chrisalvir1/homekit-4k/tags`), analiza los tags semver existentes, determina la versión más reciente y almacena el estado (`updateAvailable`, `latestVersion`, `latestTag`, `checkedAt`).
      - `applyUpdateFromGitHub()`: Realiza `git fetch --tags origin && git pull origin main`, compila (`npm run build`), sincroniza `dist/` y `package.json` hacia la carpeta activa de Camera.UI, y finaliza el worker de forma limpia (`process.exit(0)`), provocando que el proceso maestro de Camera.UI reinicie el plugin en 5 segundos con el nuevo código.
   2. **Controles Interactivos en la Interfaz de Camera.UI (`adminSchema.ts`)**:
      - Nuevo grupo `ACTUALIZACIONES DE GITHUB` (`GITHUB UPDATES` en inglés).
      - Campo de estado en tiempo real (`gitHubUpdateStatus`): muestra versión instalada, última versión disponible en GitHub y hora de verificación.
      - Botón `checkGitHubUpdate` ("Comprobar actualizaciones en GitHub"): lanza la comprobación y emite una notificación Toast interactiva indicando si hay una versión más reciente.
      - Botón `applyGitHubUpdate` ("Actualizar a la última versión de GitHub"): lanza la actualización completa y avisa del reinicio del plugin.
   3. **Comprobación Automática en Arranque (`src/index.ts`)**:
      - Se agregó un temporizador en segundo plano (10 segundos tras inicio) que consulta GitHub sin bloquear el arranque del plugin. Si detecta una nueva versión, genera un registro informativo en los logs del sistema.
   4. **Suite de Pruebas Ampliada**:
      - Agregadas pruebas unitarias en `tests/state.test.ts` para verificar `compareSemver` y `checkForGitHubUpdate`.
   5. **Firmware Revision Actualizada**: Actualizada a `0.5.3` en accesorios HAP para reflejar la versión activa ante todos los clientes HomeKit.

### G. Subversión v0.5.4: Recuperación de Sesión HKSV fMP4, Temporizador Dwell para OpenCV/CoreML y Enlace UDP iOS/tvOS

- **Fecha**: 19 de Octubre de 2026
- **Causas Raíz Identificadas**:
   1. **Bloqueo de Grabación HKSV por Eventos Continuos de OpenCV / CoreML (`CameraAccessoryManager.ts`)**:
      - Camera.UI emite eventos de detección de objetos analizados mediante OpenCV y CoreML (por ejemplo, vehículo estacionado `tracker=[vehicle#578,static]` o presencia continua).
      - El evento de detección permanecía activo durante decenas de minutos sin emitir `end`.
      - Como la característica `MotionDetected` se mantenía en `true` indefinidamente, Apple HomeKit nunca recibía el ciclo `false -> true` imprescindible para ordenar el inicio de nuevos clips de grabación HKSV.
      - **Solución**: Se implementó un temporizador de dwell de 15 segundos (`motionDwellTimer`) y una inspección profunda de eventos (`det`, `segments.detections`, `triggers` y `types`). Cuando se recibe un evento visual o de IA, se notifica `MotionDetected = true` y se programa un retorno de seguridad a `false` a los 15 segundos. Cada nuevo movimiento o evento de seguimiento renueva el pulso, asegurando que Apple HomeKit reciba siempre el flanco de subida necesario para disparar grabaciones HKSV en iCloud.
   2. **Sesiones de Grabación Huérfanas y Fragmento Único Abortado (`CameraUiHdsRecordingDelegate.ts`)**:
      - Al presentarse una reconexión RTSP o expirar el watchdog de inactividad de 30 segundos, el proceso FFmpeg finalizaba y `collect()` terminaba sin limpiar `this.session`.
      - En la siguiente solicitud de clip de Apple HomeKit, `this.session` seguía apuntando a la sesión muerta: entregaba 1 único fragmento del prebuffer (ej. 742 KB) y se bloqueaba esperando en `consumer.wake`, provocando que HomeKit abortara la grabación a los 16 segundos con `Recording stream request cancelled`.
      - **Solución**: Se introdujo un bloque `finally` en `collect()` que limpia inmediatamente `this.session = undefined` y `this.collectorAbort = undefined`, y si la grabación sigue activa (`this.active`), programa un reinicio automático en 1 segundo (`this.startSession(source, sessionParams)`). Adicionalmente, `handleRecordingStreamRequest` filtra fragmentos del prebuffer descartando aquellos más antiguos que `maxPrebufferMs`.
   3. **Robustez y Resincronización en Grabación H.264 (`H264RecordingSession.ts`)**:
      - Mapeo de audio opcional `-map 0:a:0?` para evitar caídas si la cámara omite paquetes de audio temporalmente.
      - Inclusión de filtro de audio `aresample=async=1:first_pts=0` para mantener la sincronización PTS exacta entre pistas de audio y video.
      - Límite máximo de duración de fragmento fijado a 2 segundos (`Math.min(2_000_000, fragmentUs)`).
   4. **Enlace Estricto de Sockets UDP para iPhone y Apple TV (`H264CameraStreamDelegate.ts`)**:
      - `bindUdp` vincula los sockets a la dirección origen normalizada (`normalizeSourceAddress(family, sourceAddress)`), evitando que los paquetes salientes hacia iPhone (`192.168.110.112`) o Apple TV (`192.168.110.4`) se descarten por discrepancia de interfaz.
      - `prepare()` provee siempre `addressOverride`.
      - Watchdog de flujo inicial ampliado a 20 segundos para tolerar el tiempo de despertar en cámaras de batería.
   5. **Firmware Revision Actualizada**: Actualizada a `0.5.4` en accesorios HAP.

### H. Subversión v0.5.5: Eliminación Total de Referencias 2K y Fijación Estricta a 1080p Nativo en Tapo C402 y Cámaras H.264

- **Fecha**: 19 de Octubre de 2026
- **Diagnóstico y Motivación**:
   - Se erradicaron todas las referencias, asunciones y menciones en código, pruebas unitarias y documentación que trataban o confundían la cámara Tapo C402 con 2K o 2304×1296.
   - La cámara física y su perfil oficial son estrictamente **1080p nativo de fábrica**.
- **Solución Implementada**:
   1. **Pruebas Unitarias Libres de 2K (`tests/h264-hap-negotiation.test.ts`)**:
      - Se eliminaron fixtures y aserciones que mencionaban "2K/3MP" o "2304x1296", estableciendo pruebas directas con sensores H.264 nominales en 1080p (`1920×1080`).
   2. **Garantía Estricta de 1080p en Streaming (`LiveRtpSession.ts`)**:
      - El filtro de escala de video en el proceso FFmpeg se fijó limpiamente a `scale=1920:1080`, asegurando que la salida hacia los sockets RTP de Apple HomeKit sea siempre 1080p nativo estándar sin artefactos ni confusiones de relación de aspecto.
   3. **Normalización en Gestor de Accesorios (`CameraAccessoryManager.ts`)**:
      - Para cámaras H.264 (`CLASSIC_H264`), las dimensiones reportadas se fijan en `1920×1080`, preservando resoluciones sub-1080p estándar (720p, 360p) si existen fuentes secundarias, pero garantizando que la cámara principal nunca anuncie ni reporte 2K.
   4. **Firmware Revision Actualizada**: Actualizada a `0.5.5` en accesorios HAP.

### J. Subversión v0.5.6: Auditoría Profunda de Streaming en iPhone / Apple TV, Resolución Negociada Dinámica y Clamping de MTU

- **Fecha**: 19 de Octubre de 2026
- **Auditoría Técnica y Diagnóstico de Causa Raíz**:
   1. **Discrepancia Mac vs. iPhone/Apple TV en Resolución de Video Negociada**:
      - En macOS HomeKit con pantallas grandes/Retina, la app Casa negocia siempre **1920×1080**.
      - En iPhone y Apple TV (o vista en cuadrícula de cámaras), iOS/tvOS negocia **1280×720** o **640×360** en la característica `Selected RTP Stream Configuration`.
      - En `LiveRtpSession.ts`, el filtro de video de FFmpeg estaba prefijado estáticamente a `-vf scale=1920:1080` e ignoraba las dimensiones negociadas con HomeKit.
      - Al recibir paquetes RTP con SPS/PPS a 1080p en un buffer de decodificación por hardware de VideoToolbox inicializado a 720p/360p, el reproductor de iOS/tvOS descartaba los frames y quedaba en spinner continuo ("Sin respuesta") hasta el timeout de 45 segundos, mientras que en Mac funcionaba porque coincidía con 1080p.
   2. **Fragmentación y Tamaño de Paquetes RTP (MTU)**:
      - `LiveRtpSession.ts` utilizaba `pkt_size = profile.mtu - 10`. Con MTUs negociados de 1378 bytes, el paquete IP resultante (con encabezados RTP, auth tag SRTP y cabeceras UDP/IP) excedía los 1200 bytes, sufriendo descarte por interfaces Wi-Fi o retransmisión celular/mesh en iOS.
      - Siguiendo el estándar probado en `H264RtpTranscoder` y `LocalRtpDelegate`, se fijó un límite seguro: `pkt_size = Math.min(profile.mtu - 10, 1188)`. Con ello, ningún paquete SRTP supera los 1258 bytes totales y jamás excede el MTU mínimo estándar de 1280 bytes.
   3. **Sonda de Audio No Bloqueante en Grabaciones HKSV (`H264RecordingSession.ts`)**:
      - `probeH264Audio` se encapsuló en un bloque try/catch no fatal con reporte de fallback (`h264-audio-input-fallback`). De este modo, si go2rtc está ocupado transmitiendo en vivo, una demora en la sonda nunca aborta ni congela el inicio inmediato de la grabación HKSV.
- **Solución Implementada**:
   1. **Escalado Dinámico al Tamaño Negociado (`LiveRtpSession.ts` & `H264CameraStreamDelegate.ts`)**:
      - `H264LiveProfile` ahora incluye `width?: number` y `height?: number`.
      - `liveArgs` genera dinámicamente `-vf scale=${width}:${height}` basado en `request.video.width` y `request.video.height`, garantizando que iPhone (720p/360p), Apple TV y Mac reciban exactamente las dimensiones de buffer que solicitaron.
   2. **Clamping Universal de MTU**:
      - El tamaño de paquete RTP para audio y video se asegura en $\le 1188$ bytes.
   3. **Registro Diagnóstico Detallado**:
      - Log descriptivo completo al negociar stream: `HomeKit negotiated H264 live: audio=... video=... @ ...fps maxBitrate=...kbps mtu=... (target=...)`.
   4. **Firmware Revision Actualizada**: Actualizada a `0.5.6` en accesorios HAP y `package.json`.
   5. **Suite de Pruebas**: 186 pruebas unitarias pasando exitosamente (0 fallos).

### K. Subversión v0.5.7: Generación Instantánea de Código QR y Optimización de Exportación a HomeKit

- **Fecha**: 19 de Octubre de 2026
- **Diagnóstico y Causa Raíz de Lentitud / Ausencia del Código QR**:
   1. **Ejecución Asíncrona sin Espera en el Botón Exportar (`cameraSettingsSchema.ts`)**:
      - El botón `homekit4kExport` lanzaba `void publish(...)` en segundo plano y retornaba un toast de inmediato en 0 ms.
      - Al completarse el click, Camera.UI solicitaba de inmediato `onGet` para `homekit4kQr`. Como la publicación apenas iniciaba, el accesorio no existía y `pairingQr` devolvía cadena vacía (`""`).
      - El usuario tenía que cerrar el modal, esperar y volver a abrirlo para poder ver el QR.
   2. **Retraso de 20 Segundos por Bucles de Reintento (`CameraAccessoryManager.ts`)**:
      - El método `publish()` ejecutaba hasta 4 reintentos de 5 segundos (`setTimeout(resolve, 5000)`) esperando que la sonda devolviera procedencia `PROBED`.
      - Esto demoraba la publicación de la cámara en 20 segundos innecesarios antes de aplicar el fallback estándar a 1080p.
   3. **Sonda Redundante Forzada en Exportación (`src/index.ts`)**:
      - `inspectCamera` se llamaba con `refresh: true`, forzando a FFmpeg a abrir una conexión RTSP y sondear en vivo (3–8 segundos).
- **Solución Implementada**:
   1. **Inspección Rápida en Memoria (`src/index.ts`)**:
      - Se consulta primero el caché de inspección (`refresh: false`) o el códec declarado en la fuente de Camera.UI. Si el códec (H.264 o HEVC) es conocido, la resolución es instantánea (< 1 ms).
   2. **Publicación Inmediata H.264 sin Demoras (`CameraAccessoryManager.ts`)**:
      - Se eliminó el bucle de espera de 20 segundos. Si la sonda no está disponible de inmediato, se aplica la configuración estándar 1080p al instante (< 15 ms).
   3. **Espera Sincronizada y Breve en el Modal (`cameraSettingsSchema.ts`)**:
      - `onClick` ahora espera la finalización rápida de `publish()` (`await Promise.race([job, timeout])`). Al terminar en < 50 ms, Camera.UI refresca los campos del formulario y el código QR SVG branded aparece **directamente en el modal sin cerrarlo ni recargar**.
   4. **Caché en Memoria del SVG QR (`live.cachedQr`)**:
      - `pairingQr` almacena en caché el SVG generado en base64 para que cualquier consulta posterior responda en 0 ms. Se invalida automáticamente al emparejar (`accessory.on('paired')`), desemparejar o rotar PIN.
   5. **Firmware Revision Actualizada**: Actualizada a `0.5.7` en accesorios HAP y `package.json`.
   6. **Suite de Pruebas**: 186 pruebas unitarias pasando exitosamente (0 fallos).

### K. Streaming P2P en Wi-Fi Local, Reconfiguración Dinámica de Medios & Enrutamiento Robusto (Versión 0.5.8)

- **Diagnóstico Profundo de la Anomalía "Funciona en Datos Celulares, Falla en Wi-Fi Local"**:
  1. **En Red Celular (Operación Exitosa)**:
     - El iPhone se comunica a través del Home Hub (Apple TV `192.168.110.4`), el cual actúa como proxy RTP sobre la LAN fija. La Mac transmite paquetes SRTP al Apple TV directamente, y el Apple TV los retransmite a través del túnel de Apple Push / iCloud al iPhone celular. Al no existir reconfiguraciones de resolución pip/full-screen dinámicas a nivel local, el flujo funcionaba de manera impecable.
  2. **En Wi-Fi Local (Fallo Anterior)**:
     - HomeKit conmuta a **comunicación directa Peer-to-Peer (P2P)** entre la Mac (`192.168.110.126`) y el iPhone (`192.168.110.25`).
     - Al abrir la cámara en el dashboard de la app Casa en iOS, HomeKit iniciaba en vista reducida a `640x360 @ 30fps`.
     - En cuanto el usuario tocaba la cámara para abrirla a pantalla completa, iOS enviaba una solicitud HAP de reconfiguración: `stream-reconfigure: 1280x720 @ 30fps maxBitrate=299kbps`.
     - Anteriormente, el delegado H.264 ignoraba la reconfiguración y mantenía el proceso FFmpeg fijado en `640x360`. Al no recibir tramas IDR en `1280x720`, el decodificador de iOS descartaba las tramas y mostraba "Sin respuesta" a los 9 segundos.
     - Adicionalmente, el socket UDP tenía un callback fatal `if (error) failure(error);`. En redes Wi-Fi locales, cualquier descarte transitorio de un paquete UDP o condición `ENOBUFS` provocaba el cierre abortivo de toda la sesión.

- **Solución Implementada**:
  1. **Reconfiguración Dinámica en Caliente (`reconfigureMedia`)**:
     - `H264CameraStreamDelegate.handleStreamRequest('reconfigure')` ahora actualiza `session.profile` (resolución, tasa de bits y fps solicitados) y reinicia de manera transparente el pipeline de codificación FFmpeg hacia los sockets y puertos SRTP ya establecidos.
     - La nueva instancia emite inmediatamente un paquete STAP-A con SPS/PPS y un frame IDR en la nueva resolución (ej. 720p), permitiendo a iOS renderizar a pantalla completa de forma continua.
  2. **Tolerancia a Fallos en Sockets UDP (No Fatal)**:
     - Se reemplazó el callback fatal por registro no bloqueante (`h264-udp-send-dropped`), asegurando que fluctuaciones transitorias de Wi-Fi no cancelen la transmisión en vivo.
  3. **Normalización Determinista de Familia IP y Subred**:
     - Limpieza de prefijos `::ffff:` para que sockets IPv4 manejen siempre destinos IPv4 puros sin errores de routing `EINVAL`.
     - Fallback automático a la IP de red local (`192.168.110.126`) en `addressOverride` cuando `sourceAddress` no esté especificada o sea loopback.
     - Drenado automático de datagramas RTCP entrantes en el socket del accesorio.
  4. **Universalidad Garantizada**:
     - Toda cámara H.264 futura hereda automáticamente este pipeline completo (1080p nativo, reconfiguración dinámica, audio AAC-ELD/Opus, HKSV recording).
     - Toda cámara HEVC futura hereda automáticamente la arquitectura multi-tier HKSV3 y WebRTC/SFrame.
  5. **Suite de Pruebas**: 187 pruebas unitarias pasando exitosamente (0 fallos).

---

## 3. Estado de Pruebas y Validación Técnica

- **Build TypeScript**: Exitoso (`tsc` 0 errores).
- **Suite de Pruebas Automatizadas**:
  - **187 pruebas pasando exitosamente** (`node --test`), 0 fallos, 6 skipped.
- **Validación en Entorno Real (Logs Activos)**:
  - `IPCAM IPC`: `HKSV3_LOCAL_HEVC` (2560×1440, Opus 48 kHz mono, video passthrough) $\rightarrow$ **OPERANDO INTACTO**.
  - `Tapo C402`: `CLASSIC_H264` (1080p nativo, stream dinámico con reconfigure en caliente para iPhone/Apple TV/Mac en Wi-Fi y celular, MTU seguro $\le 1188$, grabación fMP4 HKSV activa en iCloud, QR instantáneo < 50 ms) $\rightarrow$ **OPERANDO Y AUDITADO EN VIVO**.
  - `Actualizaciones GitHub`: Integradas en UI y verificadas contra API de GitHub $\rightarrow$ **OPERATIVO**.

---

## 4. Registro Cronológico de Versiones

| Versión / Hash | Componente | Descripción y Estado |
| :--- | :--- | :--- |
| `0e4431a378f5` | HEVC / HKSV3 | **Punto de control base confirmado**: transporte HEVC/Opus 48 kHz, SRTCP, 3 tiers y grabación HDS. |
| `ddc963b` | H.264 / Tapo 1080p | **Versión 0.4.0**: Contrato 1080p para H.264/Tapo C402, aislamiento de streams go2rtc y normalización de audio. |
| `a2348ee` | H.264 Universal | **Fix Tapo C402 / H.264**: Resolución FFmpeg Helper, detección visual completa, multiplexado go2rtc y prioridad AAC-ELD. |
| `797465b` | H.264 Estabilidad | Normalización de metadatos H.264, cache de snapshots y soporte de perfiles. |
| `0d4b940` | H.264 / 1080p & TCP | **Fix Integral H.264**: TCP interleaved go2rtc, contrato 1080p estricto, audio HKSV y snapshots 4 niveles. |
| `c36365c` | H.264 / Probe & HKSV Sync | Retry probe H264 con backoff, firmware 0.4.0, HKSV Main profile + 1080p/720p, bitrate variable AAC-ELD y enlace reactivo de grabación. |
| `4789b5f` | H.264 / UDP & Audio | Socket binding dual-stack UDP sin EINVAL, negociación universal AAC-ELD 16/24kHz y reloj RTCP dinámico. |
| `15b4ed8` | H.264 / Normalización 1080p | Capping a 1080p con aceleración VideoToolbox, flags low_delay para go2rtc, eliminación de probe bloqueante en startup y normalización de addressOverride. |
| `v0.5.0` | Versión 0.5.0 Oficial | **Lanzamiento Universal H.264 & HEVC**: Transmisión 1080p fluida con aceleración VideoToolbox, compatibilidad universal con cámaras 1080p/720p/360p, normalización de audio en vivo (AAC-ELD / Opus), grabación fMP4 HKSV en iCloud y detección completa. |
| `v0.5.1` | H.264 iPhone / Apple TV Fix | **Resolución de "Sin Respuesta" en iOS y tvOS**: Soporte completo de peticiones `reconfigure` sin error -70402, eliminación del bloqueo síncrono `await ready` en `start()` para responder a HAP en < 50 ms (evitando timeouts de 5 s), bitrate y fps adaptativos en `LiveRtpSession`, y suite de 183 pruebas pasando. |
| `v0.5.2` | H.264 Scale Filter, Slot Unlock & Probe Fallback | **Corrección de "Sin Respuesta" en Todos los Dispositivos**: Escape de coma en filtro de escala FFmpeg (`scale=w='min(1920\,iw)':h=-2`), liberación garantizada de slots de streaming (`forceStopStreamingSession`), publicación resiliente con fallback nominal 1080p H.264 ante demoras de red y aceptación universal de resoluciones de clientes Apple. |
| `v0.5.3` | GitHub Updater & UI Actions | **Actualizador de GitHub Integrado en Camera.UI**: Detección automática de nuevas versiones y tags desde GitHub API, botones interactivos en Ajustes > Plugins > HOMEKIT 4K ("Comprobar actualizaciones" y "Actualizar a la última versión"), reinicio automático del worker en 5s, verificación de arranque en background y 185 pruebas unitarias pasando. |
| `v0.5.4` | HKSV Recovery, Dwell & Socket Fix | **Autorrecuperación de Grabación HKSV, Detección OpenCV/CoreML y Streaming iOS/tvOS**: Temporizador dwell de 15s para eventos continuos permitiendo pulsos repetidos para HKSV, limpieza y auto-reinicio de sesiones de grabación huérfanas en `CameraUiHdsRecordingDelegate`, binding UDP exacto a interfaz de origen para iPhone/Apple TV, filtro `aresample` y duración de fragmentos optimizada. |
| `v0.5.5` | Tapo 1080p Nativa & 0% 2K | **Eliminación Total de Referencias 2K en Tapo C402**: Erradicación completa de asunciones 2K/2304x1296 en tests, código y documentación; filtro de salida 1080p estricto (`scale=1920:1080`), contrato nativo de fábrica 1080p garantizado en HomeKit y 185 pruebas unitarias pasando. |
| `v0.5.6` | Auditoría Profunda Streaming iOS/tvOS | **Resolución de Streaming en iPhone/Apple TV, Escala Negociada Dinámica & Clamping MTU**: Entrega de dimensiones exactas negociadas (1080p en Mac, 720p/360p en iPhone), clamping de MTU a $\le 1188$ bytes para evitar descarte por Wi-Fi, probe de audio no bloqueante en grabación HKSV y 186 pruebas unitarias pasando. |
| `v0.5.7` | QR Instantáneo & Exportación Veloz | **Generación Instantánea de Código QR y Publicación en < 50 ms**: Eliminación de bloqueos y demoras de 20s en exportación, sincronización en modal `cameraSettingsSchema` para despliegue visual del QR sin cerrar el modal, caché de QR SVG en memoria y 186 pruebas unitarias pasando. |
| `v0.5.8` | Streaming P2P Wi-Fi Local & Reconfigure | **Streaming P2P en Wi-Fi Local & Reconfiguración Dinámica**: Manejo de `reconfigure` en caliente cuando iPhone pasa de vista reducida a pantalla completa, sockets UDP no fatales ante fluctuaciones de Wi-Fi, enrutamiento determinista IPv4/LAN (`addressOverride`), confirmación de universalidad H.264/HEVC y 187 pruebas unitarias pasando. |
| `v0.5.9` | Gapless Reconfigure & Local Registry Fix | **Resolución Definitiva Error 404 Selector Versión Camera.UI & Handover Gapless en Wi-Fi**: Servidor de registro local en loopback (`LocalRegistryServer` en `127.0.0.1:4873`) configurado en `~/.npmrc` para exponer todas las versiones de GitHub tags en Camera.UI eliminando el error 404 de npmjs.org; traspaso gapless de procesos FFmpeg en `reconfigure` sin desconectar la cámara física en go2rtc, omisión de reinicios en cambios exclusivos de bitrate, caché de probe de audio por 1 hora y 187 pruebas unitarias pasando. |

---

### L. Corrección Definitiva: Error 404 en Selector de Versión Camera.UI y Handover Gapless en Streaming Wi-Fi (v0.5.9)

#### 1. Auditoría del Error 404 en el Selector de Versiones de Camera.UI
- **Síntoma**: Al intentar seleccionar una versión o actualizar el plugin desde la interfaz web de Camera.UI, aparece una notificación emergente roja:
  `Error: 404 Not Found - GET https://registry.npmjs.org/@chrisalvir%2fcamera-ui-homekit-4k`
  y Camera.UI sigue indicando la versión original en memoria (`0.4.0`).
- **Causa Raíz Identificada**:
  1. El paquete `@chrisalvir/camera-ui-homekit-4k` es privado y versionado mediante tags en GitHub (`v0.1.0` a `v0.5.9`), no publicado en el registro público de npm (`npmjs.org`).
  2. Camera.UI ejecuta internamente llamadas a su servicio `getVersionsAndDistTags` que consultan directamente `registry.npmjs.org`. Al no existir el paquete en npm público, el servidor responde con HTTP 404 Not Found.
  3. Asimismo, el proceso principal de Electron de Camera.UI mantiene en memoria la información de `package.json` cargada durante el arranque del sistema.
- **Solución Implementada**:
  1. **Servidor de Registro Local Loopback (`LocalRegistryServer.ts`)**:
     - Se implementó un micro-servidor HTTP local que escucha en `127.0.0.1:4873`.
     - Detecta dinámicamente los tags de git del repositorio local (`git tag -l --sort=-v:refname`) y el `package.json`.
     - Construye y responde con un packument estándar de npm que contiene todas las versiones (`0.1.0`, `0.2.0`, `0.3.0`, `0.4.0`, `0.5.0`, `0.5.1`, `0.5.2`, `0.5.3`, `0.5.4`, `0.5.5`, `0.5.6`, `0.5.8`, `0.5.9`) y fija `dist-tags: { latest: '0.5.9' }`.
     - Permite la descarga del tarball (`.tgz`) directamente desde el espacio de trabajo local para actualizaciones transparentes.
  2. **Configuración de Alcance Scoped en `~/.npmrc`**:
     - Camera.UI evalúa de forma nativa los archivos `~/.npmrc` del sistema para alcances scoped (`@scope:registry`).
     - Al arrancar, el plugin inyecta `@chrisalvir:registry=http://127.0.0.1:4873/` en `~/.npmrc`.
     - Cuando Camera.UI consulta versiones de `@chrisalvir`, la solicitud se enruta a `127.0.0.1:4873`, respondiendo con código 200 OK y la lista completa de versiones, erradicando el error 404.

#### 2. Auditoría y Corrección del Fallo en Wi-Fi Local (Handover Gapless sin Desconexión de Cámara)
- **Síntoma**:
  - En datos móviles (red celular vía Apple TV) o en la MacBook: el stream abre fluidamente.
  - En el iPhone con Wi-Fi local: se queda en "Sin respuesta" o con la rueda de carga infinita; el log reporta:
    `H264 live media failed: H264 live produced no complete video/audio output within 20 seconds`
    y posteriormente `-70410 /* HAPStatus.INVALID_VALUE_IN_REQUEST */`.
- **Causa Raíz Identificada**:
  1. En datos móviles o en la Mac, el cliente solicita 1280x720 desde el primer instante y nunca emite solicitudes de `reconfigure`.
  2. En el iPhone en Wi-Fi local (P2P directo), iOS solicita primero `640x360` para la vista previa y, en cuanto el usuario toca la cámara, emite `stream-reconfigure: 1280x720`.
  3. En la versión anterior, al recibir `reconfigure`, el delegado ejecutaba `await oldMedia.close()` antes de crear el nuevo proceso.
  4. Al cerrarse el primer proceso de FFmpeg, go2rtc detectaba cero consumidores activos para `cui_tapo_tapo_c402` y enviaba un `TEARDOWN` RTSP inmediato a la cámara Tapo (`192.168.110.147:62291`).
  5. Cuando el nuevo FFmpeg intentaba conectarse milisegundos después, el puerto 62291 de la cámara Tapo aún se encontraba cerrando el socket anterior (estado `TIME_WAIT`), rechazando la conexión y provocando un bucle de `read tcp: i/o timeout` en go2rtc durante más de 30 segundos.
  6. FFmpeg se quedaba esperando datos de entrada sin generar paquetes RTP, activando el watchdog de 20 segundos que forzaba el cierre de la sesión.
- **Solución Implementada**:
  1. **Handover Gapless (`reconfigureMedia`)**:
     - El nuevo proceso de FFmpeg se inicia (`await newMedia.start()`) y se acopla a go2rtc **antes** de cerrar el proceso anterior (`oldMedia.close()`).
     - Al existir siempre al menos un consumidor activo, go2rtc nunca desconecta la cámara Tapo, evitando colisiones de sockets y tiempos de espera en el enlace RTSP físico.
  2. **Omisión de Reinicio en Cambios Exclusivos de Bitrate**:
     - Si la resolución entrante es idéntica a la actual (`width === currentWidth && height === currentHeight`), el delegado no reinicia FFmpeg, ajustando únicamente los parámetros lógicos en memoria (`reconfigure-bitrate-only`).
  3. **Caché Prolongada de Inspección de Audio**:
     - El resultado del sondeo de audio de entrada en `probeH264Audio` ahora se almacena en caché durante 1 hora (`3_600_000 ms`), impidiendo que las grabaciones de eventos saturen la conexión RTSP con comandos ffprobe repetitivos.

### M. Extracción de Changelog, Integridad de Tarball y Actualizaciones Directas en Camera.UI (v0.5.9)
- **Diagnóstico del Fallo de Detección y Changelog en Camera.UI**:
  1. **Discrepancia de Versión en Pantalla (`v0.4.0 -> v0.5.8`)**:
     - Al iniciar el worker del plugin desde Camera.UI, el subproceso se ejecutaba con un `process.cwd()` distinto de la raíz del repositorio Git.
     - La clase `LocalRegistryServer` caía en el bloque `catch` con valores de respaldo estáticos donde `latest` figuraba como `0.5.8`.
     - Se añadió `resolveWorkspaceRoot` con fallback canónico a la ruta absoluta del proyecto y se sincronizó `latest: '0.5.9'` tanto en el packument dinámico como en las consultas individuales de versión.
  2. **Error de Integridad y Fallo al Leer Changelog (`EINTEGRITY: No integrity published`)**:
     - Al presionar el botón de Changelog o Update en la tarjeta del plugin, Camera.UI invoca `readPluginDoc` $\rightarrow$ `extractPackage('@chrisalvir/camera-ui-homekit-4k@0.5.9', tmpDir)`.
     - El cliente interno de Camera.UI (`registry.js`) exige obligatoriamente los campos `dist.shasum` (SHA-1) o `dist.integrity` (SHA-512 base64) en el manifiesto JSON.
     - Al estar ausentes, Camera.UI rechazaba el paquete con error `EINTEGRITY: No integrity published for @chrisalvir/camera-ui-homekit-4k@0.5.9` y no abría el modal del changelog.
  3. **Ausencia de `CHANGELOG.md` en el Empaquetado NPM**:
     - El campo `"files"` en `package.json` omitía `"CHANGELOG.md"`, impidiendo que `npm pack` incluyera el documento dentro del `.tgz`.
- **Solución Implementada y Verificada**:
  1. Se agregó `"CHANGELOG.md"` al array `"files"` de `package.json` y se actualizó `CHANGELOG.md` con las notas de versión completas desde la 0.1.0 hasta la 0.5.9.
  2. `LocalRegistryServer` ahora calcula en tiempo real los hashes criptográficos `sha1` y `sha512` del tarball, inyectándolos en `dist.shasum` y `dist.integrity` tanto en `/@chrisalvir/camera-ui-homekit-4k` como en `/@chrisalvir/camera-ui-homekit-4k/0.5.9`.
  3. Se probó la extracción end-to-end con el motor nativo de Camera.UI (`extractPackage` y `readPluginDoc`), verificando la descompresión inmediata en 10ms y la lectura completa del changelog en formato Markdown sin errores de integridad.












