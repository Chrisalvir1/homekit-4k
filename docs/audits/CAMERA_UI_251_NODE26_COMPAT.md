# Auditoría de compatibilidad Camera.UI 2.5.1 + HomeKit 4K con Node 26.13.1 LTS

**Fecha:** 19 de noviembre de 2026  
**Estado:** Candidata experimental, NO publicada. Estable sigue siendo `v0.6.61`.

## Matriz de versiones

| Componente | Stable v0.6.61 | Candidata Camera.UI 2.5.1 |
|---|---:|---:|
| Camera.UI host | Host anterior a 2.5.1 en evaluación original | **2.5.1** |
| @camera.ui/sdk (plugin) | 1.4.6 | **1.4.12** (igual que rango del host 2.5.1) |
| werift (plugin) | 0.26.0 | **0.27.0** (igual que rango del host 2.5.1) |
| @msgpack/msgpack | 3.1.2 | 3.1.3 |
| Node en CI | versiones LTS históricas | **26.13.1 Lithium LTS** |
| HAP-NodeJS vendorizado | v0.6.61 | **idéntico** |
| Identidad, HAP pairing, ajustes y MQTT | v0.6.61 | **sin modificación del código persistente** |

Referencias: https://github.com/cameraui/camera.ui/releases/tag/server-v2.5.1 y https://github.com/cameraui/plugins/tree/main/camera-ui-homekit .

## Hallazgo de Talk HKSV3

El plugin HomeKit oficial de Camera.UI 2.5.1 recibe audio del relé Apple en dos transmisiones, a veces con SSRC/PT no declarados en el SDP. Werift estándar puede descartar estos RTP antes del manejador `onTrack`, aun cuando ICE/DTLS ya figure conectado. La implementación original de HomeKit 4K v0.6.61 se limitaba a `onTrack` y usaba un único reensamblador de SFrame para varios SSRC.

**Corrección experimental #20:**
- Intercepción específica de paquetes no-video de SSRC desconocido y restauración del enrutador original al cerrar.
- Identificación del stream de voz entre dos transmisiones simultáneas por el tamaño medio.
- Un depacketizer SFrame por SSRC; evita mezclar fragmentos de streams distintos.
- Detección de reloj de micrófono a 8/16/24/48 kHz e inicio diferido del backchannel nativo con el reloj observado.
- Misma estrategia de compatibilidad del plugin oficial de Camera.UI.
- No se modifican las configuraciones persistentes ni el sistema HAP.
- Nuevas pruebas: `tests/hksv3-microphone-routing.test.ts`.

Evidencia: https://github.com/Chrisalvir1/homekit-4k/actions/runs/44623886059 — **SUCCESS**.

Esta corrección puede solventar Talk silencioso con el relé Apple en HKSV3, pero **no demuestra por sí sola el estado del micrófono de una cámara física**. El H.264 clásico mantiene sus rutas independientes.

## Camera.UI 2.5.1: cambios observados en el host

- El backchannel nativo FFmpeg/RTSP ahora configura `rtpflags=skip_rtcp`: evita transmitir RTCP como RTP en el sentido de retorno.
- El host registra `received`, `encoded`, `sent`, `failed` y errores de backchannel, útil para determinar si micrófono, codificador o RTSP fallan.
- La sincronización de cámaras/sensores durante arranque o reconexión ya no descarta cambios.
- Camera.UI 2.5.0 introdujo FFmpeg 8.1.3, cambios en WebRTC y terminación RTSP. El binario nativo exacto de ese host no se ha reproducido en el CI Linux.

## Werift 0.27

La librería modifica negociación ICE, candidatos RFC8839, DTLS, gestión de transportes, RTCP, SRTP replay y cierre. Es compatible con la versión declarada por Camera.UI 2.5.1, y la prueba local real ICE/DTLS, suite y paquetes pasan:
https://github.com/Chrisalvir1/homekit-4k/actions/runs/44611394941

**Matiz:** haber validado ICE/DTLS contra un segundo Werift local no sustituye la negociación con un HomePod/Apple TV/iPhone, especialmente si Apple's relay envía audio no declarado en el SDP. Por eso se introdujo el fallback explícito #20.

