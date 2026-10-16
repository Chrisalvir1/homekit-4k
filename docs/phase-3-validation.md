# Fase 3 — motor nativo de video

**Versión:** 0.3.0

**Rama:** `phase/3-native-video-engine`

**Estado:** **COMPLETADA EN EL LABORATORIO LOCAL.** La matriz 3E pasó la
verificación de procedencia para las 12 rutas; no implica passthrough, audio ni
compatibilidad con Apple Home.
**Fecha de la validación:** 16 de octubre de 2026.

## Validación nueva 3E contra Camera.UI real

**HECHO COMPROBADO:** Se instaló y activó el bundle local 0.3.0 en Camera.UI
Desktop 2.3.0 del MacBook de desarrollo. Se ejecutaron seis fixtures sintéticos
locales, solo video, por RTP y FMP4. El verificador aceptó **12/12 rutas** con
procedencia `VERIFIED` y clasificación `REMUX_REPACKETIZATION`. La máquina de
evidencia completa, que conserva cada intento aprobado y no aprobado, es
[`phase-3-evidence.json`](phase-3-evidence.json).

**Identidad de la ejecución:** commit del manifiesto
`203cdde9574004cb035a4f9fa604d1d68c355c74`; SHA-256 del manifiesto
`8ec82f51093aaca602ac750d264ee43d8424526b4c688a77e087d08d7a78c011`; Git blob
`aef3cd2bbd0890696335fda08eaa54148230df20`. El `runId` de la matriz corregida
es `HK4K-PHASE3E-20261016T185345868-33bf0fd1-413c-4f5d-9dc5-a9f30eed0c18`.
También se conserva el intento del bundle inicial bajo
`HK4K-PHASE3E-20261016T184427109-bcc1ef83-18cd-4b73-8224-86959ba60cf5`.

| Fixture | SHA-256 del MP4 | `sourceSequenceDigest` | RTP | FMP4 |
| --- | --- | --- | --- | --- |
| H.264 720p | `c1fa01d94e334f4bd047fadc1d6789fd67bc6556e7d7e714e03545356b16d8c5` | `f608c1ad8ec107ef50d7da8d5e24c5241416ae4f4195f90dea9e4eb6b5769bcc` | PASS | PASS (reintento) |
| H.264 1080p | `b20d1da4d592cd6e78b9c66d9523d78353e13d13d6175ed452bd365248f27385` | `54ded1cd82b4f7e89e2b3d03794c1ffe4f15d52e26e5ca9349d7fac7ec0546dd` | PASS | PASS |
| H.264 2K | `4568f0b90ce394b096cd30bb3c4bd5bbc2ce2e7c0a5f4a72e113df203bd50977` | `1e396771c65880385520cba9d3aa284062460aeca160ad2221901800f38afb57` | PASS | PASS |
| HEVC 1080p | `ba070de879e7d693cfbba73c1fda12beaefa6fcb4bbab3f467ab9a4fbc9eb7ff` | `2bf5efdc418e2d3fed3a561ecde76ba8eb78c4ad58f07ff25675830f535fd5b9` | PASS | PASS |
| HEVC 2K | `8d1723d54372de2e12c085b4d4723928839f6304480a567a8da3d1fe88a44711` | `cb4d60fe1bfe5814870cd8ad25b12427a125bbb1f71c1039356ad54770fa1dbf` | PASS | PASS |
| HEVC 4K | `2e6641446232cd975cd056d23953bcbb8522eb626bea89a0f89ba83381fc7d06` | `bf9bff251db2ace41168bd1653951575eeb786a76ba39df199162d490b2d3b84` | PASS | PASS |

La evidencia JSON registra por intento `runId`, `attemptId`, `sessionId` cuando
existió una sesión, SHA del fixture, SHA/blob del manifiesto, digest de origen y
salida, tipo de salida RTP/FMP4, etapa, estado y clasificación. La captura de
H.264 720p FMP4 que quedó `UNKNOWN` es distinta del reintento aprobado y se
conserva íntegra.

**Intentos no aprobados que se conservaron:**

