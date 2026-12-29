# Diagnóstico de Camera.UI y publicación de betas

## Punto de partida

Referencia de esta guía: `v0.8.4-beta.9`, commit `3a6653a`. La versión instalada en producción debe comprobarse en cada auditoría.

- Worktree de betas: `/Users/chrisalvir/.codex/worktrees/v0.8.3-hksv3-cmaf/homekit-4k`.
- Rama de trabajo: `feat/v0.8.4-beta.1`.
- Checkout estable: `/Users/chrisalvir/Desktop/GITHUB PROJECT/HOMEKIT 4K PLUGIN CUI`, rama `main`. Mantener estable en 0.8.3 hasta validar 0.8.4 en producción y recibir confirmación para fusionar y promover a `latest`.
- Producción: `gecko@192.168.110.62`, SSH con contraseña interactiva. Para scripts por SSH, enviar el archivo por entrada estándar evita problemas con comillas.
- Logs: `/Users/gecko/Library/Application Support/camera.ui/camera.ui/volume/camera.ui.log*`.
- Estado HAP: `/Users/gecko/Library/Application Support/camera.ui/camera.ui/volume/plugins/storage/@chrisalvir1/camera-ui-homekit-4k/hap/`. Preservar identidades, claves y emparejamientos.

Antes de trabajar, verificar `git status --short --branch`, `git worktree list` y `git log -4 --oneline`. No sobrescribir cambios existentes. Las rutas anteriores describen este entorno y no deben incorporarse al código del plugin.

## Auditoría de solo lectura

Seguir por cámara la secuencia `visual-event` → `motion-state` → `hds-stream-start/end` → `buffer-upload` (comandos 1 y 3) → `clip-uploaded` (pipeline HEVC/CMAF). Revisar también errores y sesiones simultáneas. H.264 clásico puede abrir HDS y subir buffers sin emitir `clip-uploaded`.

Desde la raíz del worktree:

```bash
ssh gecko@192.168.110.62 'python3 -' < scripts/audit-camera-ui-logs.py
```

Para una cámara concreta, usar su prefijo de ocho caracteres. El detalle excluye eventos visuales repetitivos.

```bash
ssh gecko@192.168.110.62 'python3 - --camera ffd37848' < scripts/audit-camera-ui-logs.py
```

El script lee los logs rotados, ordena los eventos por timestamp y muestra los contadores, últimos eventos y un máximo estimado de cámaras con HDS abierto. El máximo se basa en cámaras distintas y puede diferir del número de sesiones reales si faltan cierres o se solapan sesiones de una cámara. Compararlo con los límites observados del Apple TV y sus registros. El entorno anterior mostraba presión alrededor de cuatro slots de `mediaanalysisd`. Revisar el intervalo y la rotación antes de atribuir un error a la versión instalada.

## Investigación y corrección

1. Confirmar versión instalada, hora y cámara afectada. Capturar la secuencia cronológica y el error anterior al fallo.
2. Localizar la causa en el código y añadir una prueba de regresión. Comparar cámaras HEVC y H.264, especialmente cuando varios eventos se solapan.
3. Revisar los componentes correspondientes
   - Detección y estado de movimiento en `src/accessories/DetectionMotion.ts` y `CameraAccessoryManager.ts`, incluidos `onDetectionEvent` y `updateMotionState`.
   - Prebuffer y audio en `src/recording/AudioOnlyFmp4Session.ts` y `CameraUiHdsRecordingDelegate.ts`.
   - Subida HEVC/CMAF en `src/recording/HevcOpusCmafDelegate.ts`.
4. Registrar evidencia, cambios, pruebas y validación pendiente. Tras instalar la beta, repetir la auditoría y comprobar clips en Apple Home.

### Antecedentes de beta.9

- Los eventos agregados podían permanecer abiertos durante horas. El tratamiento de `segment-end` libera el movimiento correspondiente y limpia sus temporizadores y estado obsoleto. Verificar que un nuevo segmento vuelva a activar movimiento y que otros eventos activos se conserven.
- El fallback de audio AAC pasó a 15 s frente al timeout de inicio de 45 s. El margen permite reiniciar el audio silencioso antes del límite. Opus conserva su temporizador de 8 s.
- La auditoría anterior reportó 345 pruebas aprobadas y 9 omitidas por falta de `HK4K_FFMPEG`. La validación física de COCHERA y la reducción de concurrencia HDS requieren comprobar los logs después de instalar la beta.

## Preparar una beta nueva

Comprobar primero la versión y los tags existentes. Elegir el siguiente número libre, sin modificar tags publicados. La rama de trabajo conserva su nombre histórico.

```bash
git status --short --branch
git tag --list 'v0.8.4-beta.*' --sort=-version:refname
pnpm run build && pnpm run typecheck && pnpm run lint && pnpm test
```

Actualizar `package.json` a `0.8.4-beta.N` y mantener `homekit4k.releaseChannel` en `beta`. Revisar cambios del lockfile si corresponde. Para que el workflow de consistencia pase, actualizar también la versión actual del README y la primera entrada de CHANGELOG a la misma beta. En beta.9 esos documentos todavía indicaban beta.7.

