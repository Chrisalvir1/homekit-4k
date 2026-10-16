# Fase 3 — Native Video Engine

**Estado: implementación y validación parcial de laboratorio.** Versión de
desarrollo 0.3.0, rama `phase/3-native-video-engine`, basada en `main`
`de94e5652cb4f7666399d531a3ec9fb376e41426` / tag `v0.2.0`. No está mergeada,
publicada, etiquetada ni liberada.

## Entorno y límites

La validación se realizó exclusivamente en el MacBook de desarrollo: Camera.UI
Desktop 2.3.0, arm64, SDK efectivo 1.4.0, Electron 44.4.5 y Node v24.21.0. El
runtime de trabajo es Node v24.19.0 y pnpm 11.25.0; son entornos separados. El
Admin real muestra cero cámaras y cero sesiones. No se tocó la Mac mini M4, no
se conectó ninguna cámara de producción, no se alteró configuración de cámaras
ni HomeKit.

## COMPROBADO EN CAMERA.UI REAL

- Se instaló el bundle local 0.3.0 con el helper del paquete. Camera.UI lo
  detectó; el plugin se habilitó, deshabilitó y volvió a habilitar desde el
  Admin. Tras reinstalar el bundle final de esta revisión, Camera.UI volvió a
  cargarlo correctamente; inicio del core registrado a
  `2026-10-16T05:01:49.551Z`, sin excepción observada.
- El Admin informó fase 3, `NATIVE_VIDEO_ENGINE`, Camera.UI 2.3.0, SDK 1.4.0,
  Node 24.21.0, HAP `LOADED` y crypto `PORTABLE`. Mostró cero cámaras,
  `activeSessions=0` y en VIDEO ENGINE `sources=[]`, `plans=[]`, `evidence={}`.
  Feature flags experimentales siguieron OFF.
- Se exportó desde Diagnostics el
  `homekit4k-diagnostic-2026-10-16T04-51-18-745Z-81dab345.zip` (2,163 bytes,
  SHA-256 `63bbd0b6f4224777631fbb71522e06cae28383d9fb5c4ccc344527a107e57879`).
  ZIP válido; los ocho archivos requeridos/esperados estaban presentes,
  incluidos `video-diagnostics.json`; todos los JSON se pudieron parsear y
  reflejaban cero cámaras/sesiones y video vacío. El escaneo no encontró
  marcadores RTSP, Bearer, setup URI, claves SRTP/SFrame, claves privadas ni PIN
  HomeKit. El archivo quedó en el almacenamiento privado local de Camera.UI,
  fuera del repositorio.
- No se invocó `probeStream`, no se abrió un stream, no se creó ni publicó un
  accesorio y no se anunció mDNS. Tampoco se verificó la app Apple Home.

## COMPROBADO CON SDK REAL / HARNESS

- `CameraDeviceSource.probeStream(config, refresh)` acepta `ProbeConfig` con
  `video`, `audio` y `microphone`. El adaptador solicita solo video, limita dos
  RPC concurrentes por fuente, permite timeout local y cancelación de espera.
  El cupo no se libera hasta que se asienta el RPC subyacente, porque el SDK no
  ofrece `AbortSignal` para cancelar la operación remota.
- El host SDK real mantiene resultado cacheado salvo `refresh=true`. En el
  Camera.UI server 2.3.0 inspeccionado, `probeStream(sourceId, _probeConfig,
  refresh=false)` ignora `_probeConfig` y la probe fría usa `PRELOAD_KINDS`.
  Así que el plugin solicita probe video-only pero no puede garantizar que el
  server limite la operación a video. No se llamó a esta API en el host real.
- El harness importa el SDK real; no prueba codecs de salida ni reproducción.

## COMPROBADO CON MOCK / FIXTURES

- `SourceInspector` separa `DECLARED` y `PROBED`, analiza solo la sección de
  video de SDP y no conserva SDP ni URL. Valores desconocidos quedan ausentes.
- Los SDP sintéticos cubren H.264 1280×720, 1920×1080, 2560×1440, y HEVC
  1920×1080, 2560×1440, 3840×2160; la matriz se repite sobre CLASSIC_CAMERA,
  MULTI_TIER_RTP, WEBRTC y SECURE_VIDEO. Son fixtures de metadata, no archivos de
  video ni bitstreams. Toda compatibilidad de ruta permanece desconocida.
- `SourceSelector` registra fuente solicitada, seleccionada, motivo y
  alternativas; un fallback es explícito. Una fuente incompatible puede
  recomendar transcodificación, pero `allowed=false` y no se ejecuta.
- `VideoPolicy` no autoriza rutas no listas y devuelve
  `UNKNOWN_NOT_VERIFIED` cuando falta evidencia. No asume compatibilidad por
  codec o resolución.
