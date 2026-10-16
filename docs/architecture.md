# Arquitectura de Fase 1

El entrypoint `src/index.ts` es la raíz de composición y el único requisito de
herencia del SDK. La traducción de cámaras, eventos de ciclo de vida, sensores,
logs y descargas está en `camera-ui/`. El resto del núcleo usa tipos propios.

| Módulo | Implementado ahora |
|---|---|
| CameraUiAdapter | Referencias efímeras del host, snapshots de metadatos, lifecycle, logging y descarga |
| CapabilityResolver | Etiqueta declaraciones del host; no inventa mediciones |
| MediaPolicy | Compone decisiones independientes de audio y video |
| VideoPolicy / AudioPolicy | Deniegan ejecución audiovisual en Fase 1 |
| NativePassthroughVerifier | UNKNOWN_NOT_VERIFIED incluso ante evidencia no validada |
| HapAdapter | Puerto `available`, `capabilities`, `close()`; backend no disponible |
| SessionManager / LiveSessionManager | Correlación, ownership, AbortController, limpieza acotada e idempotente |
| RecordingAdapter | Puerto no disponible, sin sesiones de medios |
| ServiceMapper | Plan de asociaciones; no crea servicios HAP |
| IdentityStore | UUID propios, schema y migración; sin credenciales HAP |
| PairingPresenter | Estado no disponible; nunca QR/PIN ficticios |
| Diagnostics | Ring buffer, errores encadenados y contadores |
| AdminController | Modelo de seis secciones y exportación |
| FeatureFlagStore | Persistencia global y override por cámara; OFF por defecto |
| VersionManager | Metadatos generados y stable/beta; sin red ni updater |
| DiagnosticBundleExporter | ZIP real redactado, tamaño y retención acotados |

## Límites

En esta fase **ninguna API HAP es utilizada por el núcleo**. No se instala HAP,
no se incorpora el fork y no se inicia pairing. El puerto debe ampliarse mediante
contratos probados cuando se elija backend, conservando sus capacidades nuevas.

No se instalan FFmpeg, node-av, go2rtc, Werift ni bibliotecas SRTP/SFrame.
No se llama a probeStream, createRtpSession o createFmp4Session. Recibir metadatos
de cámaras asignadas no equivale a integrar sus streams o detecciones (Fase 2).

## SDK verificado

SDK 1.4.1: `BasePlugin`, `PluginAPI`, `DeviceStorage`, `JsonSchema`, `CameraDevice`,
`SensorLike`, `LoggerService`, `API_EVENT`, `PluginRole`, `PluginContract`.
Fuentes: https://github.com/cameraui/sdk/tree/960c63e2e582b032dd6768e5b48ba5e6248454f0/node/src

Se utilizan `storageSchema` con `group`, `readonly`, `textarea`, `onGet`, `onSet`
y botones; `api.downloadManager.createDownload` para exportación protegida por
token. No se encontró un contrato de páginas HTML arbitrarias ni una API pública
de versión del host en PluginAPI: `cameraUiVersion` permanece null/desconocida.
Los campos de resolución/perfil/nivel no medidos permanecen ausentes.

El Admin hereda el acceso de configuración del host; la URL de descarga es un
bearer token temporal, no un recurso protegido por una contraseña adicional.

## Sesiones

Los tipos distinguen LIVE_CLASSIC, LIVE_MULTI_TIER, LIVE_WEBRTC, HKSV_RECORDING y
TALKBACK; protocolos RTP, SRTP, WEBRTC, SFRAME, FMP4 y CMAF. Su presencia en tipos
no afirma implementación. UUID y generación diferencian sesiones aunque el host
reutilice IDs. No se inicia ninguna sesión automáticamente en Fase 1.

Falla de cleanup: se intentan todos los recursos con plazo independiente, se
devuelve un error correlacionado con AggregateError como causa y se conservan las otras cámaras. Un callback que no
coopere con cancelación no puede ser terminado forzosamente por JavaScript.