```bash
pnpm run bundle:camera-ui && pnpm run smoke:bundle
```

El bundle ejecuta build, `cui bundle` y `scripts/finalize-camera-ui-bundle.mjs`. Revisar `git diff` y preparar únicamente los archivos de la corrección y del release.

## Publicar y verificar

Cuando el usuario autorice publicar una beta, sustituir `N` por el número elegido. Los siguientes comandos ilustran el flujo; revisar la rama y los archivos preparados antes de ejecutar.

```bash
git add <archivos-revisados>
git -c commit.gpgsign=false commit -m "chore(release): v0.8.4-beta.N"
git -c tag.gpgsign=false tag -a v0.8.4-beta.N -m "v0.8.4-beta.N"
git push origin feat/v0.8.4-beta.1 v0.8.4-beta.N
```

El push del tag inicia `Publish npm package` en `.github/workflows/publish-npm.yml`. El workflow comprueba la versión y el canal, ejecuta checks, construye y verifica el bundle, publica con el dist-tag `beta` mediante trusted publishing y crea el prerelease de GitHub.

Verificar el resultado del workflow y el registro:

```bash
npm view @chrisalvir1/camera-ui-homekit-4k dist-tags --json --registry=https://registry.npmjs.org/
npm view @chrisalvir1/camera-ui-homekit-4k@0.8.4-beta.N version --registry=https://registry.npmjs.org/
```

Si falla `Verify release dependencies and Node LTS compatibility`, inspeccionar el job concreto. La consistencia exige que README, CHANGELOG, package y tag coincidan. El workflow de publicación fija pnpm 11.28.9 y el de compatibilidad usa la versión declarada en el paquete. Revisar por separado la matriz Node 22/24/26 y los fallos de publicación. No considerar exitoso un release hasta comprobar el registro.

## Continuidad entre sesiones

Guardar en esta guía o en un informe fechado la versión, commit, cámara, ventana temporal, evidencia, causa confirmada o pendiente, archivos modificados, resultados de pruebas y comprobación en producción. Si faltan datos, dejarlo explícito. Las nuevas sesiones deben continuar desde el worktree y revisar el estado real antes de proponer otra beta. No fusionar a `main` ni promover a `latest` sin confirmación del usuario.

## Beta.10 local — segunda auditoría de beta.9, 14 de diciembre de 2026

COCHERA volvió a emitir el primer fragmento tras varios timeouts. RING BODEGA seguía sin inicializar en la muestra. El audio silencioso por sí solo no garantizaba video. En beta.10 la recuperación HEVC gestionada pide el GOP, conserva paquetes de sondeo y limita la vida del FFmpeg sustituido. El reintento CMAF se programa al liberar la promesa de arranque. Un nuevo segment-start puede reactivar de inmediato un ID liberado por el temporizador de 45 s.

Se aprobaron 347 pruebas, se omitieron 9 y pasaron compilación, tipos, lint y smoke del bundle. Pendiente de validación real. Tras actualizar, aislar registros posteriores al reinicio y verificar hds-source-ready, first-fragment y clip-uploaded en COCHERA y RING BODEGA. Repetir con dos movimientos consecutivos y comparar con RECÁMARA. Verificar buffer-upload en OFICINA y NOOIE, que entregaban fragmentos sin orden visible de subida. Ambas RING H.264 recuperaron la fuente tras interrupciones de 30 s. Verificar continuidad y reproducción. WYZE requiere confirmar disponibilidad y exportación. No inferir saturación a partir del máximo agregado.

## Auditoría del 14 de diciembre de 2026, 21:30:10 a 22:03:29 CR

La captura de beta.10 comienza después de las 17:48 reportadas. El controlador recibe BufferActivityCommand desde la central. En vendor/hap-nodejs/dist/lib/camera/SecureVideoTypes.js, 1 equivale a SHOULD_RECORD y 2 a SHOULD_NOT_RECORD. Son decisiones por intervalo y no identifican el motivo. COCHERA recibió 38 indicaciones de tipo 2 y NOOIE 26, sin órdenes de subida registradas. OFICINA recibió ambos tipos y subió un clip. RING BODEGA notificó una transición diferida de HKSV3_LOCAL_HEVC a CLASSIC_H264. Confirmar el códec de la fuente antes de cambiar el controlador. Conservar el emparejamiento.

La candidata local beta.11 trata la reactivación por disparadores antiguos y los reintentos de audio. No fuerza las decisiones de la central. Usar scripts/audit-history.py por SSH con python3 - y una fecha ISO con zona para buscar en el volumen, incluidos registros del worker. El signo ? indica versión no observada para esa cámara. Comprobar cobertura y archivos disponibles antes de inferir ausencias.

### Aclaración del propietario y seguimiento hasta las 22:07:04

COCHERA y OFICINA tienen seleccionados personas, animales y vehículos. RING BODEGA es HEVC y estaba desconectada de la energía. Excluirla de esta investigación y conservar su modo y emparejamiento. El aviso de cambio diferido con la cámara apagada no acredita un cambio real de códec.

