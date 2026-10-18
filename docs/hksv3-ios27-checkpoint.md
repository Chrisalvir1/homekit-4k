# HomeKit 4K — continuidad HKSV3 iOS 27 / tvOS 27

Actualizado: 2026-10-16 (America/Costa_Rica), tras cotejar access units del feed sintético

## Continuación: alcance real de HKSV H.264 y HKSV3 HEVC — 2026-10-17

- Petición activa y autorizada: cerrar HKSV clásico H.264 y HKSV3/H.265; comenzar ahora WebRTC remoto y SFrame en HomeKit 4K si Camera.UI no los expone. Mantener HEVC passthrough y transcodificar solo audio a lo negociado por HomeKit. No tocar la Mac mini M4 ni cámaras reales.
- Estado comprobado en este checkout: la ruta H.264 crea `CameraController` con stream live y Motion, pero no configura `recording` ni un `CameraRecordingDelegate`; `src/recording/RecordingAdapter.ts` sigue con `available=false`. La ruta existente por tanto no publica HKSV clásico grabable, aunque tenga live H.264 y negociación live de Opus/AAC-ELD.
- Estado comprobado HEVC: `LocalSecureVideoRtpDelegate` implementa un prototipo local Multi-Tier RTP/SRTP y transcodificación live de audio a Opus. No implementa WebRTC/SFrame ni HDS event recording; `CameraAccessoryManager` monta manualmente servicios locales y no configura `SecureVideoController`.
- Referencia externa revalidada: HAP-NodeJS PR #1132 sigue marcada **Draft**. Su rama actual `seydx/HAP-NodeJS@d81fba565ee26e82170d5f4f8cd358c2fd773f6c` añade un `SecureVideoController`, definiciones de servicios, WebRTC/SFrame delegate contracts, HDS recording y snapshot handling en 21 archivos / ~5.4k líneas. El autor reporta pruebas con Home Hub real; esas pruebas son afirmaciones del autor, no evidencia de este plugin. La rama de referencia no está integrada en el HAP vendorizado de este proyecto.
- Límite importante verificado en sus tipos: la configuración seleccionada por el `CameraRecordingDelegate` que actualmente usa HAP declara `videoCodec.type: H264`; la presencia de HDS en `SecureVideoController` no basta para probar que el endpoint del proyecto pueda negociar clips HEVC ni el formato de audio pedido. La grabación debe verificarse en el flujo HDS concreto antes de habilitar servicios/flags.
- No se cambiaron fuentes del producto, dependencias, bundle o instalación de Camera.UI durante esta comprobación. La rama activa sigue `phase/hksv3-local`; el working tree conserva cambios locales anteriores. No se tocó Mac mini M4, cámaras reales, pairing, accesorios, npm, release o `main`.
- Inicio de implementación autorizado el 2026-10-17: se fijó `werift@0.23.0` como dependencia local para construir PeerConnection/ICE/DTLS-SRTP en el plugin; Camera.UI SDK 1.4.1 no aporta esos contratos. Se añadió `src/hksv3/SFrame.ts` con el cipher suite RFC 9605 AES-128-GCM-SHA256-128, cabecera KID/CTR compacta, HKDF y contador por clave. Todavía no está conectado al WebRTC/HAP delegate y no se declara interoperable con HKSV3 hasta verificar el key schedule/señalización específica de Apple y pruebas de extremo a extremo.
- Siguiente trabajo autorizado: (1) completar tests SFrame contra vectores RFC y proteger rotación/zeroización de claves; (2) crear y probar el adaptador WebRTC/SFrame por sesión que consuma los contratos de HAP secure-video y los streams Camera.UI, incluyendo audio Opus; (3) conectar la grabación HDS por eventos para H.264 clásico (AAC-ELD 24 kHz cuando sea la negociación compatible) y HEVC HKSV3 (Opus); (4) validar Apple Home. La referencia HAP #1132 continúa en borrador, por lo que cualquier uso de su código debe quedar fijado y auditado; la dependencia Werift solo es transporte, no implementa por sí sola la señalización HKSV3 ni el cifrado SFrame.

## Corrección y avance de audio H.264 — 2026-10-17

- La investigación nueva corrige el hallazgo anterior sobre AAC-ELD: el FFmpeg de Camera.UI sí codifica AAC-ELD con `libfdk_aac`. La causa de los intentos RTP fallidos era omitir `-flags:a +global_header`; con esa opción, RTP MPEG4-GENERIC funciona. Para respetar los 20 ms negociados, también se requiere `-frame_length 480` y `-max_delay 0`.
- Prueba local con el FFmpeg real incluido por Camera.UI: AAC-ELD objeto 39, `mp4a`, mono/24 kHz, ASC observado `F8EC2000`, fragmentos FMP4 con `tfdt` continuo y duración aproximada de 2.01 s; decodificación conserva tono sintético de 440 Hz. En RTP se capturaron ~50 paquetes/s, cada paquete con un AU, PT 96 antes del remapeo HAP, incremento de secuencia 1 y timestamp de 480 ticks/20 ms a reloj de 24 kHz. Es prueba sintética local, no recepción/escucha en Apple Home.
- Se implementó en `src/audio/AacEldRtpTranscoder.ts` la ruta PCMA/PCMU→PCM→AAC-ELD RTP, audio solamente. El video no se entrega al encoder. H.264 Live ahora anuncia dos opciones negociables: Opus mono (16/24 kHz de señalización HomeKit, RTP clock 48 kHz) y AAC-ELD mono/24 kHz. El delegado selecciona el encoder según el codec que pide el controlador, mapea PT/SSRC y protege los paquetes con SRTP. Se añadieron pruebas del encoder real y de la integración de negociación/SRTP con transporte simulado.
- La entrada actual del adaptador H.264 sigue siendo PCMA mono/8 kHz. Subirla a AAC-ELD/24 kHz solo cambia la representación de salida; no restaura detalle que ya no existe en la señal de origen. Confirmar qué formato de captura más amplio ofrece Camera.UI para esta fuente sigue pendiente.
- El estado de accesorios ahora declara las dos salidas disponibles y las marca `UNVERIFIED`; los logs de sesión indican cuál seleccionó HomeKit. No hay detección automática de “audio silencioso” ni fallback tras una negociación que no suene; HomeKit elige un formato y se debe probar con receptor Apple.
- La grabación H.264 HKSV con audio sigue sin integrarse en `CameraController`; el adaptador de grabación permanece deshabilitado. El HEVC HKSV3 conserva Opus Live local, pero su grabación por eventos continúa sin implementarse. Esto impide cerrar los requisitos de audio Live+recording y pasar a la validación final de Fase 1/Fase 2.
- Verificación posterior al cambio: `pnpm check` pasó con FFmpeg de Camera.UI, build, typecheck, lint y 155/155 pruebas. Cobertura: 82.55% líneas, 76.22% ramas y 80.62% funciones. `pnpm test:media` pasó su control sintético (90 paquetes de entrada/salida, clasificación `VIDEO_TRANSCODING`, fixtures retirados). Bundle Camera.UI 4.16 MB y smoke protocol 2 pasaron con SDK fixture. No se añadieron dependencias porque el runtime ya incluye FFmpeg/FDK AAC; se usó el Node empaquetado del entorno Codex.
- No se instaló este código en Camera.UI, no se reinició Camera.UI, no se emparejó ni se alteró la Mac mini M4/cámaras reales. La Fase 1 no se declara completa y Fase 2 no se inicia.

## Seguimiento de audio y puerta a Fase 2 — 2026-10-16

