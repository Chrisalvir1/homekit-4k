# Auditoría y plan HKSV3 para iOS 27 / tvOS 27

Fecha de auditoría: 2026-10-16  
Rama inspeccionada: `phase/4-audio-engine`  
Alcance: contrastar el objetivo original de HomeKit 4K (H.264 clásico y HEVC HKSV3) con la guía de compatibilidad de Apple y con el código/evidencia actual. Este documento es auditoría y plan; no implementa HKSV3 ni cambia la fase activa.

## Resultado ejecutivo

La capacidad HEVC HKSV3 **no está implementada en el publicador del producto**. El código acepta hoy solo una fuente sondeada H.264 y construye el controlador clásico `CameraController`. La evidencia de Fase 3 sí demuestra transporte RTP de laboratorio para HEVC 1080p, 2K y 4K a través del SDK real de Camera.UI; no demuestra un accesorio HomeKit HEVC, HKSV3, reproducción Apple Home ni grabación HKSV.

Esto es una brecha entre el objetivo del producto y la implementación actual, no una limitación de resolución inherente a HKSV3. El objetivo correcto es conservar una ruta clásica para cámaras H.264 y agregar una ruta separada HKSV3 para cámaras HEVC, seleccionadas a partir de datos observados en Camera.UI. No se debe mezclar el controlador clásico con los servicios HKSV3 en un mismo accesorio: la implementación de referencia de HAP reporta que esa combinación produce “No Response”.

## División acordada en dos fases

**Fase 1 — Base local HEVC HKSV3.** Resolver la base HAP/controlador seguro, crear el inventario medido de fuentes y tiers de Camera.UI, y habilitar primero la visualización local HEVC mediante Multi-Tier RTP con el audio convertido por separado a Opus según la negociación live de HomeKit. El video HEVC debe conservarse en passthrough; no se transcodifica ni se reescala. Conservar H.264 en el controlador clásico. Fase 1 no se anunciará como HKSV3 completo: no incluye WebRTC/SFrame remoto ni grabación HKSV por eventos. Se prueba con Camera.UI del MacBook, fixtures locales y Apple Home; no se usa la Mac mini M4.

**Fase 2 — HKSV3 remoto y grabación.** Añadir WebRTC remoto con SFrame cuando se negocie, grabación HKSV impulsada por eventos/motion y sus buffers, y convertir el audio por separado al formato que negocie HomeKit para los clips. El audio de grabación no debe asumir el perfil live ni uno fijado de antemano. Añadir motion zones, tolerancia a fallos y validación completa con iOS 27/tvOS 27. CMAF direct ingest se evalúa como capacidad opcional independiente, después del flujo estándar de grabación.

La Fase 1 comenzó con `src/hksv3/VideoTierResolver.ts`: la compuerta solo reconoce metadata medida y exige evidencia explícita de disponibilidad concurrente. Su resultado describe cobertura de entradas de video, no conformidad HKSV3 ni reproducción. El registro de continuidad está en [`hksv3-ios27-checkpoint.md`](./hksv3-ios27-checkpoint.md).

## Requisitos contrastados con Apple

La fuente normativa pública localizada es la **HomeKit Secure Video Open Source Compatibility Guide — Developer Preview, Final Draft**, fechada el 2026-06-03. Apple puede cambiarla antes de su publicación final.