El histórico recuperado comienza a las 21:30:10. Usar python3 - --comparar con scripts/audit-history.py por entrada estándar para ver las categorías de Camera.UI y las instrucciones de la central por orden de recepción. Las etiquetas del SDK pueden ser agregadas. No prueban qué objeto reconoció la central ni que estuviera en movimiento. El diagnóstico se basa en eventos visibles y puede tener huecos por rotación.

### Prueba de movimiento del 14 de diciembre, 22:10 a 22:15 CR

En beta.10, COCHERA inició HDS a las 22:12:48, recibió la orden de subida a las 22:12:56 y confirmó el clip a las 22:13:28. OFICINA confirmó otro a las 22:11:45. Ambas se reactivaron un segundo después de segment-end con un update. El log anterior no incluía lastSeen ni identificadores para confirmar si el disparador era antiguo. La beta.11 registra motion-aggregate-ignored al descartar actualizaciones de categorías sin disparador reciente y h264-stalled-on-request al recuperar un productor H.264 detenido durante al menos cinco intervalos y 20 segundos.

Evaluar siempre las 15 cámaras previstas, salvo que el propietario cambie el inventario. El modo --comparar de scripts/audit-history.py ahora incluye todas, excluye RING BODEGA y muestra identificadores publicados desconocidos. Buscar clip-uploaded para HEVC. Para H.264 examinar fragmentos, finalización, cierres y ACK. Confirmar reproducción en Casa. No considerar la ausencia de registros como prueba de que una cámara funciona o está desconectada.

### Línea base de las 15 cámaras en beta.10, 14 de diciembre, 21:48:26 a 22:20:10 CR

Se observaron 22 cierres de segmento con reactivación en hasta dos segundos. En 21 apareció un update intermedio (OFICINA 3, SALA 6, COCHERA 2, RING-f992 2 y H264-5b61 8). En SALA se observó además un segment-start nuevo. El orden temporal no demuestra que el ID o el disparador sean idénticos. Comparar reactivación_2s.update, reactivación_2s.segment-start y motion-aggregate-ignored en beta.11 sin penalizar segmentos nuevos. Se registraron 45 clip-uploaded en seis cámaras HEVC, incluidos COCHERA y NOOIE. SALA tuvo 13 cambios a audio silencioso. RING-5019 y RING-f992 recuperaron la fuente en 4–5 s tras cinco errores. H264-5b61 tuvo un cierre TIMEOUT y otro UNEXPECTED_FAILURE. reason=0 equivale a NORMAL aunque el generador termine con aborted=true. JARDÍN, H264-ec11, EZVIZ PATIO, H264-cba1 y H264-c39a no tienen evidencia de grabación en este intervalo. WYZE no tiene registros. No comparar conteos absolutos entre ventanas solapadas ni sumar capturas.

### Log del proceso del plugin, 14 de diciembre de 2026, 21:53:00 a 22:21:31 CR

Ventana solapada con la anterior. Se observaron 37 clip-uploaded y 264 cmaf-put con HTTP 201. Los contadores acumulados del SDK siguieron creciendo en JARDÍN, H264-ec11, EZVIZ PATIO, H264-cba1 y H264-c39a sin motion-state ni aperturas HDS en esta muestra. No representan eventos independientes. El comparador ahora separa sus incrementos de las señales de HomeKit. WYZE sigue sin aparecer. Cinco cortes RING por falta de fragmentos se espaciaron unos 12 minutos por cámara y las fuentes volvieron en 4–5 segundos. Investigar la disponibilidad de la fuente antes de asumir que un cambio de temporizador corrige el origen. NOOIE recuperó el primer fragmento siete segundos después del timeout.

### Beta.11 local — eventos persistentes y RING H.264

Los registros de JARDÍN, ec11, cba1, c39a y EZVIZ PATIO conservan contadores del SDK, sin los disparadores individuales. Se reprodujo en pruebas un bloqueo después de liberar el movimiento a los 45 s. Una nueva ocurrencia con el mismo ID no producía un cambio de firma. La versión local acepta inicios posteriores en occurrences, firstSeen de disparadores visuales y segmentos nuevos que llegan por segment-update. Si el SDK omite occurrences, se usa una pausa de 3 s entre lastSeen como indicio de nuevo movimiento. Este umbral requiere validación con las cámaras físicas.

El informe --comparar distingue motion-stale-held, motion-stale-rearmed y motion-aggregate-ignored. Probar movimiento separado por una pausa después de 45 s, incluyendo una segunda entrada con la misma categoría. Comparar un período sin movimiento para descartar activaciones artificiales. Revisar ON, HDS, fragmentos y clips visibles en Casa. Confirmar que una detección de audio aislada no se propaga.

RING-5019 tuvo intervalos de 720 y 722 s entre errores y RING-f992 de 721 s. Los cinco errores ocurrieron sin transmisión HDS abierta en los registros disponibles. No se encontró un temporizador del plugin con ese período. Se mantiene el arranque normal y se acorta la recuperación solo para RING H.264 establecida sin bytes. En h264-producer-stall revisar gapMs, idleMs, uptimeMs, established y ring, junto a hds-source-ready. Observar al menos 40 minutos en producción y correlacionar los cortes con los registros de la fuente RING y go2rtc. No se puede deducir la causa de la interrupción de origen a partir del watchdog.

