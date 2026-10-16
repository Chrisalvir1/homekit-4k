# Fase 3 — motor nativo de video

**Estado: validación parcial de medios reales.** Versión 0.3.0, rama
`phase/3-native-video-engine`, iniciada desde el estado aprobado de Fase 3.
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
  `127.0.0.1:18555`. No se instaló como servicio ni se agregó dependencia runtime
  al plugin. La configuración de loopback está en `.lab-server/` y se ignora.
- La copia previa de Camera.UI está preservada en
  `~/Documents/HomeKit4K-Lab-Backups/camera-ui-before-media-lab-20261016T000000/`.
  El archivo de respaldo no se modificó.
- Cámara sintética temporal: `HOMEKIT 4K LAB CAMERA`, ID
  `78186749-f087-45d3-88ac-bb027eeff09d`; source ID
  `4adec267-3273-4a12-8db1-1eecc1eb81d2`. Su RTSP es de loopback, sin audio.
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

## REAL MEDIA — matriz FMP4 / RTP y access units

La captura del Admin es video-only: `generateRTSPUrl({ video: true, audio:
false })`, RTP con solo el codec de video o FMP4 con `boxMode: true` y
`fragDuration: 1_000_000` (1 segundo, microsegundos según node-av). La muestra
observa hasta 5 segundos después del primer fragmento; las esperas separadas de
inicio/init/primer fragmento tienen límite de 15 segundos. El fin normal de esa
ventana ya no se confunde con un timeout. Init, fragmentos y samples se analizan
en memoria; el Admin y sus logs guardan únicamente contadores, metadata y hashes,
nunca payload multimedia.

### FMP4 confirmado en Camera.UI real

En el MacBook, Camera.UI Desktop 2.3.0 / SDK 1.4.0, se utilizó únicamente la
cámara sintética `HOMEKIT 4K LAB CAMERA`, ID
`78186749-f087-45d3-88ac-bb027eeff09d`, source ID
`4adec267-3273-4a12-8db1-1eecc1eb81d2`. Para cada resolución se cambió la URL
de esa única fuente al archivo local sintético de loopback; no se tocaron ni
sondearon las cámaras de la red. Las sesiones y sus resultados resumidos son:

| Formato | Session ID | Resultado observado |
| --- | --- | --- |
| RTP H.264 | `HK4K-MEDIA-4d42724f-ecfd-42a4-a080-ae2006f216ac` | 3.717 paquetes; 176 access units reconstruidas; 0 incompletas; 0 paquetes perdidos. |
| FMP4 H.264 | `HK4K-MEDIA-13931b44-659b-4ca7-8d92-7dce3bdd97bf` | 6 fragmentos; parser encontró pista 1, `avc1`, timescale 90.000; 180 samples / 4.351.508 bytes de sample data. Stop exitoso. |

Las capturas adicionales de la misma matriz se identifican así:

| Fuente sintética | RTP | FMP4 |
| --- | --- | --- |
| H.264 1080p | `HK4K-MEDIA-b806e581-ba35-4f76-82f3-2d003b0b8008`: 3.707 paquetes, 170 AU completas, 1 incompleta, 0 pérdidas | `HK4K-MEDIA-da117d60-5862-415a-a139-de11915727bb`: 5 fragmentos, `avc1`, timescale 90.000; 150 samples / 3.780.400 bytes; 150 AU coincidentes entre sesiones |
| H.264 2K | `HK4K-MEDIA-4c1abe33-a0f3-489d-8f40-4da253e35c15`: 3.673 paquetes, 168 AU completas, 0 incompletas, 0 pérdidas | `HK4K-MEDIA-7d53b307-e5e6-49a7-a139-613f88488a02`: 6 fragmentos, `avc1`, timescale 90.000; 180 samples / 4.511.216 bytes; 150 AU coincidentes entre sesiones |
| HEVC 1080p | `HK4K-MEDIA-819507a8-ed4f-48ce-9bef-55784dc33953`: 3.124 paquetes RTP; el adaptador actual no reconstruye AU HEVC | `HK4K-MEDIA-11baa66a-5adf-4089-9cd7-3c01e70a1065`: 6 fragmentos, `hvc1`, timescale 90.000; 180 samples / 3.801.294 bytes |
| HEVC 2K | `HK4K-MEDIA-1fa66658-7a2b-4d77-b43f-8bd624a428e3`: 3.119 paquetes RTP; el adaptador actual no reconstruye AU HEVC | `HK4K-MEDIA-734489eb-961a-40d9-a3e4-91734926cf48`: 6 fragmentos, `hvc1`, timescale 90.000; 180 samples / 3.813.466 bytes |
| HEVC 4K | `HK4K-MEDIA-6a71654d-bf74-448b-bf4f-e46c9ec5745b`: 3.049 paquetes RTP; el adaptador actual no reconstruye AU HEVC | `HK4K-MEDIA-b993120d-b9ba-482e-85cf-73c18c3bf13a`: 6 fragmentos, `hvc1`, timescale 90.000; 144 samples / 3.879.345 bytes |