## Configuración y equivalencia

Los ficheros de código que gestionan `IdentityStore`, `AccessoryConfigStore`, almacenamiento atómico, HAP vendorizado, MQTT, `contract.ts` y `cameraui.config.ts` siguen idénticos a v0.6.61.

- PR #17: upgrade conservador sin Werift 0.27, prueba byte-identical.
- PR #18: Werift 0.27, negociación local ICE/DTLS.
- PR #19: comparación entre tags v0.6.61 y v0.6.63 en 12 resultados, **0 diferencias**.
- PR #20: fallback Apple relay Talk HKSV3.
- Rama `compat/cui251-sdk1412-node26`: SDK host 1.4.12, Node 26.13.1 LTS, Werift 0.27 y tests host.
- CI actualizado de host/Node: https://github.com/Chrisalvir1/homekit-4k/actions/runs/44624586324 **SUCCESS**.
- CI diferencial candidate/0.6.61: https://github.com/Chrisalvir1/homekit-4k/actions/runs/44625240336 **SUCCESS, 0 diferencias**.

Esos tests comparan: identidad, configuración, MQTT, hash bytes, app flags, msgpack y migración Vimtag, SRTP, atributos SDP, respuesta sintética de snapshots, anuncio HAP H.264, fragmentación de RTP. No comparan todas las condiciones de red/hardware.

## Grabación en iCloud (HDS / CMAF)