Validación local con el FFmpeg incluido en Camera.UI. Configurar HOMEKIT4K_H264_FFMPEG y HK4K_FFMPEG con su ruta y HK4K_RECORDING_FIXTURE con un MP4 HEVC/AAC sintético de 8 segundos con GOP de 2 segundos. La prueba CMAF verifica las pistas reales y la lista multivariante generada por HAP.

## Auditoría de beta.11 para beta.12 · 15 de diciembre de 2026

Lectura SSH, hora de Costa Rica. Identidades cotejadas con el nombre HAP y los registros del Frame Worker. Los mapas anteriores invertían GYM y OFICINA y asignaban WYZE a una Tapo. Se corrigieron los tres scripts locales. Las 16 exportaciones tenían el control PTZ del plugin apagado. Bodega queda excluida por desconexión eléctrica.

Los segmentos son líneas de inicio de Camera.UI entre 00–03 y 06–09. El guion indica cobertura insuficiente. Las dos últimas columnas corresponden únicamente a 09:05:12–09:39:54, ventana retenida del plugin. HDS cuenta aperturas. CMAF cuenta clip-uploaded. Ninguno demuestra por sí solo que Casa reproduzca un clip.

| Cámara | ID | Segmentos madrugada | Mañana | HDS | CMAF |
|---|---|---:|---:|---:|---:|
| GYM | 25237d2a | 7 | 25 | 7 | 2 |
| OFICINA | c0abed4c | 26 | 4 | 0 | 0 |
| RECÁMARA | 5715a9d4 | — | — | 8 | 3 |
| SALA | af880e8a | — | — | 20 | 9 |
| JARDÍN | c47abc56 | 11 | 154 | 25 | 18 |
| NOOIE | ee06ecea | — | 33 | 10 | 0 |
| COCHERA | ffd37848 | 3 | 114 | 13 | 10 |
| Tapo C120 | ec110a11 | 17 | 15 | 1 | n/a |
| EZVIZ patio | 4661fae4 | — | — | 16 | n/a |
| WYZE patio | cba17b87 | 4 | 2 | 0 | n/a |
| Tapo C402 | 5199854c | — | — | — | n/a |
| Ring lavandería | 5019a1a4 | — | 20 | 16 | n/a |
| Ring cocina | f9922b88 | 9 | 21 | 15 | n/a |
| EZVIZ visita | c39aa73d | 17 | 9 | 1 | n/a |
| Tapo C402 | 5b61c0dc | — | — | 29 | n/a |

COCHERA cambió al flujo principal para análisis 407 veces de madrugada y 68 por la mañana. El rastreador creó 0 y 18 pistas de persona respectivamente. JARDÍN cambió 359 y 21 veces. El tráfico y la iluminación no están controlados. En OFICINA hubo más segmentos nocturnos. En la ventana HAP solo hubo resúmenes del SDK para OFICINA y WYZE. NOOIE entregó 183 fragmentos con decisión de descarte, sin solicitud de subida observada. Comprobar la clasificación del hub y los filtros con una persona presente. Tapo 5199 tiene identidad sin actividad observada, verificar asignación antes de considerar cambios. Conservar ambas identidades.

Ring cocina presentó 45 líneas de lectura RTSP fallida en cada franja y 180 solicitudes de captura agotadas en cada una. Para HDS se registraron interrupciones a las 09:15:19, 09:27:21 y 09:39:20. Lavandería tuvo cinco avisos, incluyendo un reintento fallido a las 09:23:27 y recuperación a las 09:23:32. Hubo una sesión vacía por Ring. Tapo 5b61 tuvo dos cierres por timeout y una recuperación al solicitar grabación. Investigar continuidad de origen y renovación de sesión antes de ajustar el watchdog.

Para repetir, generar tres pasos de persona separados en las mismas zonas de día y con IR. Anotar hora, iluminación y clip visible. Ejecutar scripts/audit-history.py --comparar por SSH inmediatamente después de cada serie antes de que roten los archivos. Correlacionar el primer punto ausente entre Frame Worker, visual-event, motion-state, apertura HDS, fragmentos, decisión del hub y subida. No contar cierres normales como fallos ni inferir falsas negativas a partir de períodos sin actividad conocida.

Segunda muestra solapada de 09:24:20 a 09:49:40. Para el Frame Worker de OFICINA, de 09:05 a 09:49 hubo 2.483 actualizaciones de segmento con la marca static, ninguna con moving y ningún inicio o cierre de segmento. Se crearon cinco pistas de persona. El SDK siguió notificando actualizaciones, sin apertura HDS en las dos ventanas. Una pista nueva no garantiza una persona nueva. Conviene contrastar una caminata con el historial de ocurrencias y las marcas de movimiento antes de cambiar la política de reactivación. WYZE tampoco abrió segmentos en esa muestra. NOOIE tuvo 13 inicios de segmento de origen y etiquetas estáticas. COCHERA registró 12 inicios y 85 líneas que contenían moving. Las ventanas se solapan y sus conteos no se suman.