- Revalidación del 2026-10-17: el estado actual pasó `pnpm check` con build, typecheck, lint y 152/152 pruebas; el test de señal/transcoder usó el FFmpeg incluido por Camera.UI. `bundle:camera-ui` generó 4.15 MB y `smoke:bundle` pasó con SDK fixture. Los registros históricos que indican 151 pruebas describen corridas anteriores.
- El transcoder HKSV3 existente convierte una entrada RTP PCMA mono/8 kHz a Opus RTP mono/48 kHz/20 ms/24 kbit/s usando FFmpeg de Camera.UI. Es una conversión exclusivamente de audio; la ruta del HEVC no entra al proceso. Esto está probado con una señal sintética aislada, no con el accesorio actualizado en Camera.UI ni con Apple Home.
- Límite de entrada: la ruta actualmente solicita PCMA al SDK y el transcoder decodifica PCMA. Si el host no puede entregar ese formato para una fuente concreta, el fallback para consumir directamente códecs nativos arbitrarios como AAC u Opus todavía no está implementado. La selección del perfil comprueba una fuente de audio de cámara con frecuencia declarada de al menos 16 kHz; aun así, el tramo PCMA reduce el audio a 8 kHz antes del reescalado a Opus/48 kHz, por lo que hay que medir calidad/fidelidad con el audio real antes de llamar a la ruta conforme o completada.
- La rama H.264 clásica permanece separada: anuncia PCMA mono/8 kHz en live; no se implementó AAC-ELD en esa ruta ni se validó grabación H.264 con audio. El nuevo perfil HKSV de la guía Apple es Opus-only para streaming de audio; AAC-ELD no es la salida de HKSV3.
- **Decisión de fase:** Fase 1 sigue **NO COMPLETA** y Fase 2 **NO AUTORIZADA PARA INICIAR** hasta que el accesorio local entregue HEVC y audio Opus audible a Apple Home, se valide la fidelidad y el cierre de sesión, y se cierre la regresión H.264. La grabación Opus por eventos es alcance de Fase 2, no una capacidad ya terminada.
- Este seguimiento no cambió código ni instaló/reinició Camera.UI. Conserva los cambios existentes sin commit/push. La Mac mini M4 y cámaras reales no se usaron.

## Continuación autorizada: cerrar brechas de audio antes de pruebas reales

Actualizado: 2026-10-16. El usuario pidió conservar este estado y continuar corrigiendo y verificando las brechas antes de iniciar la etapa de pruebas reales.

- Se preserva la rama `phase/hksv3-local` y todo el working tree existente; no descartar, resetear, cambiar de rama ni hacer commits/push sin solicitud expresa.
- H.264 live actualizado: `HapCameraStreamDelegate` anuncia Opus mono (negociación 16/24 kHz; payload RTP Opus a reloj 48 kHz) y transcodifica PCMA mono/8 kHz del SDK con el FFmpeg de Camera.UI antes de SRTP. El inicio solicita audio PCMA y no fuerza codec de salida de video; solo audio entra al proceso. La ruta tiene test unitario de codec negociado, PT dinámico, manejo de audio y cleanup. Aún no se midió con el `RtpSession` real ni se probó/escuchó en Apple Home.
- AAC-ELD Live/HKSV sigue pendiente de validación con receptor/recorder real. El primer intento RTP que reportó `Transport library initialization error` no usaba `-flags:a +global_header`; la prueba posterior del 2026-10-17 logró FMP4 y RTP AAC-ELD con configuración explícita de frame length y delay. Véase la sección de corrección vigente arriba; la nota anterior se conserva como historial, no como estado actual.
- H.264 HKSV: `makeCameraController` no recibe configuración de grabación; `UnavailableRecordingAdapter.available=false`. Aún no existe prebuffer/event recording de producción.
- HEVC/HKSV3 live: `LocalSecureVideoRtpDelegate` transcodifica PCMA mono/8 kHz a Opus RTP mono/48 kHz/20 ms; HEVC no entra al FFmpeg. El remuestreo 8→48 kHz no recupera frecuencias perdidas en la entrada. La ruta exige prueba de fidelidad con el origen y receptor Apple antes de declararse correcta.
- HEVC/HKSV3 recording: no implementado. La guía de Apple HKSV3 requiere audio Opus, pero el delegate local carece de WebRTC/SFrame/event recording; la grabación de la dependencia HAP clásica solo cubre la API clásica H.264/AAC-ELD y no puede presentarse como solución HKSV3.
- Hub Camera.UI: `contract.ts` ya registra `PluginRole.Hub`, declara los tipos de sensor consumidos y el adapter mapea sensores asignados por el host. La recepción dinámica en una instalación real sigue pendiente de observación.
- Revalidación final tras H.264 Opus, estado Admin y cleanup: `pnpm check` con Node empaquetado 24.19.0 y `HK4K_FFMPEG` apuntando al binario incluido por Camera.UI pasó build, typecheck, lint y 152/152 tests; `git diff --check` pasó. El test sintético usa FFmpeg real: PCMA→Opus RTP, PT 111, SSRC fijo, 20 ms/960 ticks, 0 saltos/error de timestamps, duración ~4 s, y conserva la señal 440/880 Hz al decodificar. El test HAP separado usa transcoder simulado. Es evidencia sintética, no del SDK real, el accesorio HAP, SRTP recibido o Apple Home. `pnpm bundle:camera-ui` pasó (4.15 MB) y `pnpm smoke:bundle` pasó con SDK fixture. No se tocó ni reinició Camera.UI en esta continuación y no se accedió a Mac mini M4.
- Intento adicional `pnpm test:audio`: no arrancó porque el manifiesto canónico existe pero faltan los fixtures binarios retenidos bajo `.lab-artifacts/audio/` (`pcma-8k-mono.wav`). El harness se negó a regenerarlos, por lo que no se regeneraron ni se alteró el manifiesto. La prueba nueva del transcoder no depende de esos archivos.
- Puerta: no marcar Fase 1 completa ni iniciar pairing/matriz real hasta implementar rutas H.264 Opus y AAC-ELD live/recording, elevar el origen de audio que alimenta Opus para no basarse solo en PCMA/8 kHz, y completar el camino de audio de grabación HEVC HKSV3; cada código debe cubrirse con pruebas de paquete/timing/PCM/FMP4 y cleanup. Si el protocolo upstream necesario para HKSV3 recording no está disponible en la implementación mantenible actual, reportar el bloqueo explícitamente en vez de imitarlo.
- `tests/hap-camera-audio.test.ts` cubre la negociación/adaptación HAP hacia Opus con transcoder simulado; `tests/hksv3-audio-transcoder.test.ts` ejercita además la conversión PCMA→Opus con el FFmpeg de Camera.UI y verifica RTP/timing/señal sintética. Ninguna de las dos pruebas usa el SDK de Camera.UI ni Apple Home para el H.264 live. El código se modificó en `src/accessories/HapCameraAccessory.ts` y se preservaron los demás cambios previos del working tree.

## Actualización vigente — audio live transcodificado, 2026-10-16

El usuario autorizó que HomeKit 4K transcodifique únicamente el audio si la salida Opus de Camera.UI no conserva fidelidad. El video HEVC debe permanecer en su ruta comprimida original.

- La implementación previa pedía Opus a `RtpSession.startStream` y reenviaba la salida del host. Capturas sintéticas anteriores tenían continuidad RTP, pero al decodificarlas daban silencio o tonos incorrectos; la salida Opus de Camera.UI no se considera válida.
- Se añadió `src/hksv3/OpusRtpTranscoder.ts`: decodifica RTP PCMA/PCMU a PCM16 mono, usa el FFmpeg incluido por Camera.UI para `libopus` a 48 kHz mono, 20 ms/24 kbit/s, recibe Opus RTP por loopback y lo protege con SRTP. El proceso solo recibe audio. El input queda limitado a 64 KiB y los paquetes a 1200 bytes; el cierre detiene el proceso y el socket.
- El delegado pide al SDK una salida PCMA mono a 8 kHz y pasa solo sus payloads al transcoder. HEVC sigue solicitándose sin codec, dimensiones, fps, bitrate u opciones de encoder. Esto respeta la división de rutas por diseño, pero la identidad HEVC a través del SDK y hasta el accesorio aún no se ha medido tras esta modificación.
- Prueba PCMA sintética → PCM → `libopus` → RTP/loopback → decodificación: 201 paquetes; PT 111; 20 ms por paquete; saltos RTP de 960 ticks; cero huecos de secuencia; 32,160 muestras decodificadas; correlación 0.99939; tonos esperados 440/880 Hz medidos en 437.5/877.5 Hz; verificación de señal PASS; cero errores del encoder. Fixtures y temporales quedaron bajo `/tmp`; no se usaron cámaras reales.
- Esta prueba demuestra conversión sintética local con FFmpeg, no salida PCMA del SDK real, audio SRTP recibido por iOS ni audio de grabación HKSV. La grabación aún no se implementó en esta ruta.
- `pnpm check`: build, typecheck, lint y 151/151 tests pasaron con Node 24.19.0. Los tests del delegado usan una fábrica simulada del encoder; todavía falta cargar este código en Camera.UI real.
- Cobertura actual: 81.12% líneas, 75.94% ramas, 80.90% funciones. `pnpm bundle:camera-ui` produjo un bundle de 4.15 MB y `pnpm smoke:bundle` pasó con protocolo 2; el smoke usa SDK inyectado/mock y no acredita runtime real.
- Intenté volver a la app nativa para instalar este bundle en el MacBook, pero CUA informó que macOS está bloqueado. Por eso no se cambió ni reinició Camera.UI y no se ejecutó ningún stream real desde el SDK. Próximo paso al desbloquear el MacBook: instalar/cargar este bundle por el mecanismo local soportado, seleccionar solo `HOMEKIT 4K LAB CAMERA`, observar si el SDK entrega PCMA y probar audio live por el accesorio.
- Rama `phase/hksv3-local`; sin commit ni push. El working tree contiene cambios previos del proyecto y los de este trabajo; no descartar ninguno.

