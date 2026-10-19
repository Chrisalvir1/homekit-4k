# Arquitectura de HomeKit 4K

El entrypoint `src/index.ts` es la raíz de composición y el único requisito de
herencia del SDK. La traducción de cámaras, eventos de ciclo de vida, sensores,
logs y descargas está en `camera-ui/`. El resto del núcleo usa tipos propios.

| Módulo | Implementado ahora |
|---|---|
| CameraUiAdapter | Referencias efímeras del host, snapshots de metadatos, lifecycle, logging y descarga |
| CapabilityResolver | Etiqueta declaraciones del host; no inventa mediciones |
| MediaPolicy | Compone decisiones independientes de audio y video |
| VideoPolicy / AudioPolicy | Conservative video planning; no implicit transcode or media execution |
| NativePassthroughVerifier | Requires same-session processing trace and matching normalized access units |
| HapAdapter | Inicializa HAP con proveedor ChaCha20-Poly1305 native/portable; no publica accesorios |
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
| MqttPtzBridge / MqttEntityMapper | Descubrimiento MQTT de entidades Camera.UI y un switch de patrullaje PTZ por cámara; broker real pendiente de validar |

## Límites

Fase 2 importa HAP para validar su carga y símbolos, mediante un fork local
vendorizado 2.2.3 con un único módulo `hapCrypto` adaptado a proveedores native
o portable. No se inicia pairing ni backend audiovisual. Cuando se integre el
fork SecureVideo/CMAF, el mismo cambio de proveedor deberá aplicarse a su módulo
criptográfico; no se mantendrán dos abstracciones distintas.

No se instala FFmpeg, node-av, go2rtc, Werift ni bibliotecas SRTP/SFrame. Fase 3
usa `probeStream` oficial bajo demanda para metadata, pero no llama a
`createRtpSession` o `createFmp4Session`; recibir una oferta no equivale a medir
el bitstream enviado a HomeKit.

## SDK verificado

SDK 1.4.1: `BasePlugin`, `PluginAPI`, `DeviceStorage`, `JsonSchema`, `CameraDevice`,
`SensorLike`, `LoggerService`, `API_EVENT`, `PluginRole`, `PluginContract`.
Fuentes: https://github.com/cameraui/sdk/tree/960c63e2e582b032dd6768e5b48ba5e6248454f0/node/src

Se utilizan `storageSchema` con `group`, `readonly`, `textarea`, `onGet`, campos
editables y `submit`/`onClick` asíncronos para acciones que deben confirmar la
persistencia antes del toast de éxito; `api.downloadManager.createDownload`
para exportación protegida por token. Los `onSet` del host se ejecutan sin
esperar su promesa y no se usan como confirmación de acciones duraderas. No se encontró un contrato de páginas HTML arbitrarias ni una API pública
de versión del host en PluginAPI: Fase 2 resuelve manifests locales y deja null si no puede.
Los campos de resolución/perfil/nivel no medidos permanecen ausentes. SourceInspector
marca DECLARED frente a PROBED y descarta el SDP original tras analizar solo
atributos acotados de la sección de video.

El Admin hereda el acceso de configuración del host; la URL de descarga es un
bearer token temporal, no un recurso protegido por una contraseña adicional.

## Sesiones

Los tipos distinguen LIVE_CLASSIC, LIVE_MULTI_TIER, LIVE_WEBRTC, HKSV_RECORDING y
TALKBACK; protocolos RTP, SRTP, WEBRTC, SFRAME, FMP4 y CMAF. Su presencia en tipos
no afirma implementación. UUID y generación diferencian sesiones aunque el host
reutilice IDs. No se inicia ninguna sesión automáticamente en Fases 1–2.

Falla de cleanup: se intentan todos los recursos con plazo independiente, se
devuelve un error correlacionado con AggregateError como causa y se conservan las otras cámaras. Un callback que no
coopere con cancelación no puede ser terminado forzosamente por JavaScript.

## Integración de Fase 2

CameraUiAdapter retiene objetos del SDK y lee sus getters actuales. Cada ID posee
sus propias suscripciones; adjuntar el mismo objeto dos veces no duplica handlers,
reemplazarlo dispone los anteriores y eliminarlo conserva su identidad durable.
Los cambios de nombre/fuentes/info/disabled y conexión se observan sin reconstruir
el plugin. Los sensores aportan cambios de capacidades, valores, conectividad y
asignación; sus IDs de plugin solo se usan si el SDK los expone.