- El preflight inicial de H.264 720p RTP terminó `FAIL` con
  `FIXTURE_MANIFEST_MISSING`; ese build del plugin no llevaba el manifiesto
  canónico, por lo que no llegó a crear `sessionId`. Su MP4 y manifiesto se
  reconstruyeron después mediante coincidencia con los artefactos retenidos;
  la reconstrucción está marcada explícitamente como post hoc, no como prueba
  contemporánea de esa sesión.
- La primera captura H.264 720p FMP4 tuvo `status=COMPLETE`, pero `result=UNKNOWN`:
  150 AU de origen y salida, cero AU coincidentes en una ventana continua, sin
  keyframe alineado, cero pérdidas y cero AU incompletas. No se atribuye una
  causa interna. El reintento posterior alcanzó la evidencia requerida y pasó;
  ambos intentos permanecen en el JSON.

**Verificación:** `pnpm verify:phase3-evidence` informó 14 intentos, 12 `PASS`,
1 `FAIL`, 1 `UNKNOWN` y 12/12 rutas seleccionadas. No se filtraron los resultados
negativos. La clasificación exitosa significa que se observó el mismo
contenido VCL normalizado en la ventana fuente→salida RTP/FMP4; Camera.UI no
expuso una traza interna de packet-copy, por lo que `VERIFIED_PASSTHROUGH` sigue
sin demostrarse.

**Pruebas automatizadas:** `pnpm check` pasó build, typecheck, lint y 98/98
pruebas. Cobertura: 90,63 % líneas, 77,99 % ramas y 92,31 % funciones.
`pnpm test:media` pasó con el FFmpeg incluido en Camera.UI (90 AU de entrada,
90 de salida, cero coincidencias y clasificación `VIDEO_TRANSCODING`). La
primera invocación sin ese directorio en `PATH` falló antes de ejecutar FFmpeg
con `ENOENT`; no modificó fixtures de evidencia. `pnpm bundle:camera-ui` pasó y
generó un bundle de 0,61 MB; el CLI señaló que falta `logo.png`, que es
opcional. `pnpm smoke:bundle` pasó con protocolo 2 y fixture de SDK simulado;
ese smoke no sustituye la matriz real de Camera.UI.

**Límites:** Solo se validó video sintético, sin audio, con la cámara de
laboratorio y rutas RTP/FMP4 capturadas. No se demostró passthrough interno,
transcodificación de Camera.UI, reproducción en Apple Home, audio, HKSV,
streaming sostenido, carga de producción ni funcionamiento con cámaras físicas.
Fase 4, pairing, QR, publicación HAP, npm y release permanecen sin iniciar.

## Dictamen de auditoría y evidencia histórica

La auditoría posterior encontró que los digests de origen registrados por las
12 capturas finales no coinciden con los digests del manifiesto versionado. Los
fixtures temporales y su manifiesto local ya se habían eliminado, por lo que no
se puede establecer retrospectivamente qué MP4 exacto produjo cada sesión.
Estas capturas se conservan como **HISTORICAL / TRACEABILITY NOT PROVEN** y no
cuentan para el cierre. Los 30 intentos históricos se resumen en
[`phase-3-evidence-history.json`](phase-3-evidence-history.json); incluyen 27
clasificaciones `REMUX_REPACKETIZATION` y tres `UNKNOWN_NOT_VERIFIED`. No se
reescribieron sus logs ni se sustituyeron sus digests.

En ese punto de la auditoría, la matriz repetida requería procedencia verificada
por captura: hash del MP4, digest de origen, hash y Git blob del manifiesto,
commit base, `runId`, `attemptId` y `sessionId`. La matriz repetida se completó
con esos datos; los resultados que siguen en esta sección continúan siendo solo
el registro histórico previo.

### Determinismo de los fixtures

Se generaron dos veces un fixture H.264 720p y uno HEVC 1080p con FFmpeg
8.1-Jellyfin y VideoToolbox. En ambos, el SHA-256 del MP4 cambió entre las dos
generaciones, mientras el `sourceSequenceDigest` se mantuvo idéntico. Por tanto,
el contenedor **no es determinista byte a byte** en este entorno, pero el
bitstream VCL extraído sí fue determinista en las dos parejas medidas. El
manifiesto versionado registra el SHA exacto de cada archivo que se utilizará;
cada ejecución vuelve a comprobar ese SHA antes de abrir RTP/FMP4.

