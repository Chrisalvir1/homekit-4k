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