Etapas de la captura FMP4 (UTC): create 0 ms; `START_STREAM` 399 ms;
`WAIT_INIT_SEGMENT` 99 ms; `WAIT_FIRST_FRAGMENT` 994 ms;
`CAPTURE_FRAGMENTS` 5.002 ms; `STOP_SESSION` 29 ms. Todas completaron.
`startStream` ya había resuelto antes del init segment. El parser encontró
`ftyp`/`moov`, identificó la pista de video y codec configuration; para cada
fragmento examinó `moof`/`mdat`, `tfhd`, `tfdt` y `trun`, validó los offsets y
extrajo los samples en memoria. No se guardaron archivos de medio.

La comparación normalizada entre las capturas RTP y FMP4 correlacionó 150
access units: 176 del lado RTP y 180 samples FMP4. La comparación usa hashes
SHA-256 de samples normalizados como AVCC y conserva solo digests agregados y
conteos. Los períodos de observación fueron sesiones separadas, por eso no se
espera igualdad de toda la secuencia.

| Códec / resolución del fixture | Probe Camera.UI | RTP | Comparación AU | FMP4 | Evidencia decoder/encoder | Clasificación |
| --- | --- | --- | --- | --- | --- | --- |
| H.264 1280×720 / 30 fps | `AVAILABLE`, H.264; dimensiones/fps provienen solo de ffprobe del fixture | **REAL CAMERA.UI**: 3.717 paquetes; 176 AU, 0 incompletas, 0 pérdidas | 150 coincidencias RTP↔FMP4 entre sesiones; no compara con el archivo fuente | 6 fragmentos `avc1`, 180 samples | Traza por sesión: no expuesta. Inspección estática: ruta del mismo codec evita transcode | `UNKNOWN_NOT_VERIFIED` |
| H.264 1920×1080 / 30 fps | `AVAILABLE`, H.264; dimensiones/fps provienen solo de ffprobe del fixture | 3.707 paquetes; 170 AU, 1 incompleta, 0 pérdidas | 150 coincidencias RTP↔FMP4 entre sesiones; no compara con el archivo fuente | 5 fragmentos `avc1`, 150 samples | Traza por sesión: no expuesta. Inspección estática: ruta del mismo codec evita transcode | `UNKNOWN_NOT_VERIFIED` |
| H.264 2560×1440 / 30 fps | `AVAILABLE`, H.264; dimensiones/fps provienen solo de ffprobe del fixture | 3.673 paquetes; 168 AU, 0 incompletas, 0 pérdidas | 150 coincidencias RTP↔FMP4 entre sesiones; no compara con el archivo fuente | 6 fragmentos `avc1`, 180 samples | Traza por sesión: no expuesta. Inspección estática: ruta del mismo codec evita transcode | `UNKNOWN_NOT_VERIFIED` |
| HEVC 1920×1080 / 30 fps | `AVAILABLE`, HEVC; dimensiones/fps provienen solo de ffprobe del fixture | 3.124 paquetes; aún sin parser de AU HEVC | No calculada | 6 fragmentos `hvc1`, 180 samples | Traza por sesión: no expuesta. Inspección estática: ruta del mismo codec evita transcode | `UNKNOWN_NOT_VERIFIED` |
| HEVC 2560×1440 / 30 fps | `AVAILABLE`, HEVC; dimensiones/fps provienen solo de ffprobe del fixture | 3.119 paquetes; aún sin parser de AU HEVC | No calculada | 6 fragmentos `hvc1`, 180 samples | Traza por sesión: no expuesta. Inspección estática: ruta del mismo codec evita transcode | `UNKNOWN_NOT_VERIFIED` |
| HEVC 3840×2160 / 24 fps | `AVAILABLE`, HEVC; dimensiones/fps provienen solo de ffprobe del fixture | 3.049 paquetes; aún sin parser de AU HEVC | No calculada | 6 fragmentos `hvc1`, 144 samples | Traza por sesión: no expuesta. Inspección estática: ruta del mismo codec evita transcode | `UNKNOWN_NOT_VERIFIED` |