Esta observación de dos generaciones no demuestra reproducibilidad universal.
La matriz 3E que se documenta al inicio de este informe usó el MP4 exacto, el
digest de origen y la receta registrada en el commit del manifiesto.

Esta fase prueba el recorrido de video de Camera.UI con archivos sintéticos
locales. No inicia Fase 4, no publica accesorios ni establece compatibilidad
con HomeKit. Solo se trabajó en el MacBook de desarrollo. La Mac mini M4 y sus
cámaras de producción no se tocaron.

## Entorno real y alcance

- Camera.UI Desktop 2.3.0, arm64; SDK efectivo 1.4.0; Electron 44.4.5 y Node
  24.21.0 en el host de plugins.
- Herramientas de desarrollo: Node 24.19.0 y pnpm 11.25.0.
- FFmpeg 8.1-Jellyfin, incluido con Camera.UI. Generó fixtures sin audio y con
  movimiento para H.264 720p/1080p/2K y HEVC 1080p/2K/4K.
- El servidor temporal go2rtc 1.9.14-CUI usa loopback local. No es un servicio
  permanente ni una dependencia del plugin.
- Solo se asignó la cámara sintética `HOMEKIT 4K LAB CAMERA`; su única fuente se
  reconfiguró entre los seis fixtures locales. La cámara no representa hardware
  físico. No se usaron ni se sondearon otras fuentes.
- El backup previo de Camera.UI se conserva intacto en
  `~/Documents/HomeKit4K-Lab-Backups/camera-ui-before-media-lab-20261016T000000/`.

La captura del Admin solicita video sin audio al SDK de Camera.UI. RTP y FMP4
son capturas separadas, correlacionadas cada una con su propio `sessionId` y el
mismo `fixtureId`; no se comparan paquetes RTP byte a byte ni se mezclan
sesiones. La ventana de observación es de cinco segundos. FMP4 produjo cinco
fragmentos en cada captura; las etapas de inicio, init segment, primer
fragmento, captura y `STOP_SESSION` terminaron correctamente.

## Clases de evidencia

| Clase | Evidencia y límite |
| --- | --- |
| **REAL SOURCE BITSTREAM** | El extractor del proyecto leyó directamente el MP4 original, verificó su SHA-256 contra el manifiesto y obtuvo access units, tiempos, keyframes, NAL types y digests normalizados. No se guardan payloads en diagnósticos. |
| **REAL CAMERA.UI RTP** | Sesiones reales del SDK en Camera.UI con la fuente sintética de loopback; H.264 y HEVC se reconstruyeron desde paquetes RTP y luego se compararon con el fixture. |
| **REAL CAMERA.UI FMP4** | Sesiones reales del SDK; el parser identificó `avc1` o `hvc1`, reconstruyó samples de los fragmentos y los comparó con el fixture. |
| **PROCESSING TRACE** | Camera.UI no expuso una traza interna correlacionada de decoder, encoder, bitstream filter o packet-copy. El estado es `NOT_EXPOSED`. |
| **HARNESS** | Pruebas automatizadas cubren casos de extracción, ensamblado, coincidencias, falsos positivos y reencode controlado. No sustituyen la matriz en Camera.UI real. |

El extractor omite AUD y parameter sets del digest de VCL y normaliza los
prefijos de NAL; no altera el contenido VCL. La comparación busca la secuencia
contigua ordenada más larga, pues el loop puede empezar en otro punto del
fixture. El criterio positivo exige al menos 30 AU consecutivas, al menos un
segundo, un keyframe alineado, al menos dos digests distintos y cero AU
incompletas, pérdidas RTP o digests de salida ausentes del fixture.

`matchedAuCount` es el largo de esa ventana contigua; `unmatchedAuCount` es el
número de AU de salida fuera de dicha ventana, aunque alguna pueda aparecer en
otro lugar del fixture. `mismatchedAuCount` cuenta AU de salida cuyo digest no
aparece en ninguna parte del fixture. Por eso, por ejemplo, FMP4 puede mostrar
30 AU fuera de la ventana más larga y cero AU distintas del fixture. Los
porcentajes no se interpretan como estimación de compatibilidad.