| Área | Requisito de la guía | Consecuencia para HomeKit 4K |
| --- | --- | --- |
| Códec de video | El accesorio HKSV3 debe soportar HEVC. | La ruta actual H.264 no puede anunciarse como HKSV3. Mantener H.264 en el camino clásico. |
| Niveles por sensor | Al menos tres codificaciones concurrentes por sensor. Para cámara 4K: 4K 24/30 fps, 1080p30 y 360p15 o 240p30. Para 2K: 2K 24/30, 1080p30 y 360p15 o 240p30. Para 1080p: 1080p30, 720p30 y 360p15 o 240p30. |
| Nivel 4K adicional | El nivel `Highest` es opcional y aplica cuando el sensor puede entregar 4K y 2K simultáneamente; `High` puede entonces ser 2K. | 4K no es un único stream de entrada si se busca exponer el perfil completo. Hay que comprobar cuántas fuentes simultáneas ofrece Camera.UI. |
| Bitrate objetivo | La tabla indica máximos de 5000 kbps para 4K, 3000 para 2K, 1800 para 1080p, 800 para 720p y 190 para 360p/240p; también da objetivos promedio. | Anunciar solo medidas verificadas por fuente/encoder; validar cada tier dentro de límites. |
| Video local | Servicio Camera Multi-Tier RTP, configuración SRTP AES_CM_128_HMAC_SHA1_80 y mínimo de cinco sesiones RTP simultáneas. | Crear controller HKSV3 independiente del `CameraController` clásico; admitir negociación por tier y concurrencia. |
| Video remoto | Servicio Camera WebRTC Stream Management y mínimo de seis sesiones simultáneas. | Implementar negociación WebRTC, ICE, DTLS-SRTP, reoferta/actualización y cierre. No equivale al RTP local ni al WebRTC genérico del plugin. |
| Cifrado remoto | La especificación incluye negociación SFrame opcional por sesión y operaciones para alta/baja de claves. | Implementar y probar SFrame según la negociación HAP; no reutilizar SRTP clásico como si fuera SFrame. |
| Audio | Opus obligatorio. Captura a 16 kHz obligatoria y 24 kHz recomendada; transmisión Opus se anuncia a 48 kHz. El tier documenta 20 ms y mono. El campo de profundidad enumera 8/16/24 bits. | La prueba PCMA/PCMU→Opus de Fase 4 no valida esta ruta. “24 bits” aparece como valor de profundidad disponible, pero la guía no lo declara requisito mínimo; no es AAC-ELD ni AAC-LC. |
| Grabación | Servicios de Camera Recording Management y el flujo de grabación/evento HAP correspondiente. Motion y buffer/eventos forman parte de la coordinación de clips. | Hace falta conectar eventos de Camera.UI, prebuffer, fragmentos HEVC temporizados, audio y la gestión de recording. No hay HKSV real hoy. |
| CMAF directo | La guía define servicios opcionales de buffer, publicación, claves y certificados para CMAF ingest. | Es una ruta aparte de subida directa de clips; mantenerla fuera del primer criterio hasta validar la grabación por el flujo de evento normal. |
| Compatibilidad | La nueva guía corresponde a la generación iOS 27 / tvOS 27. | El laboratorio debe tener iPhone/iOS 27 y Home Hub actualizado a tvOS 27 para probar las rutas nuevas. Registrar versiones exactas. |

Para cámaras 720p aisladas, la tabla de mínimos de Apple no define un perfil base independiente equivalente al de una cámara 1080p. No se debe prometer conformidad HKSV3 a una cámara que solo entregue 720p sin confirmar cómo satisface los niveles mínimos y concurrentes. Puede conservarse la ruta clásica H.264 cuando sea compatible.

## Auditoría del código y la evidencia actuales

