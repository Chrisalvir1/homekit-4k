# Fase 3 — motor nativo de video

**Estado: validación parcial de medios reales.** Versión 0.3.0, rama
`phase/3-native-video-engine`, base `1b1e2d70c925e8dc65a0a5e9f9223c9faaff407a`.
Este informe no cierra Fase 3 ni inicia Fase 4. Las pruebas se hicieron solo
en el MacBook de desarrollo; no se tocó la Mac mini M4 ni una cámara real.

## Entorno y limpieza

- Camera.UI Desktop 2.3.0, arm64; SDK efectivo 1.4.0; Electron 44.4.5 / Node
  24.21.0 para plugins.
- Herramientas de desarrollo: Node 24.19.0 y pnpm 11.25.0.
- El FFmpeg usado para los archivos de prueba es el binario incluido con
  Camera.UI: FFmpeg 8.1-Jellyfin, arm64, con `h264_videotoolbox` y
  `hevc_videotoolbox`. `ffprobe` n4.4.1 se ejecutó desde la herramienta local
  instalada para el laboratorio.
- Se creó un servidor temporal go2rtc 1.9.14-CUI, enlazado únicamente a
  `127.0.0.1:18554`. No se instaló como servicio ni se agregó dependencia runtime
  al plugin. La configuración de loopback está en `.lab-server/` y se ignora.
- La copia previa de Camera.UI está preservada en
  `~/Documents/HomeKit4K-Lab-Backups/camera-ui-before-media-lab-20261016T000000/`.
  El archivo de respaldo no se modificó.
- Cámara sintética temporal: `HOMEKIT 4K LAB CAMERA`, ID
  `0109e0db-4411-4d8e-867b-31aaa09e791f`; source ID
  `155afcd0-8cf1-4436-b5b1-d0bd8150681d`. Su RTSP es de loopback, sin audio.
  No se alteró su hardware porque no existe: la fuente es un archivo sintético.

## REAL CAMERA.UI

- El bundle local 0.3.0 se cargó mediante el helper de desarrollo que usa el
  extractor y el instalador de dependencias del servidor Camera.UI 2.3.0. El
  plugin arrancó con Node 24.21.0 y continuó activo luego de las muestras.
- Camera.UI reportó la cámara sintética conectada y el plugin mostró
  `homekitState: NOT_PUBLISHED`; no se creó ni anunció accesorio alguno.
- La lista de descubrimiento de Camera.UI mostró otros 10 dispositivos de red;
  ninguno fue adoptado, abierto, sondeado ni usado por HomeKit 4K. La única
  cámara empleada en pruebas fue la sintética de loopback identificada arriba.
- `probeStream` real terminó con `AVAILABLE`. La fuente se declaró H.264 y el
  probe informó H.264, perfil High y nivel 3.1, sin advertencias. La verdad de
  `ffprobe` para `h264-720p.mp4` es H.264 High, nivel 3.1, 1280×720, 30 fps,
  `yuv420p`, 5 s. Codec/perfil/nivel coinciden. El probe del SDK disponible al
  plugin no expuso ancho, alto ni fps en el resumen recibido; esos campos no se
  deben completar por inferencia.
- La interfaz real del Admin muestra grupos y campos de ajustes en español.
  Los selects presentan etiquetas legibles y descripciones para cada opción;
  sus valores internos (`DEFAULT`, `WEBRTC`, etc.) conservan compatibilidad con
  el código del plugin.
- El formulario ahora incluye el selector de idioma (`Idioma` o `Language`), Español por
  defecto y English. En Camera.UI real se guardó English y, tras deshabilitar y
  volver a habilitar el plugin, los grupos, campos, opciones y explicaciones de
  Video Engine aparecieron en inglés. Luego se guardó Español y se volvió a
  habilitar el plugin; el selector quedó en Español. La cobertura automatizada
  comprueba las etiquetas y explicaciones de ambos idiomas.
- La salida `video-diagnostics.json` y el Admin pueden guardar resúmenes
  correlacionados por `sessionId`, cámara, fuente y formato. Solo se guardan
  metadatos, contadores y hashes; no payloads, cuadros ni audio.

## REAL MEDIA

El Admin implementa una captura local, de video solamente, de hasta 2,5 s.
Solicita una URL RTSP con `video=true, audio=false`, omite configuración RTP de
audio y lee únicamente eventos de video RTP o cajas FMP4. Las sesiones se paran
en `finally`, y cada fuente admite una captura a la vez.

