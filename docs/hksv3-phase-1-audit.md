# Auditoría de Fase 1 — Base local HEVC HKSV3

Fecha: 2026-10-16 (America/Costa_Rica)  
Rama: `phase/hksv3-local`  
Alcance: revisar y validar la Fase 1 acordada contra el código presente. No se evaluó ni inició la Fase 2.

## Dictamen

**Fase 1: NO COMPLETA; no iniciar Fase 2.** La rama contiene un prototipo de servicio local Multi-Tier RTP/SRTP, un delegate Camera.UI HEVC/Opus y el resolver de tiers. Camera.UI registra ahora tres source IDs para la cámara sintética, y un loopback RTSP externo confirmó perfiles HEVC 4K/1080p/360p y coincidencia de unidades de acceso. Se implementó un guard que al habilitar el accesorio inicia tres sesiones SDK HEVC simultáneas, comprueba AUs RTP completos y limpia todas las sesiones; esta ruta acaba de pasar sus tests automatizados, pero aún no se ha ejecutado en la instalación Camera.UI real. Falta validar la salida del delegate/SRTP y la reproducción en Apple Home. El audio Opus real tampoco se ha medido de extremo a extremo. Apple exige al menos tres codificaciones concurrentes por sensor, HEVC y Opus, por lo que no se declara soporte sin esa evidencia.

**Requisito del usuario para HEVC y audio:** el video HEVC debe conservarse en passthrough; no se permite escalarlo ni recodificarlo para crear tiers. La única conversión permitida es tomar el audio real de la cámara y entregar Opus para live y grabación, según sus negociaciones independientes; si el audio de entrada ya es Opus compatible, puede preservarse en vez de volver a codificarse. No se agregará audio sintético a una cámara real ni se ofrecerá AAC como salida HKSV3. La guía de Apple exige soporte Opus, captura a 16 kHz como mínimo y transmisión Opus a 48 kHz. La política de laboratorio ahora solicita Opus para live y grabación, pero el pipeline de grabación HKSV aún no está implementado ni validado. La solicitud RTP de video omite codec de salida, dimensiones, fps, bitrate y opciones de encoder. Las comparaciones de bitstream abajo verifican fixtures sintéticos frente a loopback RTSP local; no verifican todavía el delegate HKSV3, SRTP ni Apple Home.

**Invariante de procesamiento:** la ruta HEVC aceptable no decodifica, escala ni vuelve a codificar video. Puede adaptar el empaquetado RTP y proteger los paquetes con SRTP, pero debe conservar las access units HEVC de la fuente. La única transcodificación permitida es del audio de la cámara a Opus para live o grabación cuando la fuente no entregue Opus compatible. Live y grabación se miden y validan de manera independiente; los parámetros exactos deben corresponder a cada negociación HomeKit. La política rechaza una fuente de video incompatible en vez de ofrecer transcodificación de video; `VIDEO_TRANSCODING` se conserva únicamente como clasificación diagnóstica cuando hay evidencia de encoder.

El resultado positivo del resolver solo significa que un conjunto de metadata y una envoltura de evidencia cumplen sus reglas locales. No demuestra por sí mismo interoperabilidad, reproducción ni concurrencia real.

## Matriz de auditoría

