# Fase 4 — Native Audio Engine

Estado: EN DESARROLLO. Versión: 0.4.0. Rama: phase/4-audio-engine.

## Actualización de implementación — 2026-10-17

La ruta H.264 Live ahora ofrece negociación Opus o AAC-ELD/24 kHz mono y
transcodifica audio PCMA/PCMU de Camera.UI con FFmpeg del host; el proceso no
recibe video. AAC-ELD pasa prueba local de FMP4 y RTP con perfil objeto 39,
`frame_length=480`, reloj de 24 kHz y 20 ms por AU. HAP escoge el codec negociado;
el plugin no puede detectar automáticamente que el audio seleccionado quedó
silencioso. Las pruebas de SRTP/selección HAP usan transporte simulado y no
demuestran reproducción en Apple Home. La entrada G.711/8 kHz puede limitar la
fidelidad de la señal. No se agregó aún grabación H.264 HKSV ni HKSV3 por eventos
con audio, así que Fase 4 sigue EN DESARROLLO y no se declara lista para Fase 2.

## Cierre de Fase 3

PR #2: https://github.com/Chrisalvir1/homekit-4k/pull/2
Merge aprobado: 85406ee1e5f2bc594d9fdeee255a3cb28a0f3a29.
Tag anotado v0.3.0: HomeKit 4K — Phase 3 Native Video Engine.
Los tags v0.1.0 y v0.2.0 se conservaron intactos. Se repitieron check
(98/98), cobertura (90,63/77,99/92,31), test:media, verificador (14 intentos,
12 PASS, 1 FAIL, 1 UNKNOWN; 12/12 rutas), bundle, smoke y diff --check.
Una referencia local inválida con sufijo ` 2` impedía fetch; se conservó fuera
de refs en .git/hk4k-ref-backup antes de volver a sincronizar.

## Alcance de audio

Cuatro investigaciones independientes: H.264 live con pitido, H.264 recording
sin audio, HEVC live silencioso y HEVC recording como referencia conceptual.
Ninguna observación del plugin oficial demuestra una corrección en este plugin.

Se distinguen CLASSIC_CAMERA_AUDIO, MULTI_TIER_RTP_AUDIO, WEBRTC_AUDIO,
SECURE_VIDEO_AUDIO y HKSV_RECORDING_AUDIO. No se publican accesorios.
Video conserva la política de Fase 3; una conversión de audio nunca autoriza
un encoder de video ni una decisión de video diferente.

## Production Pilot futuro (no autorizado para ejecución en esta fase)

La restricción de tocar la Mac mini M4 se aplica durante el desarrollo y
validación de esta fase. Cuando los motores de video y audio estén aprobados
y exista un accesorio HomeKit funcional, el usuario autorizará un Production
Pilot separado. Comenzará con una sola cámara real. Antes de incorporarla se
retirará únicamente esa cámara de su exportación HomeKit actual para evitar
duplicados; las demás cámaras quedarán sin cambios.

Antes del cambio se conservarán configuración y procedimiento probado de
rollback para devolver inmediatamente esa cámara al plugin anterior. El piloto
registrará errores, reconexiones, codecs, audio/video, sesiones, recursos y
bundles de diagnóstico. La ampliación del despliegue requerirá evaluar esa
evidencia de hardware real. Esta nota no autoriza conectar producción ahora.

## Evidencia

REAL CAMERA.UI: además de los cuatro intentos históricos descritos abajo, la matriz actual registra seis intentos con fuente sintética y loopback; cuatro crearon archivos y dos fallaron en una etapa registrada.
REAL SYNTHETIC AUDIO: las cuatro salidas de la matriz actual fallaron la comparación independiente de señal/pitch. Las dos AAC/FMP4 pasaron la inspección estructural; los intentos Opus-input y AAC-input no produjeron un archivo decodificable.
HARNESS: cinco conversiones sintéticas pasaron; eso no sustituye ni invalida los fallos observados en el runtime Electron real de Camera.UI.
INFERRED: las causas de los problemas originales siguen siendo hipótesis.
NOT VERIFIED: Apple Home, HKSV/iCloud, SRTP, WebRTC, SFrame, Multi-Tier RTP,
PTZ, talkback y producción.