## Resultado histórico de las doce capturas — no aceptado para cierre

Cada fila corresponde a la última captura completada en Camera.UI para esa
combinación. `RTP salida/ventana` muestra las AU reconstruidas y la ventana
contigua coincidente; `FMP4 samples/ventana` muestra los samples extraídos y la
ventana equivalente. Todas las capturas tuvieron keyframe alineado, cero AU
VCL distintas del fixture, cero pérdidas y cero AU incompletas.

| Códec y resolución | Fuente AU | RTP salida / ventana | FMP4 samples / ventana | FMP4 sample entry | Trace | Clasificación observada |
| --- | ---: | --- | --- | --- | --- | --- |
| H.264 1280×720, 30 fps | 150 | 150 / 150 (5.0 s; 1.000) | 150 / 120 (4.0 s; 0.800) | `avc1` | `NOT_EXPOSED` | `REMUX_REPACKETIZATION` |
| H.264 1920×1080, 30 fps | 150 | 151 / 150 (5.0 s; 0.993377) | 150 / 120 (4.0 s; 0.800) | `avc1` | `NOT_EXPOSED` | `REMUX_REPACKETIZATION` |
| H.264 2560×1440, 30 fps | 150 | 147 / 147 (4.9 s; 0.980) | 150 / 120 (4.0 s; 0.800) | `avc1` | `NOT_EXPOSED` | `REMUX_REPACKETIZATION` |
| HEVC 1920×1080, 30 fps | 150 | 150 / 150 (5.0 s; 1.000) | 150 / 120 (4.0 s; 0.800) | `hvc1` | `NOT_EXPOSED` | `REMUX_REPACKETIZATION` |
| HEVC 2560×1440, 30 fps | 150 | 150 / 150 (5.0 s; 1.000) | 150 / 120 (4.0 s; 0.800) | `hvc1` | `NOT_EXPOSED` | `REMUX_REPACKETIZATION` |
| HEVC 3840×2160, 24 fps | 120 | 121 / 120 (5.0 s; 0.991736) | 120 / 96 (4.0 s; 0.800) | `hvc1` | `NOT_EXPOSED` | `REMUX_REPACKETIZATION` |

H.264 1080p RTP y HEVC 4K RTP entregaron una AU más que las unidades de origen;
esa AU adicional también aparece en el fixture, no produjo mismatch y no impidió
la ventana coincidente. En FMP4, 30 samples quedan fuera de la ventana más larga
en las cinco pruebas de 1080p/2K y 24 en HEVC 4K; las 96 AU de la ventana 4K
cubren cuatro segundos a 24 fps.

### HEVC RTP observado

El Admin de Camera.UI registró para HEVC 2K 2.760 paquetes, 150 AU completas,
cero pérdidas y cero incompletas. Los paquetes observados fueron cinco
Aggregation Packets (NAL type 48) y 2.755 Fragmentation Units (NAL type 49);
no se observó Single NAL en esa captura. La prueba unitaria también cubre
Single NAL, AP y FU, además de secuencias discontinuas y fragmentos incompletos.
No se afirma que Camera.UI usara esos tres tipos en todas las resoluciones.

### Interpretación

**HECHO COMPROBADO:** cada ventana descrita conserva el contenido VCL
comprimido del fixture según digests normalizados. Camera.UI entregó ese
contenido mediante RTP o samples FMP4 (`avc1`/`hvc1`), y completó el cierre de
cada sesión observada.

**CLASIFICACIÓN DE LA VENTANA:** `REMUX_REPACKETIZATION`. La salida mantiene
access units comprimidas del fixture; cambia su envoltura/paquetización. Esta
clasificación está basada en comparación directa origen→salida y no en codec,
resolución, CPU ni reproducción.

**PENDIENTE DE DEMOSTRAR:** `VERIFIED_PASSTHROUGH`. Falta una traza por sesión
que confirme packet-copy. La identidad de las AU no sustituye esa traza.