La intersección H.264 de access units RTP/FMP4 demuestra que las dos salidas
de sesiones separadas contienen algunas muestras comprimidas idénticas. Por sí
sola no las compara con las access units fuente de cada archivo ni excluye un
decoder/encoder compartido. Camera.UI tampoco expone la traza de procesamiento
por sesión necesaria para distinguir passthrough de remux/repacketización. En
HEVC solo se contó el RTP y se analizaron las muestras `hvc1` de FMP4; no se
calculó equivalencia de access units. Las seis parejas terminaron en el host,
pero no prueban rendimiento de cámaras físicas ni una ruta final de HomeKit.
Por eso todas mantienen `UNKNOWN_NOT_VERIFIED`.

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

La implementación real de Camera.UI/node-av fue inspeccionada antes de los
cambios. `Fmp4Session.startStream()` construye `FMP4Stream`, resuelve tras el
`start()` de node-av y no espera al init segment. El init se resuelve mediante
un `ReplaySubject(1)` al recibirse `ftyp` y `moov`. `streamBoxes()` crea su
suscripción al empezar la iteración y consume un `Subject` con cola limitada;
por ello HomeKit 4K ahora inicia la iteración inmediatamente y antes de esperar
que termine `startStream()`. El host configura `boxMode` explícitamente: el
default de node-av es `false`, que impide que su callback incluya `info.boxes`
necesarias para formar init/fragmentos. node-av agrupa `moof`+`mdat` antes de
emitir un fragmento. Con `audio=false`, no se añade codec de audio; el pipeline
de node-av permite video-only. Su soporte de codec igual al de entrada evita el
camino de transcodificación en la implementación inspeccionada, pero eso es
evidencia estática del código, no traza por sesión.

Intentos tempranos fallaron antes de corregir `boxMode` y el momento de
suscripción. Una prueba transitoria alcanzó init y primer fragmento; su
`Operation deadline exceeded` apareció al cerrar la ventana finita mientras se
esperaba otro fragmento. Después se corrigió el fin normal de la ventana, y las
seis combinaciones de la matriz completaron con segmentos y parada de sesión.
Ese timeout temprano no es el resultado de las capturas finales.

## FUERA DE ALCANCE Y PENDIENTES

La matriz sintética completa se ejecutó en Camera.UI real. RTP H.264 reconstruye
NAL simple, STAP-A y FU-A, detecta secuencias incompletas y calcula digests AU;
el contador HEVC solo cuenta paquetes. FMP4 identifica codec-entry y samples
para `avc1` y `hvc1`. Falta comparar cada salida contra access units obtenidas
directamente del fixture, capturar una traza de decoder/encoder/remux por
sesión, añadir reconstrucción de access units HEVC y clasificar remux frente a
passthrough. Tampoco se ha medido transcodificación controlada. Esos puntos
impiden cerrar aún Fase 3.

### Transcodificación controlada en harness (16 de octubre de 2026)

`pnpm test:media` usa explícitamente el FFmpeg incluido en Camera.UI 2.3.0 para
generar una fuente sintética H.264 1920×1080/30 y reencodificarla a 1280×720/30.
El harness comparó hashes SHA-256 de paquetes de video: 90 paquetes de entrada,
90 de salida, 0 hashes coincidentes y digests de secuencia distintos.
Al suministrar al `NativePassthroughVerifier` la comparación junto con evidencia
`ENCODER`, el resultado fue `VIDEO_TRANSCODING`. Los archivos temporales se
crearon bajo `.lab-artifacts/` (ignorado por Git) y se eliminaron al terminar.

Esto demuestra que la prueba sintética detecta un reencode controlado y valida
esa clasificación del verificador. **No** demuestra qué procesamiento realizó
Camera.UI en ninguna sesión, ni sustituye la comparación entrada/salida de la
matriz real; esas rutas conservan `UNKNOWN_NOT_VERIFIED`.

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

`pnpm check` pasó build, typecheck, lint y **58/58 tests**. Cobertura V8:
**91,78% líneas, 82,06% ramas y 90,86% funciones**. El bundle Camera.UI
protocol 2 se generó (0,58 MB) y `pnpm smoke:bundle` pasó. El smoke utiliza un
SDK inyectado: no representa un host o medio real. Los resultados del harness
no sustituyen los límites expuestos arriba.

Al terminar, Camera.UI mostró `Camera removed successfully` para la única
cámara adoptada de prueba y el panel del plugin mostró `No cameras available`.
Cada sesión FMP4 registró `STOP_SESSION: COMPLETE`; se detuvieron el go2rtc y
FFmpeg temporales, se borraron los fixtures/configuración ignorados y el enlace
temporal de `/tmp`, y `lsof` confirmó que no queda listener en
`127.0.0.1:18555`. El go2rtc que pertenece al host Camera.UI siguió intacto.
El respaldo previo se conserva con SHA-256
`512ba2b84a74766c729cd92456b3d0313a3cd36908fe0c8978c00439718e7605`.