> **Checkpoint vigente (16-oct-2026, noche, MacBook):** la sección histórica “Estado al iniciar Fase 1” ya no describe el estado actual. La fuente de verdad más reciente es esta sección; las notas previas se conservan como historial de fallos y pruebas, no como estado actual.

## Estado vigente de Fase 1

- Rama activa: `phase/hksv3-local`. El working tree está modificado y contiene trabajo previo de audio/accesorios además de HKSV3; preservar todos esos cambios. No se ha creado commit ni push de este trabajo.
- Entorno: Camera.UI 2.3.0 en el MacBook, SDK del host 1.4.0, Electron Node 24.21.0. Solo se seleccionó `HOMEKIT 4K LAB CAMERA` y sus tres fuentes loopback; no se usó ni tocó la Mac mini M4 ni cámaras reales.
- El SDK no expuso ancho, alto ni FPS en `ProbeStream` para las fuentes HEVC. Se añadió medición FMP4 acotada por fuente; el perfil solo se acepta cuando la muestra real aporta `hvc1`/`hev1`, dimensiones y FPS completos. La medición FMP4 y la disponibilidad concurrente son comprobaciones separadas.
- Prueba real concurrente en Camera.UI: PASS, `runId=HK4K-HKSV3-639452da-fd5c-44fd-81e3-d1d2d9254c91`, `attemptId=6b1b7b5d-6d84-42e3-898e-122d2202285a`; HIGH/MEDIUM/LOW duraron en paralelo ~1.44 s, con cero access units incompletas y cero pérdida reportada por el probe. Resultado significa entrega HEVC concurrente del SDK Camera.UI; no prueba por sí solo passthrough hasta Apple Home.
- El accesorio local se publicó el 2026-10-16 23:11 (hora de Costa Rica): `published=true`, `paired=false`, `HOMEKIT 4K LAB CAMERA`, HEVC 3840×2160. El panel Emparejamiento muestra el QR. El PIN existe en la UI, pero se omite deliberadamente de este checkpoint. El usuario aún debe escanear el QR con Apple Home y comprobar el live; no afirmar emparejamiento ni reproducción hasta observarlo.
- El accesorio anuncia Opus live mono 48 kHz/20 ms. El `LocalRtpDelegate` ahora pide PCMA mono/8 kHz al SDK y transcodifica solo audio a Opus con el FFmpeg de Camera.UI antes de SRTP. El transcode se validó con señal sintética independiente, pero aún no está instalado en Camera.UI ni probado con el Apple Home receptor; audio live de accesorio sigue NO VERIFICADO.
- Video: se omiten codec, tamaño, FPS, bitrate y opciones de encoder en `startStream`; solo se piden parámetros de transporte. La clasificación continúa `UNKNOWN_NOT_VERIFIED` hasta comparar access units recibidas por Apple Home con el origen. No declarar passthrough verificado.
- Tres fuentes HEVC concurrentes y publicación local ya superaron las compuertas técnicas del plugin, pero la **Fase 1 no está cerrada**: falta emparejar y probar live HEVC en Apple Home, verificar el audio Opus de extremo a extremo, medir clock/duración/pitch/sincronía A/V, validar STOP/cleanup tras una sesión real y repetir los checks completos después del cambio FMP4. La rama local usa paquete 0.4.0; su Readme embebido está desactualizado y dice que no publica accesorios/HKSV3. Corregir documentación antes de declarar cierre.
- La suite completa más reciente pasó 151/151; `pnpm check` incluye build, typecheck y lint. Cobertura, bundle/smoke y prueba de audio en Camera.UI real deben repetirse para cerrar Fase 1.

### ¿Puede HomeKit 4K transcodificar Opus por sí mismo?

Sí. La primera implementación del transcoder ya existe: el SDK entrega PCMA y el plugin lo decodifica, remuestrea y codifica a Opus mediante FFmpeg aislado. No recodifica video. La prueba de loopback cumple reloj y fidelidad sintética; falta ejecutar esa ruta desde el plugin cargado en Camera.UI y observarla tras SRTP en Apple Home. También falta probar la negociación de AAC/HEVC real del laboratorio y asegurar que el video conserve la secuencia de origen.

### Qué falta en la Fase 2 (última de la hoja HKSV3)

La Fase 2 empieza **solo después** de cerrar y revisar Fase 1. Su alcance es HKSV3 remoto y grabación:

1. WebRTC remoto separado de Multi-Tier RTP local: señalización, ICE, DTLS-SRTP, reofertas, renegociación, desconexiones y cleanup.
2. SFrame solo cuando lo negocie HomeKit, con ciclo de vida/rotación de claves y redacción de secretos.
3. Grabación HKSV estándar por eventos: integrar motion/eventos ya existentes de Camera.UI, prebuffer, estados y fragmentos HEVC temporizados con audio Opus; el audio de clips se valida según su negociación propia.
4. Motion zones y coordinación con buffers/eventos; sin duplicar detección de Camera.UI.
5. Validación en Apple Home del acceso remoto mediante Home Hub, clips por movimiento, reproducción de audio/video, reinicio, unpair y cleanup. Registrar fallos, hashes, correlación de sesiones y límites.
6. CMAF direct ingest queda opcional y separado; no se debe bloquear el camino estándar de grabación HKSV con esa ruta.

No se inicia Fase 2 ni se toca producción ahora. La próxima acción inmediata es que el usuario escanee el QR actualmente visible y reporte el resultado de pairing, live video y audio en Apple Home.

## División del objetivo

**Fase 1 — Base local HEVC HKSV3:** base HAP separada del `CameraController` clásico; codec, resolución y fps medidos desde fuentes Camera.UI; tres tiers HEVC nativos disponibles concurrentemente; passthrough HEVC sin reescalar ni recodificar; video local por Multi-Tier RTP/SRTP; audio Opus conforme a la guía; Admin muestra capacidades y faltantes; conservar la ruta H.264 clásica. Un codec o tamaño coincidente no verifica passthrough: se debe cotejar el contenido de las access units antes de SRTP.

La salida de Fase 1 es una primera ruta local de Secure Video, no conformidad HKSV3 completa. No incluye visualización remota WebRTC/SFrame, grabación HKSV por eventos, ni CMAF direct ingest.

### Requisito HEVC: passthrough

El video HEVC debe conservar el bitstream nativo: no se permite escalarlo ni recodificarlo para fabricar tiers. La fuente de audio es la propia cámara; la salida objetivo es Opus para live y grabación. Si el audio de entrada no es Opus compatible, solo se transcodifica el audio; si ya lo es, se puede preservar. Live y grabación deben validarse por separado, y AAC no es salida HKSV3. La guía de Apple exige Opus, captura a 16 kHz como mínimo y transmisión a 48 kHz. El delegate local solicita Opus para live; el contrato de laboratorio de grabación también solicita Opus, aunque la ruta de grabación HKSV aún no está implementada. El delegate omite codec/dimensiones/fps/bitrate/opciones de encoder de video y solicita parámetros RTP de transporte solamente. Cuatro capturas externas de loopback simultáneas compararon 4K (335 AUs), 2K (451), 1080p (419) y 360p (210) contra sus fixtures: todos los AUs de salida coinciden byte por byte con una secuencia consecutiva de origen. Esto verifica identidad HEVC solo fixture→RTSP local; no mide pérdida RTP, no prueba la captura SDK Camera.UI/delegate/SRTP ni Apple Home. El bitstream recibido por Apple Home sigue `UNKNOWN_NOT_VERIFIED`.

**Límite obligatorio:** se permite adaptar RTP/SRTP sin cambiar el contenido codificado de video; no se permite decodificación, escalado ni recodificación HEVC. Solo el audio puede transcodificarse, y únicamente para coincidir con la negociación concreta de HomeKit. Live y grabación son negociaciones independientes; la ruta de grabación permanece pendiente hasta observar su formato real.