| Criterio de Fase 1 | Resultado | Evidencia / límite |
| --- | --- | --- |
| Resolver de perfiles HIGH/MEDIUM/LOW para sensor 4K, 2K y 1080p | IMPLEMENTADO; unit tests | `src/hksv3/VideoTierResolver.ts` codifica resoluciones/fps de Apple, distingue metadata medida de declaraciones y requiere evidencia de concurrencia. No comprueba bitrate ni salida real del encoder. |
| Entrada HEVC 4K desde Camera.UI real | COMPROBADO EN HOST, una captura | Una sesión anterior de `HOMEKIT 4K LAB CAMERA` reportó `Online`, `H.265 · Main` y 3840×2160 a 24 fps. `RtpSession.startStream({video:{codec:'hevc'}})` entregó 2,073 paquetes, 130 AUs, 0 incompletas y 0 pérdidas. Esa captura cubría solo una fuente y no demuestra la entrega concurrente actual, salida HomeKit, passthrough, SRTP ni reproducción. |
| Tres tiers HEVC nativos concurrentes desde Camera.UI SDK | GUARD IMPLEMENTADO; RUNTIME PENDIENTE | `ConcurrentTierProbe` inicia tres sesiones SDK simultáneas, requiere RTP HEVC completo y solapamiento temporal, registra `runId`/`attemptId`/`sessionId` por fuente y detiene todo. Tiene pruebas automatizadas con sesiones simuladas. No se ha ejecutado en la instalación real de Camera.UI ni es entrega concurrente del delegate HKSV3. |
| Passthrough HEVC fixture → loopback RTSP local | COMPROBADO SOLO EN LOOPBACK EXTERNO; no Camera.UI SDK | Cuatro consumidores se capturaron a la vez durante 15 s. El matcher cotejó cada AU VCL de salida contra la secuencia de su fixture y no encontró bytes VCL distintos ni desorden dentro de la ventana; todos los clips incluyen keyframe. No hay contadores RTP de pérdida/incompletas en este método, así que esos valores quedan `UNKNOWN`. Tampoco cubre sesiones SDK, delegate, SRTP ni Apple Home. |
| Passthrough HEVC del delegate HKSV3 → Apple Home | `UNKNOWN_NOT_VERIFIED` | No hubo negociación ni reproducción HKSV3 en Apple Home; falta capturar y cotejar las access units del delegate antes de SRTP contra la misma fuente y validar el resultado desde el receptor. |
| Bitrate máximo/medio informado y dentro de la guía | NO PROBADO | El resolver conserva objetivos/límites de referencia, pero no valida bitrate real. |
| Servicio HAP seguro y ruta H.264 clásica aislada | PROTOTIPO LOCAL; no probado con Apple Home | `src/hksv3/LocalRtpProtocol.ts` agrega servicios/características manualmente y `LocalRtpDelegate.ts` abre RTP Camera.UI, solicita HEVC/Opus y cifra salida SRTP. No usa una clase upstream `SecureVideoController`; la compatibilidad de wire format solo tiene pruebas internas, no hay HAP controller publicado probado ni verificación contra un decoder Apple. H.264 clásico pasa regresiones automatizadas, pero esta corrida no repitió live/pairing H.264 en Apple Home. |
| Opus HKSV3, live y grabación | LIVE: solicitado; RTP real no validado. GRABACIÓN: contrato Opus; pipeline no implementado | El delegate solicita Opus mono a 48 kHz/20 ms. La política de laboratorio para live y grabación ahora solicita Opus, no AAC. Falta medir el payload que emite el `RtpSession` real y escucharlo en Apple Home; aún no existe evidencia de audio Opus en una grabación HKSV. |
| Admin muestra tiers medidos y faltantes | PARCIAL | El Admin conserva captura/diagnósticos y tiene selección experimental `HKSV3_LOCAL_HEVC`, pero no muestra una medición de salida válida para tres tiers. |
| Prueba local real en Apple Home con iOS 27 | NO EJECUTADA | El accesorio HKSV3 no llegó a publicarse: falta evidencia concurrente de las tres rutas por el SDK. No hay QR HKSV3 listo para escanear ni resultado de negociación Apple. |
| Concurrencia/cierre/cleanup del RTP seguro | PRUEBAS UNITARIAS PARCIALES | Tests cubren la codificación TLV, START/END, protección SRTP, cierre e idempotencia en mocks. No se observó lifecycle de una sesión HKSV3 real desde Apple Home. |

## Hallazgos de código corregidos durante la auditoría

1. El resolver clasificaba una sonda `FAILED`, `TIMED_OUT` o `UNAVAILABLE` como `UNSUPPORTED`. Eso confundía ausencia de evidencia con incompatibilidad. Ahora esas condiciones quedan `UNKNOWN`.
2. La tolerancia anterior de ±1 fps podía aceptar 25 fps como 24 o 31 como 30. Se redujo a ±0.5 para admitir clocks fraccionales como 23.976/29.97 sin aceptar esos perfiles vecinos.
3. Una lista suelta de IDs no identificaba la prueba de concurrencia. El resolver ahora requiere un sobre con `runId`, `attemptId`, `observedAt` y tres IDs de fuente distintos. Ese sobre todavía debe producirse desde una captura real validada; el tipo por sí solo no autentica evidencia.
4. Se añadió el prototipo local HKSV3 en `src/hksv3/`. Su prueba de servicio/delegate usa mocks. Una prueba controlada adicional comprobó igualdad byte por byte de las VCL NALs en 120 cuadros consecutivos desde el fixture sintético a la salida RTSP de Camera.UI. La captura no pasa por el delegate HKSV3 ni SRTP y no se presenta como resultado Apple Home.
5. La política de audio de laboratorio y el Admin dejaron de proponer AAC-LC como salida HKSV3 de grabación: tanto live como grabación solicitan Opus. Es una corrección del contrato y de la selección del componente de audio; no implementa ni valida la ruta de grabación HKSV. AAC sigue siendo solo un códec posible de entrada y una herramienta histórica de inspección.
6. La publicación de tiers ahora ejecuta un guard de concurrencia Camera.UI SDK y puede usar una fuente de audio de la misma cámara aunque el tier HEVC ALTO no exponga pista de audio. La prueba automatizada confirma el ruteo; falta ejecutarlo con la cámara sintética real, comprobar el audio que emite el SDK y escuchar Opus en Apple Home.

## Capturas locales más recientes — 2026-10-16

Se generaron fixtures de 30 s con HEVC Main mediante VideoToolbox y se muxó una señal de prueba AAC-LC mono a 16 kHz como **audio de entrada sintético**. Los bytes del flujo HEVC elemental antes y después del mux coinciden para los cuatro perfiles. AAC aquí no es salida HomeKit: el target de audio HKSV3 es Opus.