| Requisito | Estado | Evidencia en este checkout |
| --- | --- | --- |
| Inspección de codec/resolución de Camera.UI | PARCIAL | `SourceInspector` registra codec, dimensiones, fps y bitrate de sonda; la extracción detallada de dimensiones SPS implementada es H.264. No hay modelo validado de tiers concurrentes HKSV3. |
| Fuentes con roles DEFAULT/HIGH/MEDIUM/LOW | PARCIAL | Hay inspección/selector de fuentes y roles, pero el accesorio guardado utiliza un único `sourceId`; no crea o negocia tiers HKSV3. |
| Publicación H.264 clásica | IMPLEMENTADA, validación audiovisual incompleta | `CameraAccessoryManager.publish` rechaza cualquier codec salvo H.264 probada. `HapCameraStreamDelegate` configura un solo formato/resolución del stream seleccionado. |
| Publicación HEVC HKSV3 | NO IMPLEMENTADA | No existe `SecureVideoController`, servicio/capability HKSV3 ni selección por codec al publicar. `HapAdapter` detecta solo `CameraController`. |
| RTP local Multi-Tier HKSV3 | NO IMPLEMENTADO en accesorio | El laboratorio Fase 3 reconstruyó y comparó paquetes RTP HEVC; es evidencia de transporte del fixture, no de negociación multi-tier desde Apple Home. |
| WebRTC remoto + SFrame | NO IMPLEMENTADO / NO PROBADO | No hay servicio/controlador WebRTC HKSV3 en `src/`, implementación SFrame, ni dependencias de WebRTC. La inspección Fase 4 declara estas rutas no probadas. |
| Opus conforme a HKSV3 | NO VALIDADO | Se hicieron pruebas de componentes PCMA/PCMU→Opus; los cuatro intentos que produjeron medios fallaron la comprobación externa de señal. No es una ruta HKSV3 ni una prueba de Opus desde Camera.UI hasta Apple Home. |
| HKSV event recording | NO IMPLEMENTADO | `UnavailableRecordingAdapter.available` es `false`; `CameraAccessoryManager` no configura `recording` en `CameraController`. El experimento AAC-LC/FMP4 de Fase 4 no es HKSV ni valida HEVC recording. |
| CMAF direct ingest | NO IMPLEMENTADO | No hay servicio de publishing point, gestión de claves/certificados o buffer de subida. Es opcional y no bloquea el primer camino HKSV3 si se completa el flujo de eventos estándar. |
| Motion / eventos Camera.UI | PARCIAL para HAP clásico | Se conectan sensores/eventos disponibles a servicios clásicos; falta integrarlos con estados, colas, buffers y eventos de la grabación HKSV3. |
| HAP library | INSUFICIENTE para esta función | El vendored `CameraController` es el controlador clásico. El upstream HAP-NodeJS consultado mantiene una PR HKSV3 en borrador; esa PR es referencia técnica en evolución, no garantía de dependencia publicada/estable. |
| Pairing / QR por accesorio | IMPLEMENTADO en ruta clásica | No demuestra que el accesorio anuncie los servicios HKSV3. El flujo de pairing se debe conservar y volver a validar para el nuevo controller. |
| Fase 3 HEVC 1080p/2K/4K | COMPROBADO SOLO EN LABORATORIO | `docs/phase-3-validation.md` registra muestras HEVC `hvc1`, transporte RTP Camera.UI y comparación de access units. No se probó Apple Home, cámara física, controller HKSV3 ni grabación. |
| Estado de audio Fase 4 | BLOQUEADO / NO FUNCIONAL | `docs/phase-4-validation.md` conserva fallos de fidelidad de señal, fallos de clock/probe y ausencia de A/V sync verificada. No usarla como base para declarar HKSV3 listo. |

## Plan de implementación

### 0. Preservar el corte y corregir el inventario

Mantener intacta la ruta H.264 que ya publica la cámara de laboratorio. Conservar los cambios locales actuales en `phase/4-audio-engine` y sus resultados. Registrar este documento como plan, sin cambiar tags ni afirmar que HKSV3 está completo. Antes de empezar el siguiente bloque, decidir y versionar la siguiente rama/fase de trabajo de forma explícita.

### Fase 1 — Base local HEVC HKSV3

#### 1. Cerrar el contrato técnico y la base HAP

Revisar la versión vigente de la guía Apple y la evolución del controller HKSV3 de HAP-NodeJS. Comparar la implementación de referencia contra `vendor/hap-nodejs`; decidir si se puede adoptar una versión upstream estable, portar un componente separado o mantener un fork vendorizado revisable. No copiar código de una PR sin revisar licencia, estado, tests, cambios recientes y compatibilidad con el runtime Electron/Camera.UI.