| Códec/fuente | Sonda Camera.UI | RTP real | FMP4 real | Pipeline | Clasificación |
| --- | --- | --- | --- | --- | --- |
| H.264, fixture 720p, loopback | Disponible; High / 3.1 | **Completado**: 1.579 paquetes en 2,5 s; PT 96; 76 marcadores; 76 timestamps RTP únicos; 1.825.412 bytes de payload | **Falló en dos intentos**: no se observó segmento init ni fragmento; el segundo se cerró con `TimeoutError: Operation deadline exceeded` durante la inicialización | Camera.UI → go2rtc → node-av; la sesión RTP es observable, pero la etapa de FMP4 no completó | `UNKNOWN_NOT_VERIFIED` |
| H.264, fixture 1080p | No probado en Camera.UI | No probado | No probado | No observado | `UNKNOWN_NOT_VERIFIED` |
| H.264, fixture 2K | No probado en Camera.UI | No probado | No probado | No observado | `UNKNOWN_NOT_VERIFIED` |
| HEVC, fixture 1080p | No probado en Camera.UI | No probado | No probado | No observado | `UNKNOWN_NOT_VERIFIED` |
| HEVC, fixture 2K | No probado en Camera.UI | No probado | No probado | No observado | `UNKNOWN_NOT_VERIFIED` |
| HEVC, fixture 4K | No probado en Camera.UI | No probado | No probado | No observado | `UNKNOWN_NOT_VERIFIED` |

Las dos capturas RTP completadas dieron el mismo conteo y digest de payload,
algo consistente con la repetición del fixture. Eso no prueba correspondencia
de access units ni passthrough. El SDK entrega paquetes de salida, pero la
prueba actual no los reconstruye contra las access units del archivo y tampoco
expone una traza que confirme ausencia de decoder/encoder. El diagnóstico
conserva la clasificación conservadora.

### Herramientas y archivos sintéticos

`scripts/media-lab/generate-fixtures.mjs` crea seis MP4 sintéticos de cinco
segundos, sin audio y con movimiento (`testsrc2`): H.264 720p/1080p/2K y HEVC
1080p/2K/4K. Se utilizó VideoToolbox. La ruta de FFmpeg y ffprobe se puede
indicar con las variables `HK4K_FFMPEG` y `HK4K_FFPROBE`; los archivos están en `.lab-fixtures/`,
ignorados por Git. Cada archivo fue inspeccionado con `ffprobe` (se puede
seleccionar otra ruta mediante `HK4K_FFPROBE`); detalles,
versiones, metadata y SHA-256 están en `docs/fixtures-manifest.json`.

Ground truth abreviada:

| Fixture | Codec/perfil/nivel reportado por ffprobe | Resolución/fps |
| --- | --- | --- |
| `h264-720p` | H.264 High 3.1 | 1280×720 / 30 |
| `h264-1080p` | H.264 High 4.0 | 1920×1080 / 30 |
| `h264-2k` | H.264 High 5.1 | 2560×1440 / 30 |
| `hevc-1080p` | HEVC Main, level idc 120 | 1920×1080 / 30 |
| `hevc-2k` | HEVC Main, level idc 150 | 2560×1440 / 30 |
| `hevc-4k` | HEVC Main, level idc 150 | 3840×2160 / 24 |

Los valores de level son lo que devolvió realmente este encoder; el manifiesto
no los corrige para que coincidan con la intención solicitada. SHA-256 sirve
para trazabilidad del archivo, nunca como evidencia de passthrough.

## HARNESS / SDP SINTÉTICO

Los fixtures SDP prueban extracción de metadata y política, no contienen
bitstreams. `SourceInspector` separa `DECLARED` de `PROBED` y descarta SDP/URL
sin procesar. `SourceSelector` deja explícita la selección y fallback.
`VideoPolicy` niega rutas no validadas. `NativePassthroughVerifier` requiere
evidencia por sesión: traza de procesamiento y comparación de access units
normalizadas.

La instrumentación real actual no expone operaciones de decoder, encoder, filtros
o bitstream filters. Por ello, el modo de procesamiento y la identidad de
access units siguen pendientes. Ninguna ruta convierte silenciosamente video.

## FUERA DE ALCANCE Y PENDIENTES