## Corrección de inventario · beta.13

Existe una única Tapo C402 activa (5b61c0dc). La referencia 5199854c queda fuera del censo, incluso si reaparece un anuncio HAP. No eliminar su almacenamiento. Hay 15 cámaras físicas, 14 bajo observación cuando Ring Bodega está sin energía. Este criterio sustituye los recuentos históricos anteriores.

## Auditoría del 16 de diciembre de 2026

- Wyze OG ya debe transmitir y grabar. Entregó 14 fragmentos tras recargar HOMEKIT 4K.
- Wyze Patio Trasero volvió a transmitir y entregó 29 fragmentos tras actualizar su autenticación. La corrección local de Wyze 1.3.0 guarda los tokens desde el inicio de sesión y pertenece al proveedor oficial instalado en el servidor.
- Cochera recuperó el flujo principal tras un reinicio físico y confirmó una subida de clip a las 09:17:48.
- Ring Lavandería reprodujo un corte del flujo. Ring Cocina y Nooie entregaron fragmentos en sesiones posteriores. Queda pendiente observar el ajuste de 25 segundos durante otro corte de Ring.
- Ring Bodega permanece fuera de la auditoría mientras esté desconectada. Para H.264, comprobar también los clips en Casa además de verificar fragmentos HDS.

## Auditoría en producción sobre v0.8.4 (58ec46f) · 27 de diciembre de 2026

Lectura SSH en `192.168.110.62` (sin tocar configuración). Todas las cámaras HEVC tienen `recordingActive=true`, `recordingAudioActive=true`, certificados, llaves y ambos procesos FFmpeg (`aac` HDS y `libopus` CMAF) activos. En la ventana observada (`09:56–10:28` CR), `OFICINA`, `RECAMARA`, `JARDIN`, `COCHERA` y `NOOIE` recibieron `hds-stream-start` y actividad/subidas CMAF, pero se confirmaron **3 causas raíz en `HOMEKIT 4K@0.8.4`** pendientes de corrección (candidatas a `0.8.5-beta.1`):

1. **`bindMotion()` resetea `hostMotionStaleTimer` en cada `detected: true` repetido (`src/accessories/CameraAccessoryManager.ts:2024-2033`):** en `EZVIZ PATIO TRASERO` (`4661fae4`), `ONVIF Motion` emitió `1,591` eventos `detected: true`. Cada heartbeat borraba el temporizador de 60 s y ponía `hostMotionStale = false`, dejando `MotionDetected` pegado en `true` e impidiendo nuevos flancos `false → true`. Debe limpiarse solo cuando `change.value !== true` (o al transicionar desde `false`).
2. **Rearmado demasiado rápido (`cooldownMs = 1_500`) sobre `segment-update` continuo (`src/accessories/CameraAccessoryManager.ts:1714-1736`):** en `SALA` (`af880e8a`), un único evento (`eventId=9f8f7569`, `seg=17`) acumuló `9,442` `segment-update` durante 11.5 horas. Cada 45 s se liberaba `MotionDetected` a `false` y solo 1.5–2 s después volvía a `true` por `movingOrStart ? 1_500`, incumpliendo el margen mínimo de 5 s y dejando a `SALA` con `0` `hds-stream-start` y `0` `buffer-activity` pese a `eventSequenceNumber` avanzando (`76225 → 76227`) y WebRTC en vivo funcional.
3. **`SecureVideoController.deserialize()` no sincroniza `updateRecordingActive` hacia `cmafDelegate` (`vendor/hap-nodejs-overlay/src/lib/controller/SecureVideoController.ts:1003-1051`):** al reiniciar `Camera.UI`, `deserialize()` restaura `recordingActive` y `recordingAudioActive` pero solo notifica a `ingest.delegate.updateRecordingActive()` ante escrituras externas (`onExternalChange`, línea 750). Al finalizar `deserialize()` debe llamarse `this.options.ingest?.delegate.updateRecordingActive?.(this.recordingActive, this.recordingAudioActive)`.

### `0.8.5-beta.1` (rama `codex/v0.8.5-beta.1`)

Se implementaron y verificaron localmente las correcciones de `0.8.5-beta.1`, incorporando además los cuatro ajustes de la revisión cruzada con Codex antes de etiquetar:

- **Sensores del host (`CameraAccessoryManager.ts`):** expiración independiente de 60 s por `sensor.id` sin reinicio por heartbeats `true` repetidos, aislamiento entre múltiples sensores y re-vinculación limpia (`boundSensors`) cuando un proveedor retira o reemplaza una instancia conservando el mismo `id` sin duplicar servicios ni IIDs HAP.
- **Rearme visual, `segment-end` y `moving` triestado (`DetectionMotion.ts`, `CameraAccessoryManager.ts`):** margen mínimo de `5_000 ms` medido desde el flanco OFF observable de HomeKit para todo rearme por actualización (`30_000 ms` para cambios débiles solo de firma; `0 ms` en `start`/`segment-start`). `observeMovingState()` distingue `true`, `false` explícito y metadato ausente (`undefined`) para no confundir `true → ausente → true` con una transición nueva. Tras `segment-end`, el filtro aplica tanto a `update` como a `segment-update` exigiendo evidencia visual posterior al cierre (`segmentIndex` mayor, `segment.firstSeen > ended.time` o disparador visual posterior) y conserva `staleMotionEvents` para que un `segment-update` tardío no se salte los 5 s.
- **Restauración HAP/CMAF (`SecureVideoController.ts`, `RecordingManagement.ts`):** guardia `deserializing` que evita doble arranque FFmpeg `(true, false) → (true, true)` y guardados espurios durante `deserialize()`, sincronizando una sola vez al final `updatePublishingPoint`, `updateClientCertificate` y `updateRecordingActive`.
- **CI `pnpm peers check` (`pnpm-workspace.yaml`):** actualizado `packageExtensions` a `@camera.ui/cli@0.2.9` (`typescript: 5.9.3`), manteniendo intactos todos los demás pins de `v0.8.4`.
- **Puntos abiertos para validar en campo al instalar `0.8.5-beta.1`:**
  - **`SALA` (`af880e8a`):** caso decisivo (tuvo pausa real de 3m42s sin solicitud HDS observada y solo conexión de `.25`); provocar movimiento anotado tras instalar la beta y verificar la cadena completa flanco HAP → solicitud del hub → primer fragmento → clip reproducible en Casa.
  - **`EZVIZ PATIO` (`4661fae4`) y `Tapo C402` (`5b61c0dc`):** confirmar clips visibles en Casa con movimientos anotados.
  - **Origen de Tapo C120:** `ec110a11` presentó movimiento continuo en OpenCV sin pausa ≥ 3 s ni `segment-start`. Repetir con movimiento anotado.
  - **Cámaras desconectadas según el propietario:** Wyze OG (`a8a4190d`) y Ring Bodega (`b78626ee`). Excluir ambas de las métricas de funcionamiento mientras estén apagadas. Conservar sus identidades y ajustes. Los 404 de Wyze OG y los timeouts de Ring Bodega durante la desconexión no cuentan como fallos de grabación de cámaras activas.

### Protección del historial al actualizar o volver a v0.8.4

Usar la actualización en el mismo plugin y conservar el estado HAP, las identidades, la caché AID/IID y la configuración local. Preparar un respaldo local protegido antes de una instalación autorizada. Ese respaldo preserva el acceso al accesorio. Los clips HKSV residen en iCloud y se validan desde Casa.

Antes de actualizar, anotar hora y cámara de un clip reproducible HEVC y otro H.264. Reproducir esos mismos clips tras actualizar y tras un rollback de prueba con la misma identidad. Validar además un clip nuevo por códec. Si desaparece un clip que sigue dentro del intervalo de retención, detener la promoción y auditar la identidad y el emparejamiento que presenta cada versión.

## v0.8.5-beta.2 — Auditoría de beta.1 del 27/12/2026 (Costa Rica)

Producción en solo lectura. Desde las 12:01:16 hasta las 12:44:29 las 14 cámaras conectadas entregaron fragmentos HDS. Wyze OG y Ring Bodega siguen fuera del recuento. El historial en Casa requiere verificación independiente.

- Lavandería. Go2RTC volvió a conectar la pista P2P a las 12:03:49, 12:15:49, 12:27:50, 12:39:50 y 12:51:51. Falló el enlace por pérdida de pista en tres ciclos. A las 12:40:13 FFmpeg llevaba 25,5 s sin salida y 719 s de vida. Cocina mostró bloqueos a las 12:11:33, 12:23:34 y 12:35:32 con cadencia similar. No se ha demostrado el motivo de la renovación en el proveedor. La mitigación solo acorta la espera de salida completamente silenciosa en Ring establecida entre 680 y 740 s de proceso. Para fragmentos de 4 s espera 12 s. No interrumpir un flujo sano para anticipar el corte.
- Cochera. Lecturas RTSP terminadas y desconexión del búfer a las 12:02:32, reconexión observada a las 12:03:35. Cinco subidas en la ventana inicial, con nuevos timeouts después. Limitar la espera TCP a 15 s por entrada RTSP y separar las generaciones del productor CMAF. Medir desde el último fragmento válido hasta el primero tras el corte, además de la primera subida.
- Nooie y Recámara. Actividad 2 en 136 y 33 mensajes respectivamente, sin subida. Correlacionar cmaf-hub-skip con productor listo, edad del fragmento y tamaño del búfer. La decisión de la central se respeta. Un recuento de mensajes de actividad no equivale a un número de clips descartados.
- Tapo C120. Último segment-end a las 12:12:27, después solo actualizaciones agregadas en la ventana. Repetir con presencia observada y correlacionar el siguiente segment-start con HAP y HDS.
- Talk. Sala volvió a transmitir a las 12:46:50 y 12:51:02 por RTP y WebRTC. Repetir dos pulsaciones separadas por 20 s sin cerrar vídeo. Comparar received, input, clear y salida según transporte, sin conservar audio. Confirmar audibilidad en destino. Una vista pasiva sin RTP de retorno no constituye error.