CapabilityResolver.camera produce SUPPORTED/UNSUPPORTED/UNKNOWN. La ausencia de
un sensor exportado es UNKNOWN: no prueba ausencia de hardware. ServiceMapper.neutral
traduce ese modelo a true/false/null, sin Service.Lightbulb ni otros objetos HAP.
DEFAULT/HIGH/MEDIUM/LOW proceden de streamSource/highResolutionSource/
midResolutionSource/lowResolutionSource. Las dimensiones, fps, bitrate y audio
sample rate no se inventan ni provocan un probe. Las URLs quedan fuera del modelo.

InspectableHapAdapter inicializa el paquete local `2.2.3-homekit4k.1`, enumera
símbolos y reporta el proveedor real. `available` significa que HAP puede
cargarse e inicializarse, no que exista un backend audiovisual o publicador.
Camera.UI Electron Node 24.21.0 no ofrece el cipher nativo; AUTO selecciona
`@noble/ciphers` y el Admin informa `PORTABLE`. No se llama publish, HAPStorage,
ni se construyen Accessory, HAPServer o advertiser. El ZIP incluye el fork en
`dist/vendor/hap-nodejs` para mantener sus rutas de paquete y licencia.

El listener SHUTDOWN devuelve la promesa de stop. El host auditado la espera con
un límite de 1.500 ms; el núcleo intenta cerrar todo, pero los futuros recursos
no deben consumir ese presupuesto por recurso. Fase 2 no crea sesiones de medios.

## Motor nativo de video — Fase 3

`NativeVideoEngine` combina `SourceInspector`, `SourceSelector`, `VideoPolicy`,
`VideoCapabilityResolver` y `VideoEvidenceCollector`. CLASSIC_CAMERA,
MULTI_TIER_RTP, WEBRTC y SECURE_VIDEO son rutas distintas; sin contrato HAP
implementado y comprobado, ninguna se anuncia como compatible. La selección
conserva rol solicitado, fuente elegida y razón de fallback.

Los resultados posibles son `VERIFIED_PASSTHROUGH`, `REMUX_REPACKETIZATION`,
`VIDEO_TRANSCODING`, `AUDIO_ONLY_TRANSCODING` y `UNKNOWN_NOT_VERIFIED`.
Declaración, probe, resolución y reproducción no prueban el tratamiento de
salida. El verificador requiere evidencia de una única sesión; passthrough exige
traza PACKET_COPY y hashes iguales de unidades comprimidas tras normalización.
Remux/repacketization exige comparación igual y traza de esa operación. Un
decoder/encoder observado se clasifica como transcodificación. Sin evidencia
del host, el resultado correcto es UNKNOWN.

Fase 3 crea planes video-only y diagnósticos, pero todavía no usa `RtpSession`,
`Fmp4Session` ni publica accesorios. El timeout de `probeStream` cancela la
espera local; SDK 1.4 no expone AbortSignal para cancelar el RPC remoto. Por eso
el límite de concurrencia retiene su cupo hasta que el RPC termine.
FINISH_LAUNCHING inicia el núcleo una sola vez y stop es idempotente. Cada proceso
recargado recibe una instancia nueva. No se reviven instancias cerradas.

## Audio Engine — Fase 4

NativeAudioEngine compone AudioSourceInspector, AudioCapabilityResolver,
AudioPolicy y planes independientes de live/recording. AudioRtpInspector y
AudioClockVerifier separan sample rate del reloj RTP; Opus moderno usa 48 kHz.
AudioRecordingInspector lee ASC, mdhd, tfdt, trun y muestras reales.
La ruta objetivo para HKSV3 es audio de la cámara convertido a Opus, tanto en
live como en grabación; cada negociación se valida por separado. Los helpers
AAC-LC/FMP4 que quedan en el harness son históricos y no definen la salida del
producto. Para HKSV3 live local, `LocalSecureVideoRtpDelegate` pide al SDK una
salida PCMA/8 kHz y `OpusRtpTranscoder` decodifica a PCM, remuestrea y codifica
Opus/48 kHz/20 ms con el FFmpeg que ya incluye Camera.UI. Ese proceso recibe solo
audio y devuelve RTP/Opus que el delegado protege con SRTP. La conversión no
debe sustituir ni modificar el bitstream de video; el delegado omite los
controles de encoder de video. La prueba sintética PCMA→Opus pasó fidelidad,
duración y reloj RTP. Todavía falta verificar la salida PCMA de Camera.UI en
tiempo real y escucharla en Apple Home. NativeVideoEngine no se reescribe y el
pipeline de grabación HKSV Opus sigue pendiente de implementación y validación.
CLASSIC_CAMERA_AUDIO, MULTI_TIER_RTP_AUDIO, WEBRTC_AUDIO, SECURE_VIDEO_AUDIO y
HKSV_RECORDING_AUDIO son contratos distintos; raw RTP no prueba sus transportes
HomeKit, SRTP, WebRTC o SFrame.