**Fase 2 — HKSV3 remoto y grabación:** WebRTC remoto y SFrame según negociación; grabación HKSV por eventos con buffers y motion; motion zones; pairing, recuperación y cleanup validados en el flujo seguro; pruebas locales y remotas con el Hub actualizado. CMAF direct ingest es opcional y separado.

## Estado al iniciar Fase 1

- Checkout: `/Users/chrisalvir/Desktop/GITHUB PROJECT/HOMEKIT 4K PLUGIN CUI`.
- Rama de trabajo actual: `phase/hksv3-local`, creada desde `phase/4-audio-engine` para aislar HKSV3. La rama de audio sigue intacta en su commit previo; la nueva rama hereda el commit local que ya estaba un commit por delante de `origin/phase/4-audio-engine`.
- Hay cambios locales previos en pairing/QR, estado de Admin y `package.json`; también está sin commit `docs/hksv3-ios27-audit-plan.md`. Se preservan intactos. No se ha hecho commit ni push en esta actualización.
- Rama sigue en `phase/hksv3-local`. No se cambió de rama ni se instalaron dependencias.
- Camera.UI 2.3.0 real del MacBook está abierta tras el inicio de sesión del usuario; HomeKit 4K 0.4.0 sigue instalado. Solo se usó `HOMEKIT 4K LAB CAMERA`. Su registro tiene tres source IDs asignados a alta/media/baja; las capturas concurrentes de loopback no cuentan aún como sesiones SDK ni prueba HKSV3. No se publicó un accesorio ni se usó el QR. Otros dispositivos descubiertos por la red no se abrieron ni usaron.
- Observación posterior del log local de Camera.UI (16-oct-2026, 22:16–22:23): `hksv3-native-low` genera ciclos de EOF/reconexión; aparecen timeouts de snapshot y un `exit status 187`, y el worker llega a registrar `Buffered source connected: 640x360` antes de volver a recibir EOF. `lab-loopback-h264` falla al conectar a `127.0.0.1:18554` (`connection refused`) y luego registra `DESCRIBE 404`. La configuración local de go2rtc apunta esa fuente a `18554/HOMEKIT_4K_LAB_CAMERA` y las fuentes nativas media/baja a `18564/HK4K_NATIVE_MEDIUM` y `18564/HK4K_NATIVE_LOW`; al comprobarlo no había listener en `18554`. Esto demuestra que los productores RTSP externos usados en el laboratorio ya no estaban activos. No demuestra un defecto del protocolo HAP, del passthrough HEVC ni del audio. La interfaz gráfica estaba bloqueada durante esta observación; la validación SDK/delegate/Apple Home sigue pendiente.
- Se reactivaron productores go2rtc temporales, ambos ligados exclusivamente a `127.0.0.1`: PID 96805 en `18554` sirve el fixture HEVC 4K + AAC-LC de 16 kHz como `HOMEKIT_4K_LAB_CAMERA`; PID 96841 en `18564` sirve los fixtures 1080p y 360p como `HK4K_NATIVE_MEDIUM/LOW`. Los puertos WebRTC auxiliares (8555/8556) también se limitaron a localhost. Capturas FFmpeg directas de dos segundos en las tres rutas terminaron correctamente; la captura 4K inspeccionada muestra HEVC Main 3840×2160 a 24 fps y AAC-LC mono a 16 kHz. Eso comprueba fixture→go2rtc RTSP, no SDK/delegate/SRTP/Home. Tras reabrir 18554, Camera.UI registró `Buffered source connected: 3840x2160`; el snapshot del host siguió generando `exit status 183/187`, fallo separado que no se clasifica como RTP/HKSV3. Los productores temporales siguen activos para poder continuar la inspección en el siguiente paso.
- La inspección del SDK instalado `@camera.ui/sdk` 1.4.1 confirma tipos públicos para `RtpSession.startStream`, opciones de audio Opus (sampleRate/channels/frameDuration), RTP events, `onEnded`, y `CameraDeviceSource.createRtpSession`. La declaración de tipos confirma el contrato API, no que el host cumpla Opus al ejecutarlo ni que omitir parámetros de video garantice passthrough.
- La captura de entrada HEVC 4K usó el SDK Camera.UI efectivo y `RtpSession.startStream({video:{codec:'hevc'}})`: 2,073 RTP packets, 130 HEVC access units, cero incompletas y cero pérdidas. `processingTraceState=NOT_EXPOSED`, clasificación `UNKNOWN_NOT_VERIFIED`. Esto no valida tres tiers, SRTP hacia Apple, audio, HAP ni Home.
- Hay un prototipo local no upstream en `src/hksv3/LocalRtpProtocol.ts` y `LocalRtpDelegate.ts`, conectado al publicador en esta rama. El código anuncia tiers HEVC/Opus y prepara SRTP. Los tests internos cubren TLV/control y delegate con mocks; no sustituyen una implementación auditada por Apple/Home.
- El publicador exige tres fuentes Camera.UI HEVC distintas; la cámara sintética tiene una. Por ello falla cerrado y ningún accesorio HKSV3 se publicó.
- El HAP vendorizado declara `@homebridge/hap-nodejs` 2.2.3-homekit4k.1. La inspección muestra `CameraController` clásico; no existe `SecureVideoController` upstream incorporado. La ruta nueva agrega servicios a mano y requiere comparación/validación de compatibilidad antes de considerarse confiable.
- La PR de HAP-NodeJS #1132 es `Draft`. Su autor documenta una implementación `SecureVideoController` separada, ruta local Multi-Tier RTP, ruta remota WebRTC y grabación por HDS; también comunica que CMAF direct upload sigue sin validar. Se toma como referencia de laboratorio en evolución, no como dependencia estable ni norma.
- Fase 3 prueba paquetes RTP HEVC de fixtures en laboratorio; no es un accesorio HKSV3 ni prueba en Apple Home.
- La evidencia de Fase 4 no valida Opus funcional de extremo a extremo; los fallos de señal permanecen registrados y no se borran.
- Se prepararon fixtures de 30 s con audio sintético AAC-LC mono 16 kHz **como entrada**. Capturas RTSP simultáneas de cuatro fuentes locales dieron HEVC 4K@24, 2K@29.97, 1080p@30 y 360p@15; 335/335, 451/451, 419/419 y 210/210 AUs VCL coinciden con secuencias contiguas de origen. El método no ofrece contadores RTP de pérdida, así que esa métrica queda desconocida. Esto verifica identidad fixture→loopback RTSP, no Camera.UI SDK, delegate, SRTP ni Apple Home. Los streams video iniciaron cerca de 1.06 s después del origen de captura por la unión/GOP; la sincronía A/V final queda pendiente.
- Una captura previa desde la salida go2rtc de Camera.UI con fixtures de 10 s falló: clips cortos, CSeq/DTS discontinuos, timestamps ausentes y FPS incorrectos. Se conserva como fallo y no se borra.
- Se corrigió la política de audio: live y el componente de prueba de grabación solicitan Opus a 48 kHz. El Admin ya no ofrece AAC como salida de grabación HKSV3. Esto no prueba ni implementa la grabación HKSV real.

## Trabajo inicial realizado en Fase 1

Se añadió `src/hksv3/VideoTierResolver.ts`, el prototipo local RTP y sus pruebas. El resolver:

- codifica las resoluciones/fps de los tiers HIGH/MEDIUM/LOW de Apple para sensores 4K, 2K y 1080p;
- requiere codec, dimensiones y fps medidos; una declaración del host no basta;
- no infiere el codec por resolución ni reasigna una fuente a un tier solo por el nombre;
- no marca tiers como `SUPPORTED` hasta que su fuente figure en evidencia explícita de entrega concurrente;
- separa `SUPPORTED`, `UNSUPPORTED` y `UNKNOWN` y advierte que su resultado no demuestra conformidad HAP, bitrate, SRTP ni reproducción.

El resolver se conecta a la selección de tiers del publicador. Su evidencia concurrente sigue siendo solo una estructura de datos para tests; el host no ha generado esa evidencia.

## Verificación de esta actualización