### Validación en Casa tras instalar

Comprobar dos clips anteriores, uno por códec, y las identidades HAP sin desvincular accesorios. Observar al menos tres renovaciones por Ring durante 40 minutos con actividad conocida. Comparar aperturas, errores, duración de cortes y fragmentos posteriores. Verificar presencia real con hora anotada en Nooie, Recámara, C120 y Cochera. Registrar por separado decisiones de la central, subidas CMAF y reproducción en Casa.

## Auditoría del 27/12/2026 y candidata local 0.8.5-beta.3

Mac mini en beta.2. Los dos logs generales disponibles cubrieron 15:24:22–16:05:21 CR. Se excluye Ring Bodega sin alimentación. Los fragmentos se suman al cierre de HDS y pueden cruzar el inicio de la ventana. Los cambios de movimiento incluyen activación y desactivación. La reproducción en Casa se verifica aparte.

| Cámara | ID | Cambios de movimiento | Aperturas HDS | Fragmentos | Subidas CMAF |
|---|---|---:|---:|---:|---:|
| Wyze OG | 053bf033 |67|68|187|—|
| Gym |25237d2a|18|9|96|7|
| Wyze Patio |3d63e96f|4|2|10|—|
| EZVIZ Patio |4661fae4|120|64|318|—|
| Ring Lavandería |5019a1a4|19|11|200|—|
| Recámara |5715a9d4|0|0|0|0|
| Tapo C402 |5b61c0dc|31|20|193|—|
| Sala |af880e8a|15|8|124|7|
| Oficina |c0abed4c|12|7|91|3|
| EZVIZ Visita |c39aa73d|6|4|17|—|
| Jardín |c47abc56|46|22|197|12|
| Tapo C120 |ec110a11|4|2|25|—|
| Nooie |ee06ecea|4|3|30|0|
| Ring Cocina |f9922b88|42|26|471|—|
| Cochera |ffd37848|0|0|0|0|

### Evidencia y límites

- Las lecturas RTSP de Camera.UI fallaron 237 veces en Recámara, 117 en Cochera, 108 en Visita y 42 en Oficina. En ocho pings por cámara hubo picos de 1123 ms en Cochera y 1001 ms en Recámara, frente a 10 ms en Gym. Sin pérdida en la muestra. No se aisló la causa física.
- En pruebas secuenciales por fuente, Recámara y Oficina entregaron 30 paquetes con GOP y cero sin GOP. Comparar durante más de un GOP para descartar caché congelada. Visita falló por dimensiones ausentes en ambas rutas. Cochera y Wyze OG no completaron ninguna muestra de 30 paquetes. En Wyze OG hubo 34 cierres HDS sin fragmentos y 21 fallos H.264. Su ID previo era a8a4190d. Preservar ambos registros.
- Ring presentó cuatro bloqueos por cámara cada 12 min, con 12,2–12,9 s de inactividad antes del reinicio. Persisten las interrupciones de origen. Nooie registró 30 mensajes de actividad 2. No forzar la subida.
- Tras instalar la candidata, comparar durante 45 minutos los fallos por fuente, la primera entrega después de cada corte, los cierres vacíos y la reproducción de clips nuevos y previos. Comprobar direct-route-paused y h264-retry-route. Sin eventos reales no se puede atribuir silencio a una avería de detección.

### 27/12/2026 · 17:13–17:15 CR · beta.3 instalada

Cochera y Oficina conservaron productores Go2RTC sin avance. Desde el Mac mini, FFmpeg por TCP con las credenciales configuradas y la ruta del productor devolvió Invalid data y cero cuadros. GetProfiles + GetStreamUri del mismo perfil principal p0 devolvió una ruta distinta en el mismo host y permitió leer 30 cuadros de cada cámara con copia de video. La repetición con la ruta anterior volvió a fallar. GetStreamUri varía entre consultas, por lo que comparar cadenas por sí solo no demuestra caducidad.

Para recuperar, solicitar una URI nueva al proveedor cuando se confirme ausencia de video y reabrir la fuente compartida. Verificar avance de video, Frame Worker y entrega HKSV por separado. Limitar los intentos por cámara y evitar registrar URI, credenciales o tokens. No extrapolar a Recámara sin respuesta ONVIF estable ni a EZVIZ Visita con RTSP directo.

### Candidata 0.8.5-beta.4 · recuperación por fuente