## Auditoría del SDK y HAP

COMPROBADO CON CÓDIGO REAL INSTALADO: Camera.UI 2.3.0 expone RtpSession con
códec, sampleRate, canales, frameDuration y payloadType de audio separados de
video. Fmp4Session solo expone encoderOptions para audio; node-av FMP4Stream
fija 44100 Hz y stereo al convertir audio no compatible. No se modifica el host.
El componente AAC mono usa el RTP del SDK más un muxer de audio independiente.

HAP clásico 2.2.3-homekit4k.1 enumera PCMU/PCMA/AAC-eld/OPUS/mSBC/AMR/AMR-WB
y 8/16/24 kHz para streaming; esto no define por sí solo el reloj RTP de Opus.
Recording enumera AAC-LC/AAC-ELD y 8/16/24/32/44,1/48 kHz. No se encontraron
contratos Multi-Tier RTP/WebRTC/SFrame en sus declaraciones auditadas. HDSFrame
(Data Stream) no es evidencia de soporte SFrame. Se documenta UNKNOWN y no se
anuncian capacidades inventadas. Referencia de reloj Opus: RFC 7587 §4.1
https://www.rfc-editor.org/rfc/rfc7587#section-4.1

## Primer harness

REAL SYNTHETIC AUDIO / HARNESS: cinco conversiones pasaron con FFmpeg de Camera.UI,
decodificación real, comparación de señal y control CLOCK_RATE_MISMATCH. Esto
no sustituye Camera.UI real. Los nuevos intentos se agregan al historial
docs/phase-4-harness.json, incluidas fallas.

## Capturas reales de Camera.UI — 2026-10-16

El host de desarrollo real es Camera.UI 2.3.0 / SDK 1.4.0 / Electron 44.4.5 / Node 24.21.0, con `node-av` 6.2.0-beta.24. Solo se asignó la cámara sintética `HOMEKIT 4K LAB CAMERA` y la fuente loopback del laboratorio. El fixture PCMA de entrada tiene SHA-256 `e33a3578c4fe83fafcdf63806cf788963e4d1aa60f020b86d4be1ac912a72e01`; el manifiesto tiene SHA-256 `e54c97cb892cb8c119fdc9e2948ae6b854cb2b4cd9a6db7fa812d1b0f15a1419`; su secuencia de fuente es `a1c92432b23d34206e502348a72437c73092b01ab565cfc2ee8e1c5b79824504`. El inventario íntegro y las limitaciones de cada intento están en [phase-4-runtime-evidence.json](phase-4-runtime-evidence.json); los Ogg/MP4 generados permanecen en `.lab-artifacts/` ignorado y no se publican.

Dos capturas `PCMA/8 kHz mono → Opus/48 kHz mono`, por la ruta de live RTP, produjeron `UNKNOWN` en el plugin. Los paquetes RTP tuvieron continuidad (276 paquetes, cero saltos, reordenamientos o errores de timestamp), pero el decode externo falló la señal: correlaciones 0,0222 y 0,0288; las comprobaciones esperadas de 440/880 Hz aparecieron cerca de 1110/1110 Hz y 2337,5/2337,5 Hz. La secuencia RTP continua solo prueba continuidad de paquetes/timestamps, no calidad audible ni tiempo real. La diferencia entre duración de payload y ventana de callbacks se conserva como medición informativa.

Una tercera captura recorrió `PCMA/8 kHz mono → AAC-LC/48 kHz mono → fMP4 de audio`. El contenedor fue parseable: sample entry `mp4a`, AudioSpecificConfig `1188`, 258 muestras y 5504 ms, sin discontinuidades. La captura del plugin sigue clasificada `UNKNOWN`; el decode externo falló la señal con correlación 0,04024 y medidas de 2512,5/2530 Hz para tonos de referencia de 440/880 Hz. La traza H.264 acompañante verificó 120 access units durante 4000 ms, cero pérdida RTP y 44 access units adicionales/no coincidentes; eso solo acredita el video sintético de esa ventana.