- `pnpm check` con Node 24.19.0: build, typecheck, lint y 142/142 pruebas pasan.
- Cobertura serial: 82.01% líneas, 76.11% ramas y 81.40% funciones. Una primera cobertura paralela tropezó con `ENOTEMPTY` al limpiar un directorio MQTT; la ejecución serial pasó.
- `git diff --check`: pasa.
- Una ejecución previa tuvo un fallo intermitente `ENOTEMPTY` en la limpieza de una prueba MQTT no relacionada; la prueba aislada y la suite completa posterior pasaron.
- El build regeneró un archivo vendorizado; se restauró el archivo a su estado previo a la verificación. No se añadieron dependencias.
- La auditoría concluye Fase 1 NO COMPLETA: entrada HEVC real de Camera.UI probada, pero faltan tres salidas observadas concurrentes, salida RTP/SRTP negociada con Home, Opus comprobado y lifecycle real del accesorio.
- El guard de publicación incluye ahora `ConcurrentTierProbe`: inicia tres fuentes HEVC del SDK a la vez, valida unidades de acceso, solapamiento y cleanup, y correlaciona `runId`/`attemptId`/`sessionId`. Solo se ha probado con mocks automatizados; el guard no se ha ejecutado aún dentro del Camera.UI real.

## Próximo trabajo de Fase 1

1. Encontrar una fuente sintética o fixture Camera.UI compatible que exponga los tres tiers HEVC nativos. No pedir `width`, `height`, `fps` ni `bitrate` para derivar perfiles desde un solo stream, pues eso puede implicar reencode.
2. Capturar simultáneamente cada fuente nativa, medir dimensiones/fps/bitrate y cotejar las access units de origen y salida del delegate antes de SRTP. El tramo fixture→RTSP de Camera.UI ya pasó una comparación de 120 cuadros; falta completar evidencia para cada tier y el tramo HKSV3.
3. Contrastar manualmente los TLV/características con la guía de Apple y con una base HAP compatible; no declarar interoperabilidad por tests de round-trip propios.
4. Habilitar el accesorio solo después de una base de tiers medida; después solicitar al usuario que escanee QR para probar live HEVC local y Opus en Apple Home.
5. No tocar producción y no empezar Fase 2 hasta satisfacer los criterios de cierre abajo.

## Condiciones para cerrar Fase 1

- Requisitos de tres tiers aplicables a la clase de sensor se observan como salidas reales del host y se verifica su entrega concurrente.
- El controller seguro es independiente del controller clásico; H.264 clásico conserva pairing y live video.
- Apple Home negocia y reproduce video HEVC local por el transporte Multi-Tier RTP, con sesiones cerradas correctamente.
- Opus cumple los parámetros de Apple y la señal se escucha inteligible, con reloj y sincronía medidos.
- No se llama al resultado “HKSV3 completo”; quedan registrados WebRTC/SFrame, eventos/recording y CMAF para Fase 2.
- Build, typecheck, lint, tests y cobertura no sufren regresión.

## Restricciones vigentes

Solo MacBook de desarrollo, Camera.UI local, cámara sintética y fixtures/loopback. Sin Mac mini M4, cámaras reales, accesorios de producción, release, publicación npm, PR, merge a `main`, ni inicio de Fase 2 hasta completar y revisar Fase 1.

## Continuación solicitada: HKSV H.264 + HKSV3 HEVC / WebRTC / SFrame (2026-10-17)

El usuario cambió la prioridad: completar la ruta HKSV H.264 y HKSV3 H.265/HEVC, e iniciar WebRTC/SFrame dentro de HomeKit 4K porque Camera.UI no los suministra. El video HEVC debe seguir por passthrough; solo se permite transcodificar el audio a Opus. Para H.264, la ruta de audio HKSV debe negociarse y transcodificarse al formato que HomeKit solicite (AAC-ELD si Opus no es aceptado para grabación). Esta solicitud actualiza la prioridad anterior de esperar el escaneo del QR; no autoriza tocar la Mac mini M4, cámaras reales, instalar/reiniciar Camera.UI, pairing/HomeKit, publicar, hacer release/PR/merge o empezar Production Pilot.

Estado de código al checkpoint:

- Checkout continúa en `phase/hksv3-local`, con numerosos cambios locales anteriores sin commit. Se preservaron; no se cambió de rama, no se limpió el árbol, no se hizo commit/push ni se instaló el plugin.
- Se añadió `werift@0.23.0` para el transporte WebRTC implementado por el plugin.
- `src/hksv3/SFrame.ts` conserva el vector RFC 9605 AES-128-GCM y ahora añade las suites HKSV3 AES-256-CTR/HMAC-SHA512 con tag de 80 bits para video y 32 bits para audio, derivación HKDF separada por SSRC y claves aleatorias por sesión. El contraste de algoritmo/protocolo usa el plugin oficial Camera.UI como referencia, pero el cifrado añadido todavía solo tiene round-trip propio; falta vector independiente específico de Apple/cliente.
- `src/hksv3/SFrameRtp.ts` añade reconstrucción de NAL/access units H.264/HEVC en formato de longitud-prefijada y packetización/depacketización RTP del payload SFrame. Se probaron casos sintéticos, fragmentación y recuperación H.264/HEVC; falta endurecer detección de pérdida/reordenamiento de RTP antes de considerarlo apto para sesiones reales.
- `src/hksv3/WebRtcSecureVideoSession.ts` crea un offer WebRTC local con video H265 y audio Opus, expone los datos de clave SFrame, acepta answer/candidatos, arranca una sesión Camera.UI y hace cleanup idempotente. Su entrada de audio pide PCMA y conecta el transcoder Opus propio del plugin; los parámetros de video de encoder/dimensiones se omiten. Un test automatizado generó/inspeccionó un offer local y cerró la sesión.
- Una prueba exploratoria con dos peers Werift en loopback llegó a estado conectado y arrancó la sesión sintética, pero el proceso de prueba dejó handles del runtime y no terminó por sí solo. Se retiró esa prueba de la suite para no dejar una regresión colgada; no se afirma aún cleanup completo de WebRTC ni recepción de RTP cifrado por el peer. Investigar y corregir ese ciclo de vida antes de integrar esta clase en HAP.
- Esta clase aún NO está conectada a una implementación `SecureVideoController`/controlador HAP HKSV3 de esta rama. Solo se comprobó de forma exploratoria el offer/answer local y que dos peers Werift alcanzan `connected`; el intercambio de señalización HAP, envío/recepción de RTP/SFrame, audio extremo a extremo, interop con Apple Home y passthrough del video por WebRTC siguen sin comprobarse. `VERIFIED_PASSTHROUGH` sigue prohibido sin cotejo de bitstream de salida.
- El controlador HAP clásico sigue siendo solo Live RTP/SRTP. `src/recording/RecordingAdapter.ts` continúa indisponible (`available=false`); HKSV H.264 por eventos, prebuffer, fragmentos FMP4 y AAC real todavía no están implementados. El AES-GCM/SFrame no forma parte de HKSV H.264 clásico.
- Camera.UI SDK 1.4.1 brinda sesiones RTP/FMP4 y transcodificación configurable, pero no WebRTC, SFrame ni su señalización HomeKit; por eso esas piezas corresponden al plugin. La referencia encontrada es el plugin oficial `cameraui/plugins` (`camera-ui-homekit`), no evidencia de que este fork funcione con Apple.

Verificación actual, Node 24.19.0: `pnpm check` completó build, typecheck, lint y 161 pasadas/0 fallos/3 saltos; `pnpm test:coverage` completó con 80.00% líneas, 75.73% ramas y 80.23% funciones. Los saltos son pruebas de integración AAC-ELD/Opus que requieren el binario FFmpeg de Camera.UI. La prueba automatizada repetible comprueba oferta local y cierre; la negociación exploratoria de dos peers llegó a `connected` y arrancó la fuente sintética, pero el proceso no terminó de forma limpia, así que no cuenta como prueba aprobada de lifecycle. No se probó recepción de RTP/SFrame en el peer, Apple Home ni la ruta real del SDK Camera.UI. Aún falta revalidar toda la ruta HAP clásica y terminar su grabación.

### Siguiente trabajo obligatorio