- Las Vimtag HEVC con perfil ONVIF configurado solicitan GetStreamUri para el subtipo exacto al arrancar CMAF y durante la recuperación HDS. Se conserva la ruta especial de Jardín. El destino debe coincidir con la IP de origen. Si la consulta falla se usa la ruta administrada. La señal onvif-stream-uri indica únicamente resolución de dirección. Verificar first-fragment y clip-uploaded por separado.
- El monitor H.264 consulta el identificador de productor de Go2RTC. Al cambiar el identificador y acumular al menos 4,5 s de silencio, solicita renovar el proceso si la salida sigue detenida. Se conservan los límites anteriores cuando falta la API. Revisar h264-producer-changed, h264-recording-started, hds-source-ready, emittedFragments y ACK. Un proceso recién iniciado puede tardar hasta el siguiente fotograma clave en entregar video.
- La prueba en memoria desde el Mac mini obtuvo 30 cuadros por copia directa con la dirección renovada de Oficina y Cochera en la segunda pasada. La primera solo obtuvo video de Oficina. Recámara no respondió por ONVIF. Comprobar conectividad antes de diagnosticar el grabador.
- La ruta directa de grabación no renueva por sí misma el Frame Worker. Para validar detección tras instalar, correlacionar movimiento real, visual-event o sensor de host, motion-state activo, apertura HDS y entrega. Para Ring comparar al menos dos relevos por cámara con la beta.3 y revisar si una grabación activa atraviesa el cambio.

Prueba en paralelo, 17:27 CR. El Mac mini ejecutó en memoria ProducerMonitor y lectores FFmpeg independientes de video sin audio, con datos descartados. Después de detectar el nuevo productor, Lavandería superó 50 kB en 4,364 s y Cocina en 7,111 s. El lector pidió recuperación a los 5,215 y 5,365 s de silencio respectivamente. En el mismo ciclo la beta.3 instalada declaró stall tras 12,621 y 12,164 s. Son métricas de transporte. Falta medir continuidad de clips y audio con la candidata instalada. Wyze OG cerró una lectura antes de entregar datos y en una lectura posterior con GOP entregó 1,9 MB en 70 s. Se amplió la alternancia del GOP al cierre prematuro sin fragmentos.

## WebRTC móvil de Jardín y Cochera en 0.8.5-beta.12

La auditoría de solo lectura confirmó cierres antes de completar DTLS y, por separado, sesiones con video que duraron menos de un segundo. Los controles también negocian con cero candidatos TLV. La reconstrucción desde los perfiles de arranque mostró tasas anunciadas distintas de la cadencia medida y bitrates de ventana altos en ambas afectadas. La [auditoría de WebRTC móvil](AUDITORIA_WEBRTC_MOVIL_BETA12.md) conserva las líneas de evidencia y el orden de prueba de la futura beta.

## Snapshots HDS congelados en 0.8.5-beta.15

La migración a HAP 2.4.0 introdujo doble respuesta al OPEN del snapshot y un conflicto con el router por conexión de grabaciones. También se reprodujo la persistencia incorrecta de los permisos de snapshot. La [auditoría de snapshots HDS](AUDITORIA_SNAPSHOTS_HDS_BETA15.md) reúne evidencia de producción, pruebas locales y el parche propuesto para beta.16.

## Avisos de Casa y cierres HDS en 0.8.5-beta.16

La [auditoría de avisos y HDS](AUDITORIA_AVISOS_HDS_BETA16.md) documenta los cierres normales antes de EOS, el postroll perdido tras una apertura tardía, la carrera al reutilizar el ID y el plazo de ACK reducido en HAP 2.4.0. Contiene la revisión de las 16 cámaras y el plan para beta.17.

## Candidata local 0.8.5-beta.17

- El delegado HDS conserva la fecha de fin del episodio para aperturas tardías durante el postroll y hasta un máximo de 8 s después. Cada solicitud tiene su propia identidad para evitar que el cierre previo libere una grabación nueva con el mismo ID de protocolo.
- HAP concede 30 s tras enviar EOS. Antes de EOS y durante la espera de escritura usa los plazos anteriores. En los logs, correlacionar `hds-stream-start` y `hds-transport-closed` por `attemptId`. La última etapa indica origen del cierre, código, init enviado, fragmentos y EOS.
- Visita devolvió `dimensions not set` por Go2RTC y fallos de SETUP con la ruta directa que negociaba ambas pistas. Su perfil RTSP principal sí produjo video al solicitar solo la pista de video. La prueba independiente en el Mac mini produjo 12 s de H.264 1080p y decodificó ambas pistas. El inspector del plugin validó 150 cuadros en tres fragmentos que empiezan en un fotograma clave, con AAC-LC mono continuo a 48 kHz. El audio de continuidad es silencio. El grabador reintenta la fuente normal con audio cuando no hay un stream activo. La ruta de respaldo está limitada al alias `cui_ezviz_visita_ezviz` y utiliza la URL RTSP ya configurada. Los resultados son compatibles con problemas de conexión y no establecen la causa del enlace Wi-Fi.
- `motion-hap-delivery` registra suscripción, escritura al socket y cierre de conexión con AID/IID e ID efímero, sin escribir datos HAP persistentes. La prueba local verificó `EVENT/1.0` con flancos ON/OFF. La entrega al televisor y a Casa queda por validar con la candidata instalada.
- Las verificaciones de campo deben excluir Ring Bodega mientras esté físicamente desconectada. En una ventana con actividad observada, comprobar un clip nuevo H.264 y otro HEVC, reproducir dos clips anteriores y cotejar la hora del aviso en Casa y Apple TV con `motion-state`, `motion-hap-delivery` y el cierre HDS o la subida CMAF. Verificar además un clip nuevo de Visita y registrar si usó la ruta con silencio.