Un control separado ejecutó `RTPStream` con el mismo fixture y paquete `node-av` directo desde Node 24.19.0: la señal se preservó (correlación 0,99993; medidas 437,5/877,5 Hz). Al ejecutar el mismo control con Electron Node 24.21.0, falló (correlación 0,02774; aproximadamente 1935/1932,5 Hz); también falló la variante que pidió al encoder Opus 8 kHz. Esto localiza la asociación del fallo en la ruta nativa `node-av`/runtime de Camera.UI, pero no demuestra si la causa interna es ABI, configuración, muestras, filtro u otro detalle. No se modifica Camera.UI ni se afirma que el runtime sea la causa raíz.

**Estado en ese corte:** el fallo estaba reproducido en live Opus y recording AAC/FMP4 con entrada PCMA. Después se probó PCMU y AAC input en la matriz de la adenda. Audio sigue bloqueado; `VERIFIED` en reloj significa exclusivamente `RTP_TIMESTAMP_CONTINUITY_ONLY`, y los FAIL de señal no deben confundirse con el estado `UNKNOWN` del plugin. No se ha probado WebRTC, Multi-Tier RTP, SFrame, HomeKit real ni HKSV/iCloud.

El cuarto intento usó la fixture AAC sintética de 48 kHz mono tanto como entrada como destino AAC/FMP4. Camera.UI reportó `CLOCK_RATE_MISMATCH` después de 255 paquetes: cero saltos de secuencia y tres errores de timestamp (delta esperado agregado 260096 frente a 260576 observado). La fixture y el preflight quedaron `VERIFIED`; no se escribió MP4, por lo que señal, pitch y muestras de salida son `PENDIENTE DE PRUEBA`. El verificador usa el número de AU AAC por paquete × 1024 muestras para predecir deltas; faltan las tres diferencias individuales para saber si el problema está en el flujo recibido o en esa suposición/verificador. El intento está preservado con `runId`, `attemptId`, `sessionId`, hashes y error en el inventario. No se debe reclasificar como distorsión ni como fallo confirmado del archivo AAC sin esa inspección.

## Adenda — fuente RTSP local y matriz de audio autorizada

### Por qué aparecía `#backchannel=1`

La inspección del código instalado de Camera.UI 2.3.0 confirma que
`utils/camera.js::applySourceUrlFlags()` agrega `#backchannel=1` a fuentes
RTSP cuando `source.backchannelDisabled` es `false`; el esquema instala ese
valor por defecto. La opción oficial de la fuente **Disable two-way audio**
establece `backchannelDisabled=true` y Camera.UI construye la URL con
`#backchannel=0`. La opción `backchannel:false` de
`CameraUiAudioAdapter.generateRTSPUrl()` es una opción de la URL que el plugin
genera para su consumo; por sí sola no cambia esta propiedad de origen de
Camera.UI. La fuente de prueba `HOMEKIT 4K LAB CAMERA` se ejecutó temporalmente
con la opción oficial desactivada y el log de go2rtc mostró el productor
`rtsp://127.0.0.1:18555/hk4k-lab#backchannel=0` en todas las capturas.
No se editó permanentemente código, configuración de go2rtc ni otra cámara.

El `exit status 183` pertenece al error de captura de **snapshot**:
Camera.UI llama `go2rtcApi.snapshotRoute.jpeg()` y registra el mensaje de la
excepción. El log contiene 75 ocurrencias entre 00:13:22 y 13:07:29 del
16-oct-2026. Después de la última, todavía hubo solicitudes de productor con
`#backchannel=1` hasta las 15:38; por eso la evidencia temporal no permite
atribuir aquel error a backchannel. Tampoco reapareció `exit status 183` en
los seis intentos de esta matriz ejecutados con `#backchannel=0`. Su causa
exacta sigue **UNKNOWN_NOT_VERIFIED**. El único `retry=183` en el log de
go2rtc es un contador de reintentos y no el mismo texto que el error de
snapshot.