1. Endurecer assembler/packetizer frente a pérdida, secuencias fuera de orden, tamaño límite, marcadores incompletos y rollover RTP.
2. Conectar `WebRtcSecureVideoSession` a la señalización HAP HKSV3 compatible (offer/answer, ICE, reoffer, actualización/retirada de claves, sesiones expirada/cancelada y cleanup), sin copiar un contrato draft como si fuera estable. Usar el controlador seguro upstream/referencia con licencia y avisos correspondientes, o implementar el contrato exacto desde documentación primaria y registrar su madurez.
3. Probar una negociación de dos peers en loopback con el transporte local, verificar DTLS y que los frames RTP de salida sean SFrame correctamente packetizado. Luego probar solo la fuente sintética Camera.UI, midiendo continuidad/timestamps y evidencia de identidad de HEVC.
4. Implementar el delegate real de grabación H.264 HKSV mediante APIs HAP disponibles: configuración, evento, prebuffer y FMP4; negociar AAC por separado, inspeccionar `mp4a`/ASC, tiempos `mdhd/tfdt/trun`, presencia y continuidad de muestras. No afirmar AAC-ELD ni un perfil sin medirlo.
5. Resolver el controlador HKSV3 de grabación de HEVC/Opus aparte de la ruta WebRTC live. Los contratos HAP vendorizados actuales solo modelan grabación H.264 clásica; no declarar HKSV3 grabación terminada antes de incorporar una implementación de controlador HDS/recording compatible.
6. Probar checks completos, cobertura y evidencia de laboratorio antes de cualquier prueba Apple Home; mantener los fallos/UNKNOWN junto con positivos.

Detenerse después de implementar y validar localmente las rutas autorizadas. Cualquier pairing, escaneo QR, instalación/activación en Camera.UI, prueba en Apple Home o cambio a otra fase requiere autorización/acción posterior del usuario.

## Continuación de implementación y estado guardado — 2026-10-17

Alcance preservado: trabajar solo en `phase/hksv3-local` y el MacBook de desarrollo. Sin Mac mini M4, cámaras reales, instalación/pairing Apple Home, publicación, npm release, PR o merge. El árbol de trabajo ya contenía cambios locales amplios al comenzar; no se descartaron ni se hizo commit/push.

### Avance implementado en esta continuación

- El HAP vendorizado ahora incorpora la distribución de Secure Video del commit `seydx/HAP-NodeJS@f844d293d62d843d7c7d5e9363bb606fd841ee00`, la misma interfaz que usa el plugin oficial Camera.UI. Incluye `SecureVideoController`, los tipos TLV, delegados WebRTC/Multi-Tier RTP, credenciales, HDS snapshots y CMAF ingest. Se conservó el patch local de ChaCha portable de HomeKit 4K y se actualizó `vendor/hap-nodejs/PATCH.md` con procedencia/licencia y límites. Versión local declarada: `2.2.3-homekit4k.2`.
- `InspectableHapAdapter` comprueba la presencia de `SecureVideoController`; prueba de importación del runtime real del paquete pasa.
- Se añadió `HapWebRtcDelegate`, un bridge de señalización compatible con el contrato WebRTC del controlador: oferta con SFrame obligatorio, respuesta, reoferta, update-session, máximo configurable, rechazo de duplicados/exceso, y cierre/idempotencia. `WebRtcSecureVideoSession` ya procesa reoferta y rechaza explícitamente actualizaciones de claves receptoras hasta que exista talkback.
- Tests nuevos prueban flujo de ofertas/respuestas/reoferta/fin, límites de sesión, SFrame requerido, limpieza tras error y reintento.

### Verificación de esta continuación

- `pnpm check` con Node 24.19.0: build, typecheck, lint y 163 pasadas, 0 fallidas, 3 omitidas (las tres rutas que necesitan el FFmpeg nativo de Camera.UI).
- `pnpm test:coverage`: 80.02% líneas, 75.79% ramas, 80.00% funciones.
- `pnpm test:media` pasó con el FFmpeg ya incluido por Camera.UI en el MacBook: ejercicio sintético H.264 1080p→720p, 90 paquetes entrada/salida y clasificación correcta `VIDEO_TRANSCODING` (0 paquetes coincidentes); archivos temporales eliminados.
- `pnpm smoke:bundle` pasó, protocolo 2 y HAP `2.2.3-homekit4k.2 NATIVE`; el propio smoke aclara que usa fixture de inyección SDK, no host real ni medios.
- `git diff --check` pasa tras corregir whitespace heredado en la distribución HAP.
- `pnpm test:audio` no pudo ejecutarse: faltan los WAV/M4A/Ogg retenidos que exige `docs/audio-fixtures-manifest.json`; no se regeneraron para evitar reemplazar fixtures canónicos/hashes. La ejecución fallida no alteró ese manifiesto.

### Aún NO está terminado ni habilitado para accesorios

- `HapWebRtcDelegate` aún no se conecta a `SecureVideoController` dentro del accesorio por cámara ni a la publicación HAP.
- El puente es de signaling; no demuestra negociación real con Apple, recepción/descifrado de RTP SFrame en un peer, audio extremo a extremo ni cierre limpio de Werift tras una sesión conectada. El test de dos peers previo dejó handles y no fue aceptado como verificación.
- La ruta H.264 clásica sigue sin `CameraRecordingDelegate`, prebuffer por evento, stream HDS de fragmentos FMP4 AAC y validación contra una solicitud de HomeKit. `src/recording/RecordingAdapter.ts` continúa con `available=false`.
- HKSV3 todavía no tiene delegate de grabación HEVC/Opus integrado. La ingesta CMAF del fork HAP no equivale por sí sola a grabación HKSV3 validada.
- SFrame usa vector RFC 9605 para AES-128-GCM y round-trip local para las suites HomeKit CTR/HMAC; sigue pendiente vector independiente/cliente Apple para las suites HKSV3.
- No declarar HKSV/HKSV3 completos ni `VERIFIED_PASSTHROUGH`. El código actual es una base de integración y tests, no un producto audiovisual terminado.

### Siguiente trabajo para retomar sin rehacer

1. Finalizar `test:media` y checks del bundle; si fallan, corregir solo regresiones de este cambio.
2. Implementar grabación H.264 de eventos con API Camera.UI FMP4 y `CameraRecordingDelegate` clásico; probar init/media, AAC ASC real, `mdhd/tfdt/trun`, continuidad, evento/prebuffer y cancelación.
3. Integrar `HapWebRtcDelegate` y el delegate Multi-Tier RTP dentro de `SecureVideoController` únicamente detrás de guardas que exijan perfil medido y recording delegate funcional. Implementar claves SFrame entrantes/rotación y cleanup sin handles residuales.
4. Resolver por separado la grabación HKSV3. Después ejecutar loopback RTP/WebRTC con recepción peer y cotejo source→RTP, luego prueba Apple Home local con el usuario presente.
5. Mantener todos los caminos no demostrados en `UNKNOWN_NOT_VERIFIED`; no instalar en producción ni marcar fase completa antes de validar live y clips en Apple Home.

## Puente WebRTC conectado al accesorio — 2026-10-17

El usuario pidió completar la conexión del bridge al accesorio, no detenerse en la auditoría. En `CameraAccessoryManager.publish`, `HKSV3_LOCAL_HEVC` ahora crea un `HapWebRtcDelegate` con la fuente HEVC HIGH medida y lo pasa, junto con el `LocalSecureVideoRtpDelegate`, al `SecureVideoController` vendorizado de HAP. El helper `makeSecureVideoController` configura H.265, tiers medidos, audio Opus/48 kHz/20 ms, signaling WebRTC/SFrame, RTP/SRTP, snapshot HDS y recording HDS. El `SecureVideoController` queda adjunto con `accessory.configureController`; desaparece de esta rama el servicio RTP manual como controlador de publicación. La limpieza del accesorio cierra sesiones WebRTC, grabación y RTP.

La interfaz HAP vendorizada exige un recording delegate HDS con configuración H.264/AAC-LC. El manager ahora exige una segunda fuente de Camera.UI con H.264, 1080p o 720p, fps permitido y metadatos probados, para alimentar HDS sin pedir transcodificación de video. Si no existe tal fuente, la publicación falla cerrada con un mensaje claro. Así, el live Multi-Tier HEVC permanece separado del recording HDS H.264. **Esto no resuelve ni demuestra grabación HKSV3 HEVC**; el pipeline CMAF/HDS HEVC queda pendiente. El audio Opus de live sigue encaminado por su delegate; audio en el clip HDS sigue siendo AAC-LC y requiere validación de muestras/reproducción.

Se añadió `tests/secure-video-controller.test.ts`, que instancia la biblioteca HAP real, configura un accesorio sin publicarlo y verifica que `SecureVideoController` queda registrado con codec H.265 y con las instancias exactas de `HapWebRtcDelegate`/Multi-Tier RTP. No establece interop Apple, negociación real, recepción SFrame por el cliente, playback de live, grabación, ni passthrough demostrado. No se abrió Camera.UI, no se activó ni publicó un accesorio y no se hizo pairing durante esta continuación.