No se probaron H.264 1080p/2K ni HEVC en Camera.UI. FMP4 falló en dos intentos:
el segundo, correlacionado como `HK4K-MEDIA-d8e17c08-4424-4375-a76f-d69fee3feccd`,
registró `TimeoutError: Operation deadline exceeded`; Camera.UI/Go2RTC cerró la
conexión en ese momento. Esto confirma la secuencia temporal, pero no la causa
interna del timeout. No se realizó parsing de
Annex B/HVCC, reconstruction de RTP NAL/AU, parsing de samples `mdat`, matching
de hashes de access units, clasificación demostrada de passthrough/remux, ni
transcodificación controlada. No se midieron CPU o memoria. Esto impide cerrar
los criterios de Fase 3; un probe y paquetes RTP reales no equivalen a demostrar
passthrough.

La inspección previa de código Camera.UI/node-av indica que la sesión RTP produce
paquetes, mientras FMP4 prepara segmentos. Esa lectura de implementación no se
considera traza de procesamiento para una sesión específica.

### Idioma del Admin

El selector `Idioma` / `Language` ofrece `Español` y `English`, con Español como
predeterminado. Camera.UI guarda la selección; al reabrir el panel, el getter
`storageSchema` genera etiquetas, opciones y explicaciones en el idioma elegido.
El cambio entre inglés y español se observó en Camera.UI después de recargar el
plugin. Los datos JSON conservan nombres técnicos estables. La prueba
automatizada cubre las dos variantes.

### Requisito de pairing para una fase posterior (registrado, no implementado)

El usuario requiere que cada cámara tenga un QR independiente con presentación
visual tipo etiqueta HomeKit/MFi (incluida la casita amarilla) y un código manual
único, ambos auditados y regenerados cuando se quite el emparejamiento. El Admin
debe mostrar el estado vinculado/desvinculado en tiempo real. La acción de
desenlazar debe retirar el accesorio de Casa en el iPhone; si el usuario elimina
la cámara desde Casa, debe reaparecer con QR y código manual nuevos. Requiere
diseño y pruebas de identidad por cámara, regeneración, estado, reintentos y
limpieza antes de implementarse. No se generó QR, código de configuración, mDNS,
pairing ni accesorio durante esta validación.

### Requisito PTZ y seguimiento para una fase posterior (registrado, no implementado)

El usuario solicita soporte por cámara para unidades PTZ que Camera.UI realmente
exponga: control direccional tipo joystick; guardar hasta cinco zonas o
posiciones, elegir la posición predeterminada de retorno y volver a ella; y
seleccionar y persistir por cámara el seguimiento de personas, animales o
vehículos. También solicita un único control PTZ por cámara para habilitarlo o
deshabilitarlo desde Camera.UI y exponer su estado/acción por MQTT para Home
Assistant. Se debe confirmar en el diseño qué controla exactamente ese
interruptor (disponibilidad PTZ o seguimiento automático) y qué integración MQTT
existente debe publicarlo.

La implementación futura debe basarse en capacidades, comandos y eventos reales
del SDK/proveedor; no inferir PTZ por fabricante/modelo ni ejecutar detección
propia. Debe guardar límites y coordenadas de zona de forma validada por cámara,
respetar controles de Camera.UI, y probar persistencia, recuperación tras
desconexión, estados desconocidos y el flujo Camera.UI → MQTT → Home Assistant.
En esta Fase 3 no se enviaron comandos PTZ, no se crearon zonas, no se cambió
seguimiento y no se publicaron entidades MQTT/Home Assistant.

## Pruebas automatizadas

En esta revisión `pnpm check` pasó build, typecheck, lint y **54/54 tests**.
Cobertura V8: **93,89% líneas, 86,42% ramas, 89,97% funciones**. El bundle
Camera.UI protocol 2 se generó y `pnpm smoke:bundle` pasó. El smoke utiliza un
SDK inyectado: no representa un host o medio real. Los resultados del harness
no sustituyen los límites expuestos arriba.

Limpieza confirmada en el MacBook: Camera.UI mostró `Camera removed successfully`
para `HOMEKIT 4K LAB CAMERA`; el Admin final reportó `cameras: 0`,
`activeSessions: 0` y muestras vacías. El proceso temporal go2rtc se detuvo y no
hay listener TCP en `127.0.0.1:18554`. El respaldo previo se conserva con SHA-256
`512ba2b84a74766c729cd92456b3d0313a3cd36908fe0c8978c00439718e7605`.