Entregable: tabla requisito→servicio/característica→clase HAP→prueba, y decisión de dependencia/fork. Condición de salida: el runtime HAP puede cargar el nuevo controller sin publicar servicios y sin afectar el controller clásico.

#### 2. Resolver capacidades y tiers con datos reales de Camera.UI

Extender el modelo de cámara para registrar cada fuente real: ID, rol Camera.UI, codec sondeado, dimensiones, fps, bitrate, perfil, audio y procedencia/fecha de medición. Resolver la ruta por codec medido: H.264→clásica; HEVC→HKSV3 solo cuando la cámara tiene tiers suficientes. Mapear HIGH/MEDIUM/LOW y el `Highest` opcional únicamente a fuentes efectivamente disponibles.

No derivar H.264/HEVC ni calidad por nombre de fuente o resolución declarada. Si faltan tiers, reportar exactamente cuál falta. Los tiers HEVC deben provenir de fuentes HEVC nativas disponibles en Camera.UI: no se permite transcodificar ni reescalar video para crearlos. La única transcodificación permitida es la de audio para ajustarlo a la negociación de HomeKit, evaluando por separado live y grabación porque pueden negociar formatos distintos. Si faltan tiers nativos, informar la limitación en vez de fabricar una salida.

Entregable: matriz de capacidades visible en Admin (por ejemplo HEVC 4K/1080p/360p o HEVC 2K/1080p/360p), con evidencia de sonda y estados `SUPPORTED`, `UNSUPPORTED` o `UNKNOWN`.

#### 3. Implementar HKSV3 local: servicios y Multi-Tier RTP

Construir un controller HKSV3 separado para los servicios de Camera Capabilities, Global Operating Mode, Motion Zones, Buffer Management y Multi-Tier RTP. Implementar negociación/start/end por tier, SRTP, límites de sesiones, cancellation, recursos y errores; mantener un límite mínimo de cinco sesiones RTP concurrentes.

Primera prueba: fixture HEVC sintético en loopback y un iPhone/iPad iOS 27 en la misma red. Validar pairing, negociación, live local, tier pedido, payload RTP, HEVC decode y cleanup con medición fuente→salida. Repetir 4K, 2K y 1080p por separado y conservar todos los intentos.

#### 4. Implementar audio HKSV3 y audio bidireccional

Usar únicamente el audio que proporciona la cámara. La salida objetivo de HomeKit es Opus tanto para live como para grabación: transcodificar solo si la entrada no es Opus compatible; validar ambas rutas por separado y no ofrecer AAC como salida HKSV3. Aplicar el formato, reloj RTP, duración de paquete y canales de cada negociación HomeKit conforme a Apple. Medir el sample rate de captura, duración, reloj RTP, pitch, loudness y sincronía A/V; verificar audio en Apple Home en vivo y en clips grabados. Mantener el bitstream HEVC intacto. Probar talkback solo por su negociación real, sin asumir que una prueba RTP unidireccional valida WebRTC.

Entregable: pruebas automatizadas de codec/clock/paquetización y pruebas de señal controlada en Camera.UI. Ningún audio se declara funcional solo porque un track aparece en SDP o FMP4.

### Fase 2 — HKSV3 remoto y grabación

#### 5. Implementar WebRTC remoto y SFrame

Agregar WebRTC HKSV3 como transporte separado del Multi-Tier RTP local: offer/answer, ICE candidates, DTLS-SRTP, renegociación/reoffer, actualización y cierre. Manejar SFrame por sesión solo cuando Apple lo solicita, con creación, rotación y eliminación de claves; aislar secretos de logs y bundles.

Primera prueba remota: iPhone iOS 27 fuera de la LAN a través del Home Hub actualizado, validar HEVC y audio. Mantener concurrencia de seis sesiones WebRTC y cleanup ante fallos de red. No reutilizar la ruta classic SRTP ni declarar SFrame por tener cifrado SRTP.

