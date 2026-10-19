# Auditoría de integración Camera.UI y audio HomeKit

Fecha: 2026-10-16 (America/Costa_Rica)  
Rama observada: `phase/hksv3-local`  
Resultado: **NO LISTO PARA FASE 2 / PRUEBAS REALES**

## Estado vigente — 2026-10-17

La auditoría original más abajo conserva evidencia e hipótesis del 16-oct; estos
puntos reemplazan específicamente su evaluación previa de AAC-ELD:

- **IMPLEMENTADO EN CÓDIGO:** H.264 Live negocia Opus o AAC-ELD mono/24 kHz. Si HomeKit selecciona AAC-ELD, `AacEldRtpTranscoder` convierte únicamente PCMA/PCMU de Camera.UI a RTP AAC-ELD, frame de 480 muestras, PT dinámico y SRTP. No existe fallback automático después de una negociación silenciosa; la selección depende del codec que solicite HomeKit.
- **PROBADO CON FFmpeg INCLUIDO EN CAMERA.UI:** AAC-ELD objeto 39 y ASC `F8EC2000` en salida FMP4; señal sintética 440 Hz decodificada, duración/timestamps verificados; en RTP, un AU por paquete, secuencia continua y delta 480 a reloj de 24 kHz. Pruebas HAP separadas verifican selección de codec y envío SRTP con una fábrica simulada.
- **NO PROBADO:** salida PCMA del SDK real en esta ruta nueva, señal del micrófono, recepción/decodificación SRTP por Apple Home, audio perceptible en iPhone, ni continuidad/sincronía A/V en un stream real.
- **NO IMPLEMENTADO:** H.264 HKSV event recording con audio AAC-ELD/Opus y HKSV3 HEVC event recording con Opus. El adapter H.264 recording permanece deshabilitado.
- **PUERTA:** H.264 Live ya tiene las dos rutas de salida en el código, pero Fase 1 no queda cerrada ni se declara Fase 2 lista hasta completar grabación conforme al alcance acordado y probar Live en Camera.UI/Apple Home. La ruta de audio de origen PCMA/8 kHz también limita la fidelidad.
- Verificación: 2026-10-17 `pnpm check` pasó (build, typecheck, lint, 155/155 tests); cobertura 82.55% líneas, 76.22% ramas, 80.62% funciones; `test:media`, bundle 4.16 MB y smoke protocol 2 pasaron. El smoke usa SDK fixture y no es prueba de host/Apple Home.

## Hub de Camera.UI

**COMPROBADO EN CÓDIGO Y CONTRATO SDK:** `contract.ts` registra HOMEKIT 4K con `PluginRole.Hub`, no como `CameraController`. El Hub declara que consume sensores Motion, Doorbell, Battery, Light y Siren. El SDK 1.4.1 define Hub como agregador entre cámaras y plugins, mantiene asignaciones de Hub por cámara (`assignments.hub`) y expone `deviceManager.getCamera`. Camera.UI añade el plugin Hub a las asignaciones de una cámara.

`HomeKit4K` recibe las cámaras y sensores asignados mediante el ciclo de vida del SDK; `CameraUiAdapter` conserva el `pluginId` del sensor que lo produjo y `CameraAccessoryManager` traduce sensores compatibles a servicios HomeKit. Por eso el Hub sí integra datos ofrecidos a Camera.UI por otros plugins, pero no abre conexiones privadas a cada plugin ni integra automáticamente cualquier tipo. OpenCV/CoreML aportan datos solo si Camera.UI los presenta como sensores/eventos compatibles. MQTT tiene una integración propia del plugin; no es una conexión general al plugin MQTT de Camera.UI.

**PENDIENTE DE HOST REAL:** confirmar en el Hub/Admin de una instalación Camera.UI que HOMEKIT 4K aparece asignable, recibir cámaras y sensores de plugins instalados concretos y observar sus cambios en vivo. Los tests SDK/mocks no prueban ese flujo en el host.

## Perfiles de audio solicitados

### H.264 clásico / streaming y grabación