| Fixture fuente | Perfil medido en captura RTSP simultánea | Bitrate video | AUs VCL coincidentes |
| --- | --- | ---: | ---: |
| 4K | HEVC Main, 3840×2160, 24 fps | 4499 kb/s | 335/335 |
| 2K | HEVC Main, 2560×1440, 29.97 fps | 2710 kb/s | 451/451 |
| 1080p | HEVC Main, 1920×1080, 30 fps | 1699 kb/s | 419/419 |
| 360p | HEVC Main, 640×360, 15 fps | 179 kb/s | 210/210 |

Los `sourceSequenceDigest` (4K, 2K, 1080p, 360p) fueron `ec78fb5101234df7107d20d334e95a47a48c83407334259dbd63093dc1779adf`, `ef12c0c8e8b4ef9b4a51ae8b68bfb5be7a5ef7e3d4593b24477deb8af87dd7b5`, `af274add5c963cc0e1bdd2c512979b952768abdaa1dbed76f402b6f6fd6bb3dd` y `2f1535e0fc9de0b8bee6474fa3310649e4624005fdd1bb2422ac42610862ab46`. Los tres perfiles por debajo de 4K comenzaron su video cerca de 1.06 s en la ventana; el inicio diferido corresponde al punto de unión/GOP de la captura y no demuestra por sí solo un desfase continuo A/V. Sin reloj de audio y timestamps correlacionados desde el mismo `RtpSession`, la sincronía permanece `UNKNOWN_NOT_VERIFIED`.

La primera captura anterior usó archivos de 10 s que ya agotaban su contenido en loopback. Las salidas de go2rtc de Camera.UI dieron clips de 0.35 s/69 fps y 0.42 s/71 fps, el stream 360p marcó 42 fps, y aparecieron `bad cseq`, `DTS discontinuity`, timestamps ausentes y DTS no monótonos. Se conserva como intento fallido y no se cuenta como evidencia positiva. Las capturas limpias posteriores de 30 s corresponden al loopback RTSP externo, no al SDK Camera.UI.

## Validación automatizada

- `pnpm check` (Node 24.19.0 del runtime local): build, typecheck, lint y 142/142 pruebas.
- Cobertura serial del mismo conjunto: 82.01% líneas / 76.11% ramas / 81.40% funciones. Una ejecución paralela tuvo un fallo transitorio `ENOTEMPTY` durante limpieza de un test MQTT; la repetición serial completó 142/142. La cobertura no representa aceptación de HKSV3.
- `pnpm bundle:camera-ui` y `pnpm smoke:bundle`: pasan; el bundle oficial mide 4.14 MB. El smoke usa el fixture de inyección SDK y no prueba medios ni host Camera.UI.
- Resolver: cubre los tres perfiles de sensor, codec H.264 frente a HEVC, metadata declarada, resolución/fps, evidencia concurrente correlacionada, IDs duplicados y estados de sonda fallida.
- La cobertura global no se presenta como cobertura de aceptación HKSV3; el servicio local solo se ha ejercitado con mocks y una captura independiente de video de entrada.
- La aplicación real del MacBook quedó ejecutándose con el plugin ya instalado. La prueba usó exclusivamente la cámara sintética adoptada. No se habilitó ningún accesorio, no se escaneó QR y no se interactuó con las cámaras que Camera.UI mostraba como descubiertas.

## Puerta de fase

**Fase 2 bloqueada por aceptación pendiente de Fase 1.** Para levantar la puerta faltan: capturar tres fuentes concurrentes con `CameraDeviceSource.createRtpSession()` real y medir dimensiones/fps/bitrate dentro de Camera.UI; medir la salida Opus real del SDK para live; cotejar las AUs emitidas por `LocalSecureVideoRtpDelegate` antes de SRTP con la fuente; revisar el TLV/HAP frente a una implementación compatible mantenible; reproducir HEVC y escuchar Opus en Apple Home; implementar/verificar audio Opus de grabación HKSV; regresión H.264 real; y observar lifecycle/cleanup. El loopback externo no habilita por sí solo un QR HKSV3.

No se instalaron dependencias ni se modificó la Mac mini M4. Camera.UI del MacBook permaneció abierta; se capturó solo la fuente sintética local. La fase siguiente de trabajo sigue dentro de Fase 1: medir tiers de salida reales desde el loopback sintético y corregir el gate del publicador antes de cualquier pairing HKSV3.

## Referencias

- Apple, [HomeKit Secure Video Open Source Compatibility Guide — Developer Preview / Final Draft](https://developer.apple.com/download/files/HomeKit-Secure-Video-Open-Source-Compatibility-Guide.pdf).
- HAP-NodeJS, [PR #1132 — HomeKit Secure Video 3 (iOS 27)](https://github.com/homebridge/HAP-NodeJS/pull/1132), todavía Draft; referencia técnica en desarrollo, no una dependencia estable.
- Continuidad del trabajo: [`docs/hksv3-ios27-checkpoint.md`](./hksv3-ios27-checkpoint.md).