- Las pruebas unitarias `hksv-recording.test.ts`, `cmaf-upload-contract.test.ts` y `hksv3-hap-webrtc-delegate.test.ts` ya pasan; el contrato CMAF usa HTTP/2 simulado, no iCloud real.
- `.github/workflows/verify-cui251-recording.yml` ejecutó **las tres pruebas antes omitidas** con un vídeo HEVC/AAC real generado y FFmpeg 8.0.1, además de pruebas de carga HDS/CMAF simulada.
- [CI de FFmpeg y HKSV3](https://github.com/Chrisalvir1/homekit-4k/actions/runs/44625496545): **SUCCESS, 11 tests, 11 pass, 0 fail, 0 skipped**. Valida integridad de los VCL de HEVC, audio AAC-LC/Opus decodificable y la estructura de los clips CMAF/HDS. No es el binario de Camera.UI 2.5.1 FFmpeg 8.1.3.
- [Segunda validación de grabaciones](https://github.com/Chrisalvir1/homekit-4k/actions/runs/44625662931): **SUCCESS, 11/11**, sobre Ubuntu 24.04 y FFmpeg 6.1.1. Así la ruta HEVC/CMAF funcionó con dos FFmpeg distintos (6.1.1 y 8.0.1), pero **no** se ejecutó el FFmpeg 8.1.3 real del host.
- Una prueba local con FFmpeg NO implica que el clip vaya a aparecer en iCloud. Para eso hace falta una sesión de cámara y hub Apple real, ver eventos y resultados de subida, y validar audio y reproducción desde Casa.

## Criterio para promover una versión nueva

1. Los tests automatizados e interfaces Camera.UI 2.5.1 aprueban; versiones de SDK/Node/lockfile coherentes.
2. H.264 en Apple Home: live, snapshots, micrófono Talk, AAC-ELD/Opus y reconexión.
3. HEVC/HKSV3 en Apple Home: live, SFrame, selección de SSRC, reloj correcto, audio y Talk (cámara recibe el sonido del iPhone).
4. HKSV H.264 y HKSV3 CMAF/HEVC: eventos, audio real, clips iCloud visibles/reproducibles, subidas exitosas y sin huecos.
5. 18 cámaras: sesiones repetidas, CPU, RAM, latencias y sockets liberados, sin recrear accesorios ni emparejamientos.
6. Rollback 0.6.61 confirmado desde copia de seguridad y sin reset de HomeKit.

**Ningún sistema de tests garantiza ausencia absoluta de errores futuros.** No fusionar ni publicar como `latest` hasta la validación física controlada; no tocar Mac productivo ni servicios críticos de Camera.UI.


## Auditoría final de la rama experimental

Se revisaron las puntas de los PR #17 a #21 y se confirmaron por GitHub los resultados históricos de #19, Talk, SDK, paridad y ambas ejecuciones de grabación citadas arriba. El host se inspeccionó en el tag `server-v2.5.1` (`ca4b1c44c7ccc525e79dcdf844a3126f8dc9fd25`). La referencia HomeKit oficial se inspeccionó en `bb4aee534b21fbec8666ffe73498218548ed7e2c`.

| Estado | Observación |
|---|---|
| Corregido | Si un SSRC aparecía y dejaba de emitir antes de cinco paquetes, todos los demás podían esperar indefinidamente. El sondeo tiene presupuesto de 15 paquetes y descarta duplicados o paquetes fuera de orden durante la medición. |
| Corregido | Reemplazar la clave de un KID conservaba el cifrador derivado de la clave anterior. Se invalida al cambiar material y se conserva al reenviar la misma clave. La validación precede a la mutación. |
| Corregido | El arranque nativo podía empezar antes de abrir la fuente o coincidir con su cierre. Se espera a la apertura y se deja terminar el inicio en curso antes de llamar a `stop`. |
| Corregido | Una copia de baja tasa que llega sola con cinco paquetes deja de elegirse inmediatamente. Se amplía el sondeo inicial y se recicla la muestra más débil si se alcanza el cupo de SSRC. |
| Corregido | Los cierres concurrentes comparten una promesa. Si la apertura sigue pendiente después de 750 ms, se registra el tiempo agotado y se solicita el cierre de la fuente. |
| Corregido | SFrame descarta grupos con saltos de secuencia o cambios de timestamp y retoma el reensamblado desde el siguiente inicio. |
| Pendiente | Un SSRC de voz que llega después de la ventana de selección, un cambio de SSRC durante la sesión o una duración de trama distinta de 20 ms requieren capturas reales. La heurística de tamaño y reloj no permite garantizar esos casos. |
| Pendiente | Durante el inicio del backchannel se descartan paquetes. Registre el tiempo desde el primer RTP hasta el primer audio audible y compruebe si se pierde la primera sílaba. Verifique también cierre ante un inicio nativo bloqueado y reconexión durante Talk. |

### Recuperación de grabación, altas y MQTT

Los tres casos se reprodujeron también en el código de v0.6.61. CMAF libera el productor al finalizar o fallar y permite abrir otro al solicitar el siguiente clip. El cierre aborta la apertura pendiente antes de esperar el trabajo en curso. El lote de cámaras registra el error con el ID y continúa con las demás. MQTT comparte la desconexión en curso e invalida las conexiones pendientes al cerrar. La validación incluye seis regresiones de ciclo de vida. Los formatos y archivos persistentes de MQTT siguen protegidos por la comparación con v0.6.61.

### Cierre, reconexión y preferencias de patrulla

- H.264 registra los PREPARE pendientes, rechaza duplicados y cierra los sockets que terminan de abrirse tras un STOP o cierre del delegado. STOP y el cierre global esperan la misma limpieza aunque el medio ya haya salido del registro de sesiones activas.
- HKSV3 libera el cupo del registro HAP al completar un cierre local de WebRTC por desconexión, incluso sin un EndSession del controlador.
- HKSV HDS comparte el cierre y cancela la espera de apertura o inicialización para poder solicitar la parada del productor.
- El apagado detiene la patrulla y conserva la preferencia guardada para el siguiente arranque. La desasignación detiene el movimiento y conserva el registro PTZ completo, incluidos los presets. La desactivación explícita sigue guardando el estado deshabilitado.

### H.264, host y dependencias

El HAP vendorizado, la negociación AAC-ELD/Opus, SRTP clásico y Talk con proveedores especiales permanecen iguales en código respecto de v0.6.61. Hay correcciones de ciclo de vida en la preparación H.264, el cierre HDS, el registro de WebRTC y Talk HKSV3, CMAF, MQTT, el alta de cámaras y la patrulla PTZ. La paridad de ejecución se mide con el mismo fixture compilado contra cada lockfile. El flujo clásico abre el backchannel del SDK con sus parámetros de audio negociados. En Camera.UI 2.5.1, el host decodifica el RTP recibido, adapta formato y frecuencia al códec anunciado por la cámara y escribe RTP de vuelta por RTSP. El muxer del host aplica `skip_rtcp`; sus contadores permiten comprobar recepción, codificación y entrega por cámara.

SDK 1.4.12 y Werift 0.27.0 se resuelven desde el lockfile de la candidata. El smoke test carga el bundle e inyecta el contrato de SDK. El intercambio ICE/DTLS local usa dos extremos Werift. Node oficial v26.13.1 devolvió Lithium y ABI 147, y el bundle usó el proveedor criptográfico nativo de Node para HAP. La prueba de FFmpeg usa el ejecutable macOS arm64 de `@seydx/node-av-ffmpeg-light-darwin-arm64@7.1.1-beta.1`, versión fijada por el lockfile del host, que se identifica como 8.1.3-Jellyfin. El ensayo ejecutó 11 pruebas de grabación, todas aprobadas. La decodificación AAC/Opus y la identidad de unidades VCL HEVC se verificaron sobre archivos reales. HDS usa una fuente SDK simulada y CMAF un receptor HTTP/2 simulado. El worker completo del host y su ruta nativa RTSP son pruebas distintas.

### Respaldo y restauración en un entorno de ensayo

1. Anotar la ruta `HOME_PATH` efectiva del servidor, la versión exacta del host/plugin y el artefacto de 0.6.61. Identificar también volúmenes o montajes externos. Preparar una copia consistente de todo `HOME_PATH` con Camera.UI detenido en el entorno autorizado o mediante un snapshot consistente. Preservar permisos, propietarios, symlinks y atributos. Proteger el respaldo porque contiene claves privadas y credenciales.
2. Verificar que el respaldo incluye `volume/camera.ui.yaml`, `volume/database/`, `volume/certs/`, `volume/users/`, todo `volume/plugins/storage/` y los artefactos de `plugins/`. Dentro del directorio efectivo del plugin conservar íntegros `hap/` (emparejamientos e identificadores HAP), `identity/`, `accessories/`, `config/`, `mqtt/`, `speaker-alerts/` si existe y `volume` del store del host. Corroborar la ruta de la instancia por los registros del servidor. Verificar hashes del respaldo y practicar una restauración en una ruta aislada antes del ensayo.
3. Instalar el bundle de ensayo como actualización del mismo paquete y del mismo ID mediante Camera.UI. Mantener una única instancia activa por identidad de HomeKit durante el ensayo. Verificar que el servidor conserva la asignación de cámaras, bridges y sensores y que Apple Home abre los accesorios existentes.
4. Para volver, detener la instancia de ensayo y reinstalar el artefacto exacto 0.6.61 conservando su almacenamiento. Si se detectan cambios incompatibles, conservar aparte el estado posterior y recuperar el snapshot coherente completo con el servidor detenido. Comparar hashes del respaldo restaurado, corregir permisos si procede y comprobar las mismas identidades, emparejamientos, preferencias y estados al arrancar.

### Validación física pendiente

- H.264 local y remoto, live y snapshots con las mismas resoluciones, AAC-ELD y Opus, audio al teléfono y micrófono hacia cámaras PCMA/PCMU y proveedores especiales. Probar reaperturas, pérdida de red, segundo intento y continuidad de audio y vídeo.
- HEVC local y por relé, captura de SSRC/PT desconocidos y dobles, selección de voz, relojes RTP, SFrame y cambio de clave. Comprobar ICE/DTLS, reconexión y audio audible desde el primer segundo.
- Eventos H.264 HKSV y HEVC HKSV3 con prebuffer, directo simultáneo y corte de red durante la grabación. Verificar clips visibles en Casa, duración, reproducción, audio, continuidad y recuperación.
- Repetir con unas 18 cámaras mixtas y registrar CPU, RSS, sockets, workers, FFmpeg, suscripciones y contadores RTSP antes, durante y después. Reiniciar host y worker en el entorno de ensayo, provocar desconexión/reconexión de fuentes y cotejar sensores, MQTT, preferencias e identidades.