- **ESTADO ACTUALIZADO:** `HapCameraStreamDelegate` ahora anuncia Opus mono con rates HomeKit 16/24 kHz y convierte PCMA mono/8 kHz del SDK a RTP Opus usando FFmpeg de Camera.UI, antes de SRTP. Un test usa el FFmpeg host real y verifica PT/SSRC, paquetes 20 ms, clock/timestamps 48 kHz, señal sintética al decodificar y cleanup; otro test verifica negociación HAP/forward SRTP con transcoder simulado. Ninguno valida la salida del SDK real, el accesorio en Camera.UI ni Apple Home.
- **HISTÓRICO, SUPERADO:** el primer intento sin `+global_header` falló con `Transport library initialization error`. La prueba nueva con opciones RTP/FMP4 adecuadas codifica AAC-ELD; ver “Estado vigente” arriba.
- **HECHO DE CÓDIGO:** `UnavailableRecordingAdapter.available` es `false`; no hay una ruta de grabación HKSV clásica funcional que pueda entregar audio.
- El HAP-NodeJS vendorizado contiene soporte de codec AAC-ELD y Opus para audio live, y AAC-ELD en el modelo de grabación. Eso demuestra capacidad de la dependencia, no aceptación por Apple Home ni funcionamiento de la ruta HomeKit 4K.
- **REQUISITO DEL USUARIO PARA LA IMPLEMENTACIÓN:** negociar/probar Opus primero para H.264 clásico; si el controlador Apple no lo acepta o no se reproduce correctamente, ofrecer AAC-ELD a 24 kHz. Mantener live y recording como negociaciones distintas y convertir únicamente el audio.
- **ESTADO HISTÓRICO:** Opus Live implementado; fallback AAC-ELD y su estado actual están actualizados arriba. Ruta Camera.UI SDK→HAP y aceptación Apple pendientes. Grabación HKSV clásica no implementada.

### HEVC / HKSV3

- **HECHO DE GUÍA APPLE:** el documento Apple HKSV Open Source Compatibility Guide (Developer Preview) exige HEVC y Opus; fija transmisión Opus a 48 kHz, paquete de 20 ms y mono; indica captura a 16 kHz obligatoria y 24 kHz recomendada.
- **HECHO DE CÓDIGO:** el delegate local conserva HEVC en su ruta RTP y convierte la entrada PCMA a Opus con el FFmpeg incluido en Camera.UI. No pasa video al proceso de audio.
- **EVIDENCIA LIMITADA:** una señal sintética de loopback PCMA→Opus tuvo fidelidad y continuidad RTP correctas. La salida no se ha validado desde el accesorio actualizado hasta Apple Home. La fuente PCMA/8 kHz es el único formato de entrada implementado por este transcoder; si Camera.UI no puede producir PCMA para una cámara, no existe todavía un decoder fallback para sus códecs nativos arbitrarios.
- **HECHO DE CÓDIGO:** la grabación HKSV3 por eventos con audio Opus no está implementada.
- **ESTADO:** LIVE ES PROTOTIPO LOCAL; END-TO-END PENDIENTE. RECORDING NO IMPLEMENTADO.

## Verificación automatizada

El 2026-10-17 se ejecutó `pnpm check` con Node 24.19.0 usando el runtime local de Codex y `HK4K_FFMPEG` apuntado al binario incluido en Camera.UI: build, typecheck, lint y 152/152 tests pasaron, incluido el test real del encoder Opus. `pnpm bundle:camera-ui` y `pnpm smoke:bundle` pasaron (bundle 4.15 MB; smoke con SDK fixture). Esto no equivale a prueba de Camera.UI con la fuente de cámara ni de Apple Home.

## Puerta de fase

**Fase 2 no iniciada.** Antes de abrir la etapa de pruebas reales deben existir ambas rutas de audio solicitadas en el código y en las pruebas automatizadas: H.264 con negociación Opus y fallback AAC-ELD/24 kHz (incluyendo ruta de grabación acordada), y HEVC/HKSV3 con transcodificación de solo audio a Opus. Después, la etapa real deberá probar ambas rutas de manera separada en el MacBook y Apple Home, con accesorios sintéticos/locales, conservando evidencia de codec, tasa, clock RTP/timestamps, señal audible, sincronía A/V y cleanup.

Se modificó código local de la ruta H.264 live, se actualizó el estado mostrado en Admin y se actualizaron este informe, la arquitectura y el checkpoint. No se modificó ni reinició Camera.UI, no se instalaron dependencias, no se hizo pairing nuevo y no se usaron la Mac mini M4 ni cámaras reales. Los cambios preexistentes de la rama se conservaron sin commit ni push.