#### 6. Implementar grabación HKSV por eventos

Conectar las detecciones/eventos existentes de Camera.UI, sin duplicar OpenCV/CoreML, a la máquina de estados de grabación: evento/motion, prebuffer, clip, timestamps y fragmentos HEVC con audio. Implementar el flujo HAP de recording que requiere el Home Hub y verificar que el clip aparece y se reproduce en Apple Home/iCloud.

Primero demostrar grabación por evento estándar. CMAF direct ingest se mantiene como objetivo opcional separado: requiere sus propios servicios de buffer, publishing point, certificados, claves, eventos/errores y validación del endpoint.

#### 7. Interfaz de selección, pairing y diagnóstico

En Admin mostrar codec y calidades observadas por fuente, ruta que se elegirá, niveles HKSV3 disponibles, detalle de cualquier requisito incompleto, estado de pairing y calidad exportada. Mantener QR/PIN independiente y ocultarlos al emparejar; regenerarlos al quitar el último pairing. No presentar HEVC HKSV3 disponible si los tiers/audio/versión del Home Hub no lo permiten.

#### 8. Validación final y regresión

En Camera.UI del MacBook, con cámara sintética/local, probar la matriz HEVC 4K/2K/1080p y las rutas H.264 existentes. Para cada ruta conservar codec, dimensiones/fps/bitrate probados, tiers negociados, `runId`/`attemptId`/`sessionId`, capturas o digests source→RTP/WebRTC/recording, trazas de signaling redactadas, audio medido, motion/eventos, fallos y hashes. Validar en Apple Home: pairing, live local, live remoto, audio, detección, grabación HKSV, reinicio, unpair y cleanup.

No declarar cumplimiento hasta que el resultado sea observado de extremo a extremo con Home Hub tvOS 27 e iOS 27. Los resultados de fixtures, mocks, SDK Camera.UI o inspección HAP permanecen identificados por separado.

## Criterios de salida del objetivo HEVC HKSV3

1. H.264 clásico continúa disponible y pasa regresión.
2. El Admin observa y asigna las fuentes/tier reales sin inventar metadata.
3. HEVC 4K y HEVC 2K negocian los tiers requeridos que la cámara/Camera.UI efectivamente ofrecen.
4. Live local Multi-Tier RTP entrega HEVC en Apple Home; live remoto WebRTC/SFrame funciona desde un Hub compatible.
5. Opus HKSV3 entrega audio inteligible, con clock/paquetización medidos; talkback se prueba por separado.
6. Un evento Camera.UI produce una grabación que aparece y se reproduce en Apple Home.
7. Pairing, retorno a QR/PIN nuevo, persistencia y cleanup sobreviven pruebas repetidas.
8. Todas las pruebas conservan intentos negativos y distinguen `PASS`, `FAIL` y `UNKNOWN`; build, typecheck, lint, tests y cobertura pasan sin rebajar criterios.

## Fuentes

- Apple, [HomeKit Secure Video Open Source Compatibility Guide — Developer Preview / Final Draft (2026-06-03)](https://developer.apple.com/download/files/HomeKit-Secure-Video-Open-Source-Compatibility-Guide.pdf).
- HAP-NodeJS, [Pull Request #1132: HomeKit Secure Video 3 (iOS 27)](https://github.com/homebridge/HAP-NodeJS/pull/1132), actualmente en borrador; sirve como referencia de implementación, no como estándar de Apple.
- Evidencia del proyecto: [`docs/phase-3-validation.md`](./phase-3-validation.md), [`docs/phase-4-validation.md`](./phase-4-validation.md), `src/accessories/CameraAccessoryManager.ts`, `src/accessories/HapCameraAccessory.ts`, `src/hap/HapAdapter.ts`, `src/recording/RecordingAdapter.ts`.