Verificación de esta continuación: `pnpm check` pasó (build, typecheck, lint, 166 pass / 0 fail / 3 omitidos); `pnpm smoke:bundle` pasó (protocolo 2, HAP `2.2.3-homekit4k.2`, pero el smoke usa fixture de inyección y no host real). Los 3 tests omitidos necesitan FFmpeg nativo configurado. Worktree continúa sucio y sin commit/push; se conservaron cambios ajenos a este subtask.


## Corrección de exportación HEVC y QR nativo en Hub — 2026-10-17, MacBook

Este checkpoint reemplaza la afirmación anterior de que hacía falta una fuente H.264 adicional para publicar una cámara HEVC. Esa guarda fue una interpretación incorrecta del tipo de configuración HDS del fork HAP. La referencia oficial cameraui/plugins `28f653ed2153b1a67e6c513002f6effcf1aeaa35` entrega HEVC también en HDS. El usuario autorizó ahora expresamente exportar la cámara HEVC que añadió al Camera.UI local; la inspección CUA confirmó la aplicación local /Applications/camera.ui.app, URL 127.0.0.1:3543, con una sola cámara adoptada `IPCAM IPC`. No se accedió a la Mac mini M4 ni se adoptaron las demás cámaras descubiertas.

Cambios implementados y desplegados en el Camera.UI del MacBook:

- `cameraSettingsSchema` registra el formulario mediante el API oficial `camera.createStorage`. El QR personalizado, PIN y acción de exportar quedan dentro de Cámara > Plugins > Hub > HOMEKIT 4K > EMPAREJAMIENTO. La explicación previa de que ese API no permitía mostrar el QR allí era incorrecta.
- La exportación por cámara se encola en segundo plano, evita duplicados y muestra errores sanitizados para no superar el RPC de 10 segundos mientras mide el stream. El modo H.264/HEVC se decide mediante sonda real de la fuente seleccionada.
- La ruta HEVC ya no exige una fuente H.264 adicional ni fabrica tres encodings. Publica el perfil nativo que pudo medir. El resolver estricto de tres tiers permanece como comprobación de conformidad, separado de esta ruta de compatibilidad/prueba. Una sola fuente no satisface por sí sola toda la guía Apple.
- `AudioOnlyFmp4Session` abre el RTSP proporcionado por Camera.UI con FFmpeg del host: `-c:v copy`, sin resolución/fps/encoder de video. Convierte exclusivamente audio a AAC-LC para HDS o a Opus mono 48 kHz/20 ms para CMAF. No imprime URLs/argumentos privados; limita buffers/colas y termina su proceso al cerrar.
- `HevcOpusCmafDelegate` está conectado a `SecureVideoController.ingest`: buffer acotado, init HEVC/Opus real, fragmentos con duración medida y keyframe inicial, límites de consumidor, ventanas NTP de upload, señal AbortSignal y cleanup. El controller vendorizado aporta claves/certificados y transporte mTLS. El endpoint DASH-IF debe recibir los bytes CMAF sin prefijo de cifrado externo; una prueba de Apple Home rechazó el init con HTTP 400 y todavía NO hay clip iCloud verificado.
- `CameraUiHdsRecordingDelegate` puede usar la misma fuente HEVC con AAC-LC, sin convertir video. La opción RecordingAudioActive controla la inclusión de audio. HDS es una ruta de compatibilidad distinta de la ruta CMAF/Opus. Si el Home Hub escoge HDS, no se debe afirmar que ese clip tiene Opus.
- Se integró normalización tfdt y producer reference time (`prft`) siguiendo la referencia Camera.UI, con copyright y licencia MIT conservados dentro de `RecordingTiming.ts`. La referencia advierte un problema de tvOS con prft ausente; no se ha reproducido ese comportamiento en este laboratorio.
- El live HEVC conserva el delegate Multi-Tier RTP y WebRTC/SFrame. En esta build live todavía pide PCMA 8 kHz al SDK y lo convierte a Opus con el proceso propio; esto limita ancho de banda aunque la cámara tenga otra pista nativa de 16 kHz. CMAF/HDS, en cambio, leen audio nativo por RTSP. No ocultar esta diferencia ni afirmar captura live de 16 kHz.

Verificación:

- `pnpm check`: build/typecheck/lint correctos; 174 tests, 168 pass, 0 fail, 6 skip por integraciones opt-in.
- Se ejecutaron aparte los 3 tests nuevos de integración con el FFmpeg incluido por Camera.UI y el fixture sintético local 2K/AAC 16 kHz. Los 3 pasaron: HEVC copy + AAC; HEVC copy + Opus; contrato `streamClip` CMAF HEVC/Opus. Cada prueba de proceso comparó las AUs de video contra el MP4 original sin diferencias y decodificó su audio. Eso no prueba audio de la cámara real ni Apple Home.
- `smoke:bundle` pasó tras corregir una aserción obsoleta que exigía HAP .1 cuando el paquete ya está fijado en .2. Smoke sigue siendo fixture SDK, no host real.
- Para la corrección CMAF posterior: `pnpm check` pasó (178 tests, 172 pass, 0 fail, 6 omitidos no relacionados); con FFmpeg de Camera.UI y fixture sintético 2K, los 3 tests de grabación pasaron incluyendo HEVC copy + Opus + contrato CMAF. `pnpm test:coverage` informó 81.37% líneas, 74.54% ramas y 78.26% funciones.
- `git diff --check` pasó. Sin commit/push. La rama continúa `phase/hksv3-local`; los cambios locales anteriores se preservan.
- ZIP desplegado SHA-256: `c1358e16b5d3baadebbdbfecbb71c41d043a9ec4fd4bfc584855425db50268d8`.
- Se deshabilitó únicamente HOMEKIT 4K, se reemplazó mediante `scripts/install-local-bundle.mjs` usando el extractor/instalador de Camera.UI y se volvió a habilitar. Copia anterior conservada en `.homekit4k-previous-aezYxU` bajo la carpeta local de plugins. No se modificó el código de Camera.UI ni go2rtc.
- El runtime real registró HAP `2.2.3-homekit4k.2`, crypto `PORTABLE`, Camera.UI 2.3.0 / SDK 1.4.0 / Node 24.21.0.
- A las 10:29:50 (Costa Rica), el log local registró `accessory-published`, HEVC 2560x1440. La ventana de medición observó 19.817 fps y 414 kbps; son métricas de ventana, no garantía de máximo del encoder ni conformidad de tiers Apple. La sonda encontró audio MPEG4-GENERIC 16 kHz mono y PCMA 8 kHz, entre las pistas expuestas.
- CUA confirmó en el formulario real `published=true`, `paired=false`, `pending=false`; `OpenCV Motion` figura como entidad asociada. Se mostró y dejó visible el QR diseñado con la casa amarilla y PIN independiente. No se copia el PIN/setupURI a documentación o Git.

Próximo paso concreto: el usuario escanea el QR visible, abre live y habilita grabación con audio en Apple Home. Registrar qué ruta pide el Home Hub (Multi-Tier/WebRTC, HDS o CMAF), fallos originales, codec de audio realmente entregado y reproducción. Si pide HDS, esa ruta sigue negociando AAC: no etiquetarla como Opus. No afirmar HKSV3 completo, audio audible, subida iCloud ni passthrough global antes de esa prueba. La guía exige más tiers/concurrencia que esta cámara/build actualmente demuestran. No modificar ni reiniciar el accesorio mientras el usuario realiza su primer emparejamiento.

## Corrección de subida CMAF tras rechazo HTTP 400 — 2026-10-17

El log real registró tres solicitudes Apple `SHOULD_RECORD` (`activity=1`), cada una con `clip-start` y después `PUT video/video.init (1416 bytes) -> 400`; no hubo `clip-uploaded`. FFmpeg produjo un init de 1384 bytes. La diferencia exacta de 32 bytes correspondía al envoltorio `IV(16) + tag AES-GCM(16)` que `CMAFIngest` añadía al archivo y luego declaraba `video/mp4`. El payload dejaba de comenzar con `ftyp`, incompatible con un init fMP4 de DASH-IF Interface 1.