**LÍMITE:** esta prueba demuestra preservación de las AU observadas, no el
comportamiento de cada frame de una transmisión indefinida, rendimiento con
cámaras físicas, audio, HKSV ni compatibilidad de una ruta HomeKit con Apple
Home.

## Harness de transcodificación controlada

`pnpm test:media` genera por separado una fuente sintética H.264 1080p y una
salida reencodificada 720p. El comparador registra 90 unidades de entrada, 90
de salida y cero digests coincidentes; la evidencia de encoder controlado da
`VIDEO_TRANSCODING`. Esto valida que el harness distingue un reencode; no prueba
que Camera.UI haya transcodificado la matriz real.

## Diagnósticos y Admin

El Admin muestra el resumen bilingüe por captura, el estado de cada trabajo y
las métricas de fuente/salida. `video-diagnostics.json` conserva
`fixtureId`/`sessionId`, formato, codec, contadores, ventana de coincidencia,
digests agregados, `processingTraceState`, clasificación y motivo. No incluye
RTSP URL, muestras, frames, audio ni hashes por AU. Los logs estructurados
correlacionan la sesión y registran etapas y duración; los paquetes HEVC se
agrupan por Single/AP/FU.

La clasificación de video de esta sección es independiente de audio. No se
implementaron Opus, AAC, PCMA/G.711, remuestreo, timestamps de audio, SRTP,
talkback ni HKSV.

## Automatización y artefactos

Las pruebas mantienen cobertura de extracción de H.264/HEVC, normalización
AVCC/HVCC y Annex B, reconstrucción RTP H.264/HEVC (single, STAP-A/AP y FU),
gaps, pérdidas, frames incompletos, offsets de secuencia, duplicados,
reordenamiento, overlaps cortos, digests ausentes, keyframe y duración mínima.
Los archivos bajo `.lab-artifacts/` y `.lab-server/` son temporales e ignorados
por Git; los videos fuente no se versionan. El manifiesto
[`fixtures-manifest.json`](fixtures-manifest.json) documenta los seis fixtures.
Los seis MP4 exactos se conservaron localmente en
`.lab-artifacts/fixtures/` para que el verificador pueda revalidar sus bytes y
digests. No se incluyen en Git ni en el bundle. Tras la prueba se borraron la
configuración del servidor, las copias duplicadas y el archivo scratch. El
colector conserva todos los intentos de cada `runId` proporcionado y no escribe
rutas absolutas ni payloads.

Los comandos de la evidencia controlada son:

```sh
pnpm test:fixture-determinism
pnpm collect:phase3-evidence -- --log <plugin.log> --run-id <runId>
pnpm verify:phase3-evidence
```

El verificador confirma que el manifiesto está en `manifestCommit`, que cada
MP4 presente coincide con su SHA del manifiesto, que su digest de origen
coincide, que los IDs no se duplican y que las 12 filas RTP/FMP4 apuntan a
intentos `PASS` con los criterios fijos. Si el laboratorio no logra completar
las 12 filas, la verificación falla y el informe permanece reabierto.

### Validación automatizada anterior a esta auditoría — histórica

Los resultados siguientes pertenecen al commit previo a Fase 3E. No sustituyen
las pruebas de esta auditoría ni demuestran la matriz reproducible nueva.

| Comando | Resultado |
| --- | --- |
| `pnpm check` | PASS: build, typecheck, lint y **81/81 pruebas** |
| `pnpm test:coverage` | PASS: **89.87% líneas, 78.63% ramas, 92.12% funciones** |
| `pnpm test:media` | PASS: 90 AU de entrada, 90 de salida, cero hashes coincidentes; harness reporta `VIDEO_TRANSCODING` con traza `ENCODER` |
| `pnpm bundle:camera-ui` | PASS: bundle oficial, protocolo 2, aproximadamente 0.59 MB |
| `pnpm smoke:bundle` | PASS: carga aislada con SDK real y host simulado; no sustituye Camera.UI real |
| `git diff --check` | PASS |

El bundle informa que falta el logo opcional `logo.png`; esto no afecta el
build, la carga, el Admin ni el bundle.