### Matriz de Camera.UI real

Las seis filas pertenecen al run
`HK4K-PHASE4-b6e3b252-091a-4499-9963-c9919e99acb1`, Camera.UI 2.3.0 del
MacBook y una cámara sintética en loopback. El manifiesto común tiene SHA-256
`e54c97cb892cb8c119fdc9e2948ae6b854cb2b4cd9a6db7fa812d1b0f15a1419`. Los
identificadores completos, hashes de fuente/salida, secuencias, etapas y
resultados están en [phase-4-runtime-evidence.json](phase-4-runtime-evidence.json).

| Ruta probada | Intento / sesión | Resultado de Camera.UI | Resultado de audio independiente |
| --- | --- | --- | --- |
| PCMA 8 kHz → Opus live | `3d6d0af0-4993-424e-b0a6-d53b5a872b53` / `HK4K-AUDIO-9f83ecb4-338f-4cb6-9a82-d1090cb54034` | UNKNOWN; RTP clock continuo | FAIL; 5,52 s decodificados fueron silencio digital (RMS 0, correlación 0) |
| PCMU 8 kHz → Opus live | `098ecee1-96a6-4421-8172-35c928a84a24` / `HK4K-AUDIO-868a2f3b-66ba-42d7-9000-8ba4f075b113` | UNKNOWN; RTP clock continuo | FAIL; correlación 0,03046; mediciones 215/172,5 Hz frente a 440/880 Hz |
| PCMA 8 kHz → AAC FMP4 | `ab2a7ecb-edda-40d2-9a38-a1f5b26d2a62` / `HK4K-AUDIO-758734ec-a435-4291-bc02-1d13cac559ab` | UNKNOWN; track y continuidad FMP4 válidos | FAIL; correlación 0,04112; mediciones 1622,5/1385 Hz |
| PCMU 8 kHz → AAC FMP4 | `7a6ef92e-e516-47e3-8e23-b02d103847ee` / `HK4K-AUDIO-dd76a49c-dc92-41c3-9b76-0cf784e783f5` | UNKNOWN; track y continuidad FMP4 válidos | FAIL; correlación 0,03279; mediciones 1930/1927,5 Hz |
| Opus input → live | `91fd1652-dfa5-47cb-bbe9-88007ac0dd8c` / `HK4K-AUDIO-d6df57b8-85bc-4a32-b4f6-b89c00d083e9` | FAIL antes de RTP: la metadata observada no coincide con la fixture Opus declarada | Sin salida que decodificar |
| AAC input → recording | `ca117e56-6884-46ad-b42f-12b7f1d8ad15` / `HK4K-AUDIO-d3664780-882b-41f9-98ac-acdd849b9f22` | FAIL `CLOCK_RATE_MISMATCH`; 255 paquetes, 3 errores de timestamp y 0 saltos de secuencia | Sin MP4 escrito |

Los cuatro intentos que produjeron medios tuvieron reloj Opus/AAC de 48 kHz,
sin saltos de secuencia ni errores de timestamp. Las capturas Opus tuvieron
276 paquetes y 20 ms configurados por paquete. En las dos salidas AAC se
observó de forma real `mp4a`, AAC-LC, AudioSpecificConfig `1188`, 48 kHz,
mono, 255 muestras/5440 ms y cero discontinuidades de muestras. Esto es
**AAC-LC**, no AAC-ELD. No se configuró ni midió PCM de 24 bits.

La comparación independiente verificó 120 access units H.264 consecutivas
durante 4000 ms en cada una de las cuatro capturas con salida; no encontró
unidades no coincidentes, incompletas ni paquetes perdidos. La clasificación
es `REMUX_REPACKETIZATION`; `VERIFIED_PASSTHROUGH` sigue sin demostrarse. Esos
resultados muestran que el video sintético continuó sin evidencia de reencode
en las ventanas comparadas. La sincronía A/V permanece
`UNKNOWN_NOT_VERIFIED`: el adaptador no correlaciona PTS de audio y video en
un mismo reloj.