Corrección implementada, probada y desplegada localmente: CMAF init/media se envían como fMP4 sin envoltorio externo, sobre la conexión mTLS provisionada. La salida HKSV3 CMAF usa Opus mono 48 kHz, valida el sample entry `Opus` + `dOps` antes de arrancar y conserva HEVC con `-c:v copy`. HDS continúa separado con AAC-LC.

La prueba de contrato comprueba que el init enviado empieza en `ftyp`, que los fragmentos empiezan en `moof`, y que se envían a `video/video.init` y `video/segment_1001.m4s` con los MIME types esperados. El test de proceso con FFmpeg de Camera.UI y fixture sintético 2560x1440 confirma HEVC AU por AU sin reencode y audio Opus decodificable. En Camera.UI 2.3.0 del MacBook, el log de 2026-10-17 17:01 (Costa Rica) confirma `audio=opus`, init `ftyp,moov` (1349 bytes), primer fragmento (65,579 bytes), mismo accesorio publicado y runtime Node 24.21.0. Esto prueba el arranque local del pipeline, no la aceptación del publishing point de Apple.

El siguiente criterio pendiente es generar un evento nuevo y observar respuesta 2xx para `video/video.init`, subida de los `.m4s`, `clip-uploaded` y reproducción del clip en Casa con audio. La hipótesis de transportar CMAF claro por mTLS también aparece en la descripción del PR experimental [go2rtc #2343](https://github.com/AlexxIT/go2rtc/pull/2343), que explícitamente no demuestra interop Apple; el formato/paths siguen respaldados por [DASH-IF Interface 1](https://dashif.org/Ingest/). No declarar resuelto el HTTP 400 ni HKSV3 completo hasta la prueba real en Apple Home.

### Corrección del objetivo de grabación — 2026-10-17

**HECHO COMPROBADO:** el usuario generó movimiento. El plugin notificó `activity=1`, Apple inició dos clips, y ambos fueron rechazados en `video/video.init` con HTTP 400; no se subió ningún fragmento y no apareció `clip-uploaded`.

**CORRECCIÓN DE LA HIPÓTESIS ANTERIOR:** que DASH-IF documente fMP4 claro no demuestra que el endpoint Apple lo acepte. La PR HAP-NodeJS #1132, que mantiene el mismo autor de la biblioteca vendorizada, reporta explícitamente que CMAF direct upload aún no funciona y que cada intento al publishing point devuelve 400 vacío; reporta HDS HKSV3 como la ruta de recording que sí probó. Por ello no se debe seguir cambiando cifrado, playlists o tiempos del CMAF sin una traza/contrato de Apple que lo sustente.

**CAMBIO LOCAL ACTUAL:** la publicación HEVC ya no suministra `ingest` al `SecureVideoController`; así deja de anunciar los servicios que seleccionan CMAF directo y conserva recording por HDS sobre el Secure Video Controller. El live HEVC/Opus y el pairing siguen intactos. Se instrumentó el delegate HDS con `recording-active`, `hds-source-ready`, `hds-stream-start` y `hds-stream-end` para observar si el Home Hub abre el transporte y qué bytes recibe.

**LÍMITE:** la ruta HDS actual transcodifica solo el audio a AAC-LC para grabación; el audio live sigue negociándose como Opus. Esto no cumple aún el requisito de Opus dentro del clip. La grabación HEVC/HDS debe probarse con un movimiento nuevo antes de declararla funcional. CMAF HEVC/Opus permanece bloqueado por rechazo del endpoint Apple; no se afirma que exista clip, grabación HKSV3 completa ni passthrough validado en Home.

### Selección de entrada de audio HDS y estado de la fuente — 2026-10-17

**HECHO COMPROBADO:** `probeAudioSource` reporta AAC 16 kHz mono para IPCAM IPC. La ruta RTSP explícita `audio=aac` mostró solo HEVC y FFmpeg salió con `Stream map matches no streams`; la ruta SDK genérica `audio: true` anunció HEVC + AAC 16 kHz mono. Es una diferencia real entre las rutas del host.

**CAMBIO LOCAL AÚN NO DESPLEGADO:** `AudioOnlyFmp4Session` ahora puede recibir el codec medido y solicitar la ruta genérica de Camera.UI para AAC; codifica la salida AAC-LC a 48 kHz mono y mantiene `-c:v copy`. Si no hay audio se registra la razón y stderr sanitizado antes del fallback silencioso. El mapeo de codecs del SDK tiene test. `pnpm check` había pasado antes de este último ajuste de la ruta genérica; el suite registró 179 tests, 173 pass, 0 fail, 6 skip. El bundle final debe reconstruirse, pero no reinstalarse mientras el usuario informa que la cámara no responde.

**INCIDENTE DE VALIDACIÓN:** durante el diagnóstico abrí más de una sesión RTSP de prueba mientras Camera.UI y el plugin ya tenían sesiones activas. Cerré los procesos RTSP manuales; no volví a abrir pruebas. Reconozco que esa carga adicional pudo contribuir a que la vista del usuario dejara de responder. El log de Frame Worker continuó reportando fuente HEVC 2560×1440 conectada y eventos de detección hasta 17:14:20 Costa Rica; esto solo demuestra recepción local por Camera.UI en esos instantes, no recuperación de la vista de Apple Home ni de la cámara física. La cámara del usuario no se considera recuperada hasta comprobar el live view correspondiente.

En la primera instalación de esta corrección sí quedó cargada temporalmente una build que solicitó `audio=aac`; el log mostró que esa sesión cerró y activó `silentAudioFallback=true`. La build corregida final se instaló después con la ruta genérica AAC nativa. El log nuevo registra `inputAudioCodec=auto`, `silentAudioFallback=false`, init HEVC/AAC-LC y un primer fragmento de 98,193 bytes; un HDS request posterior terminó con 5 fragmentos/786,357 bytes y `aborted=true`. No hubo evento `clip-uploaded` ni confirmación de reproducción, por lo que eso demuestra que el transporte produjo media, no que Casa guardó el clip.

El usuario informó que la cámara no responde y no pudo confirmar el clip. El dashboard de Camera.UI mostró una imagen con 52 s de antigüedad; al pulsar una vez el botón de actualización del mosaico no se renovó la marca. Por respeto a esa falla, no se generó otro movimiento ni escaneo, no se abrió ninguna otra sesión RTSP manual y no se declaró la cámara recuperada. El proceso FFMPEG que sigue activo pertenece al prebuffer HDS del propio plugin, no a una prueba manual. El pairing y el identificador del accesorio se conservaron durante el reinicio. La nueva build queda instalada para no volver a la versión que solicitaba una pista sin audio. No tocar Mac mini M4 ni producción.

## Estado vigente 2026-10-18: live bloqueado

- Usuario confirma spinner permanente en Apple Home, incluso tras corrección PCM 8k/Opus 48k y SR SRTCP. NO declarar solucionado por contar paquetes.
- RESTRICCIONES: no editar CameraUiHdsRecordingDelegate.ts ni flujo de grabación/detección; el usuario confirma HEVC/AAC grabable funcional. No bajar HEVC nativo ni resolución; no resetear AccessoryInfo/pairing.
- Cambios autorizados exclusivamente transporte live LocalRtpDelegate/OpusRtpTranscoder.
- Log de sesiones 17:16–17:18 confirma SSRC de PREPARE distintos de START y medios salientes usando START. Se separa Multi-Tier para conservar PREPARE. Observador IDR debe reconocer FU tipo 49 antes de diagnosticar ausencia.
- Pendiente: reproducción y audio comprobados por Apple Home.

## Confirmación del usuario y conservación — 2026-10-18

- El usuario confirma: «Excelente todo solucionado» tras conservar los SSRC de PREPARE para Multi-Tier, PCM PCMA 8 kHz → Opus 48 kHz/20 ms, SR SRTCP cada segundo. Confirmación funcional del usuario para la cámara actual; no prueba universal de otras cámaras.
- Estos ajustes residen en las clases reutilizables del plugin y se aplican a cada nueva sesión/cámara HEVC exportada. No son configuración exclusiva de IPCAM IPC.
- Se elimina la restricción heredada de dimensiones exactamente 2560×1440; se conserva el video nativo y no se añade transcodificación.
- Mantener congelada grabación/detección y pairing. No publicar npm/release ni instalar otro bundle sobre el host funcional en esta tarea.
- Limitación pendiente para publicación: la tabla de tiers actual todavía contiene perfiles anunciados que pueden reutilizar una fuente; no equivale a evidencia de tres fuentes nativas simultáneas. La confirmación de hoy no certifica todas las cámaras/4K.