## Requisitos futuros registrados; no implementados

- Por cámara, QR independiente con diseño visual de etiqueta HomeKit/MFi,
  código manual distinto y estado de emparejamiento en tiempo real. Desenlazar
  debe quitar el accesorio de Casa; una eliminación desde Casa debe rotar los
  códigos. Requiere prueba formal de identidad, rotación y estado antes de
  implementarse.
- Para cámaras PTZ que Camera.UI exponga realmente: control direccional, hasta
  cinco posiciones guardadas y retorno elegido, selección por cámara de
  seguimiento de personas/animales/vehículos y control desde Camera.UI/MQTT para
  Home Assistant. Antes hay que concretar qué controla el interruptor y validar
  las capacidades reales del SDK/proveedor. Esta fase no ejecutó movimiento ni
  detección.

Estos requisitos no cambian la frontera de esta fase: no se publicaron servicios
HAP, pairing, QR/PIN, mDNS, MQTT ni accesorios. Fase 4 permanece sin iniciar.

## Limpieza de la ejecución anterior — histórica

**Limpieza completada en Camera.UI real del MacBook:** se retiró desde el Admin
la única cámara adoptada `HOMEKIT 4K LAB CAMERA`; el host mostró
`Camera removed successfully` y ya no aparece ninguna cámara adoptada. Las
cámaras en estado `DISCOVERED` se dejaron intactas. El plugin HOMEKIT 4K siguió
habilitado en v0.3.0; al abrir su Admin se mostró `No cameras available` y la
navegación siguió respondiendo. Antes de retirar la cámara, el Admin mostraba
`activeSessions=0`; todas las 12 sesiones de captura habían terminado con
`STOP_SESSION COMPLETE`.

Se detuvo solo el proceso go2rtc temporal cuyo argumento apuntaba a
`.lab-artifacts/go2rtc.yaml` (PID 7669 en la comprobación final). Después no
quedó listener en `127.0.0.1:18555`. El go2rtc propio de Camera.UI (PID 19110,
configuración del host) permaneció activo. No quedaron procesos FFmpeg del
laboratorio. Se eliminaron `.lab-artifacts/`; `.lab-server/` no existía. El
backup previo de Camera.UI se conservó intacto. Camera.UI permaneció abierto y
estable. La limpieza de la ejecución actual se documenta en la sección
siguiente.

No se tocó la Mac mini M4, no se publicó ni emparejó ningún accesorio, no se
inició Fase 4 y no se creó release, tag, PR ni publicación npm.

## Limpieza de la matriz 3E

**COMPROBADO EN CAMERA.UI REAL:** se retiró desde la pantalla de cámara
únicamente `HOMEKIT 4K LAB CAMERA`; Camera.UI confirmó “Camera removed
successfully” y la lista de cámaras adoptadas quedó vacía. Las cámaras reales
que aparecían como `DISCOVERED` se dejaron intactas. HOMEKIT 4K permaneció
habilitado en v0.3.0; su Admin real mostró `emptyState: No cameras assigned`,
`cameras: 0`, `activeSessions: 0`, `CÁMARAS: []` y `SESIONES: []`. Las 13
sesiones creadas terminaron con `STOP_SESSION COMPLETE`; el preflight fallido
no creó sesión. El host continuó respondiendo.

**LIMPIEZA DEL LABORATORIO:** se detuvo solo el go2rtc temporal de esta matriz
(PID 52730). Después no hubo listener en los puertos loopback 18555/18584 ni
procesos FFmpeg del laboratorio. Se eliminaron la configuración temporal de
go2rtc, la copia de MP4 en `/tmp/homekit4k-lab-fixtures` y el archivo scratch de
preflight. Se conservaron los seis MP4 canónicos locales en
`.lab-artifacts/fixtures/` para que `verify:phase3-evidence` pueda comprobar
de nuevo sus bytes y digests; están ignorados por Git y no se empaquetan. El
go2rtc propio de Camera.UI (PID 19110, configuración del host) se dejó activo.
No se modificó la Mac mini M4, las cámaras reales, pairing, publicación HAP,
Fase 4, npm, releases, PRs ni `main`.