- `NativePassthroughVerifier` requiere evidencia correlacionada por sessionId:
  traza de procesamiento más hashes iguales de access units normalizadas. Una
  comparación de otra sesión nunca completa la evidencia. Ningún stream real ha
  producido `VERIFIED_PASSTHROUGH`.
- `VideoSessionManager` valida estados CREATED → PREPARING → READY → STREAMING,
  falla/cierre, errores acotados y stop idempotente. Es un modelo de lifecycle;
  no crea sesiones RTP/FMP4 activas.
- El ZIP generado por tests incluye `video-diagnostics.json`; secretos
  sintéticos no aparecen en el artefacto.
- Las pruebas del adaptador cubren timeout, cancelación y concurrencia. El
  timeout cancela la espera local, no el trabajo remoto del host.

## Implementado, sin prueba de medios real

Incluye `NativeVideoEngine`, `SourceInspector`, `SourceSelector`,
`VideoCapabilityResolver`, `VideoPolicy`, `NativePassthroughVerifier`,
`VideoEvidenceCollector` y `VideoSessionManager`; inspección explícita,
selección/fallback, plan video-only, diagnóstico de fuentes/planes/evidencia y
vista VIDEO ENGINE del Admin. La app real solo pudo mostrar estado vacío porque
no tiene cámaras ni fuentes.

No se generaron fixtures de video en archivo: el entorno no tiene `ffmpeg` ni
`ffprobe` y no se instalaron herramientas. No hay decoder, encoder, remux,
repacketization, salida RTP/FMP4 ni stream de video HAP implementados en esta
fase. No se midió rendimiento ni aceleración hardware.

## Inspección del pipeline Camera.UI / node-av

Inspección de solo lectura de los módulos de Camera.UI 2.3.0:

- `@camera.ui/server/.../camera/streaming/rtp-session.js` pasa los codecs
  solicitados a `RTPStream.create()`; el flujo se materializa al iniciar el
  stream.
- `node-av/dist/api/rtp-stream.js`: si el codec no está dentro de los
  compatibles, crea decoder, filtros scale/fps cuando se solicita salida
  diferente y encoder. El camino compatible evita ese bloque de decoder/encoder
  para video, pero puede aplicar `dump_extra` a HEVC; la API inspeccionada no
  expone traza de salida ni comparación de muestras.
- `fmp4-session.js` pasa codecs aceptados a `FMP4Stream`. En `fmp4-stream.js`,
  codecs no compatibles siguen decoder/filtros opcionales/encoder H.264. El
  camino compatible muxea FMP4 y puede remuxear; metadata de entrada o codec
  aceptado no prueba identidad de muestras.
- `videoInfo` describe metadata observada por parser, no demuestra packet copy.

Resultado: no se afirma passthrough por configuración, codec, dimensiones,
reproducción o carga CPU. La instrumentación actual no aporta evidencia
suficiente.

## Estado de HAP y rutas

Se conserva HAP `2.2.3-homekit4k.1` y crypto portable. En las interfaces del
fork auditadas, CameraController/RTP clásico declara H.264 (Baseline/Main/High;
niveles 3.1, 3.2 y 4.0); hay componentes Secure Video/recording/DataStream, pero
no una ruta lista de HEVC, Multi-Tier RTP o WebRTC. No se incorporó el fork
upstream completo ni se creó un accesorio o servicio HAP.

## NO VERIFICADO / BLOCKED BY LAB ENVIRONMENT

Sin una fuente real o fuente local oficialmente soportada asignada al MacBook,
no es posible demostrar `probeStream` real, H.264/HEVC bitstream, perfil/level
contra packets, salida RTP/FMP4, remux/repacketization, passthrough o streaming
HAP. Los criterios que requieren esos datos quedan bloqueados por el laboratorio;
los SDP sintéticos no sustituyen estas pruebas. El caso histórico de Tapo C120
H.264 2K también sigue separado y sin demostrar.

## Validación automatizada

En esta revisión, `pnpm check` completó build, typecheck, lint y **51/51 tests**.
Cobertura V8: **95.55% líneas, 86.50% ramas y 91.47% funciones**. El bundle
oficial Camera.UI protocol 2 se generó correctamente (0.57 MB); su smoke test
pasó en harness con SDK inyectado y HAP portable. El CLI avisó que `logo.png` no
existe, recurso opcional, y continuó correctamente. Estos resultados no prueban
media real. Comandos:

```sh
pnpm check
pnpm test:coverage
pnpm bundle:camera-ui
pnpm smoke:bundle
```

La fase sigue parcialmente validada: carga/Admin/Diagnostics están comprobados
en Camera.UI real, mientras que las pruebas que necesitan fuente de video
permanecen bloqueadas y no pueden declararse pasantes por resultados de harness.