La rama `HKSV3_LOCAL_HEVC` ya conecta `HapWebRtcDelegate` y
`LocalSecureVideoRtpDelegate` a un `SecureVideoController` HAP real; el primero
recibe offer/answer/reoffer y el segundo atiende Multi-Tier RTP/SRTP. Ese
controller requiere además un delegate HDS. Para no convertir HEVC a H.264, la
publicación se bloquea salvo que Camera.UI exponga otra fuente H.264 medida a
1080p/720p para HDS. Por tanto, el live HEVC y la grabación HDS H.264 son rutas
separadas. HKSV3/HDS HEVC y la ingesta CMAF todavía no están implementados ni
probados; este cableado no significa que clips HEVC funcionen en Apple Home.

Para la cámara clásica H.264, `HapCameraStreamDelegate` anuncia Opus mono a 16/24
kHz en HomeKit y AAC-ELD mono a 24 kHz. El RTP Opus usa reloj de 48 kHz; AAC-ELD
usa su reloj de 24 kHz, `frame_length=480` y paquetes de 20 ms. El SDK se solicita
como PCMA mono/8 kHz; solo el audio se decodifica y vuelve a codificarse antes de
SRTP. Opus usa `OpusRtpTranscoder`; AAC-ELD usa `AacEldRtpTranscoder` y el
`libfdk_aac` incluido en Camera.UI. Este último necesita `+global_header` y
`max_delay=0` para producir paquetes MPEG4-GENERIC individuales. Ambos formatos
pasaron pruebas RTP/FMP4 con señal sintética local y pruebas de selección HAP; eso
no demuestra que Apple Home reproduzca ambos ni que el micrófono Camera.UI entregue
audio inteligible. La entrada PCMA/8 kHz limita el ancho de banda antes de codificar.
La ruta HDS H.264/AAC-LC tiene un delegate inicial que consume FMP4 de Camera.UI,
pero sus eventos, audio real, prebuffer y reproducción en Apple Home no se han
validado end-to-end. La grabación Opus HKSV3 sigue pendiente; no inferirla del
soporte de codec live.

## Home Assistant y presets PTZ — implementación pendiente de validación real

`MqttEntityMapper` toma únicamente propiedades y capacidades descritas por
`sensorMeta` del SDK. Convierte propiedades escalares compatibles a sensores,
interruptores, luces o sirenas MQTT; omite sensores PTZ de ese mapeo genérico y
no exporta objetos de detección crudos. Los comandos soportados vuelven a
Camera.UI mediante `sensor.updateValue`.

`MqttPtzBridge` publica discovery retained para entidades Camera.UI y ofrece
como máximo un switch `PTZ Patrol` por cámara. Solo publica ese switch si el SDK
expone `absolutePosition` y `velocityControl`, al menos dos posiciones guardadas
por HomeKit 4K e incluidas en la patrulla, y una posición predeterminada válida.
`patrolEnabled` se persiste como estado independiente. ON recorre las posiciones
guardadas habilitadas; OFF cancela pasos pendientes, envía velocidad cero y
ordena el regreso a la posición predeterminada. Los presets nativos de
Camera.UI no forman parte de la ruta.

La orden de regreso confirma que se envió la posición; el contrato inspeccionado
no confirma que el movimiento físico haya terminado ni mide la posición final.
Discovery, comandos y recorrido están cubiertos con pruebas unitarias y un
broker simulado; MQTT real y cámara PTZ física quedan pendientes. La interfaz
live-view + joystick sigue `BLOCKED_BY_CAMERA_UI_ADMIN_SDK`: el esquema Admin
del SDK 1.4.1 no define reproductor de video ni componente personalizado.
Detalle y límites:
[`home-assistant-mqtt.md`](home-assistant-mqtt.md).