**Conclusión de esta ejecución:** el ajuste oficial resuelve la solicitud de
backchannel para esta fuente sintética y permite ejecutar el RTSP local con
`#backchannel=0`; no demuestra que haya causado o reparado el antiguo error
de snapshot 183. Las seis rutas autorizadas se intentaron y quedaron
registradas, incluidos los dos FAIL. La fidelidad de audio falló en los
cuatro artefactos decodificables, aunque el reloj RTP y las estructuras AAC
pasaron. Fase 4 sigue EN DESARROLLO y no se acepta como completada.

## Verificación final y limpieza — 2026-10-16

- `pnpm check`: PASS; build, typecheck, lint y 114/114 pruebas.
- `pnpm test:coverage`: PASS; 85,47 % líneas, 77,42 % ramas y 90,89 % funciones.
- `pnpm test:media`: PASS usando el FFmpeg incluido con Camera.UI; el control
  sintético demuestra clasificación `VIDEO_TRANSCODING` cuando se invoca un
  encoder de salida.
- `pnpm verify:phase3-evidence`: PASS; 14 intentos inventariados, 12 PASS y
  12/12 rutas de Fase 3 seleccionadas.
- `pnpm test:audio`: PASS; 5/5 intentos del harness standalone y detección
  del control de reloj inválido. No cambia los FAIL reales de Camera.UI.
- `pnpm bundle:camera-ui` y `pnpm smoke:bundle`: PASS; protocolo 2, bundle de
  0,65 MB. El CLI avisó que falta el logo opcional `logo.png`.

Después de guardar los hashes y resultados, `Disable two-way audio` se
restauró a su valor anterior (apagado) en la cámara sintética y
`HOMEKIT 4K LAB CAMERA` se retiró de Camera.UI. Se detuvo únicamente el
proceso go2rtc del laboratorio (PID 64487); el proceso propio de Camera.UI
(PID 71238) permaneció activo y el puerto RTSP 18555 quedó cerrado. Los
43 MB de `.lab-artifacts/` se movieron a la Papelera del usuario para que la
limpieza sea recuperable. Camera.UI del MacBook siguió ejecutándose. La Mac
mini M4, cámaras físicas, producción y accesorios HomeKit no se tocaron.

**Resultado final:** validación automatizada y limpieza completadas; la
aceptación funcional de Fase 4 queda **PENDIENTE** porque las cuatro rutas con
archivo decodificable fallaron la señal sintética y las rutas Opus-input y
AAC-input terminaron en validaciones fallidas. El video comparado conservó
sus access units comprimidas, pero no se midió sincronía A/V en una línea de
tiempo común. No se inicia Fase 5.

## Requisito posterior: MQTT y patrullaje PTZ

Después de esa matriz, el usuario precisó que Home Assistant debe recibir las
entidades Camera.UI que el SDK exponga y tener un solo switch PTZ por cámara.
El switch `patrolEnabled` recorre hasta cinco posiciones guardadas por HomeKit
4K e incluidas en el recorrido. Al apagarlo, envía STOP y vuelve a la posición
predeterminada guardada. Este comportamiento queda implementado en el árbol de
trabajo actual con tests y broker simulado, pero no se incluyó en la matriz de
audio descrita arriba ni se ha validado contra un broker/Home Assistant real o
una cámara PTZ física. No cambia los resultados de audio ni convierte Fase 4
en completada.

El usuario añadió después una condición de usabilidad para PTZ: video en vivo
junto al joystick para orientar la cámara, guardar hasta cinco posiciones y
definir el retorno predeterminado. El formulario SDK actual no tiene un
componente de video en vivo; el preview queda
**BLOCKED_BY_CAMERA_UI_ADMIN_SDK** y los controles PTZ de este árbol no deben
presentarse como una experiencia completa.
