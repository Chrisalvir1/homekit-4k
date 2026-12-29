# Auditoría de avisos de Casa y grabación HDS en 0.8.5-beta.16

28 de diciembre de 2026, hora de Costa Rica. Se auditó por SSH en solo lectura la ventana de **19:15:18.922 a 19:23:59.915**, desde el arranque de `0.8.5-beta.16` tras la restauración de permisos. El tag anotado apunta a `6d45e01`. Las huellas de seis archivos HAP de producción, incluido `RecordingManagement.js`, coinciden con el worktree. Las referencias **L** corresponden a `plugin-e9b9af97-64b2-4e96-b973-f0834839d8b3.log` en esta captura. Si se rota, buscar por hora, cámara y etapa.

## Hallazgos

| Severidad | Hallazgo y evidencia | Código |
| --- | --- | --- |
| Alta | **Cierres H.264 antes del fin local.** De 46 generadores abortados, 39 ya habían entregado fragmentos y se correlacionan con `CLOSE 0 / NORMAL`. Wyze Patio entregó 4 fragmentos y 1.795.219 bytes antes del cierre de las 19:19:09.712 (L1459–1460). Lavandería entregó 12 fragmentos y 13.960.612 bytes antes de otro `NORMAL` a las 19:20:44.836 (L1675–1676). | [CLOSE remoto y cancelación del generador](../vendor/hap-nodejs/dist/lib/camera/RecordingManagement.js#L1284), [contador local](../src/recording/CameraUiHdsRecordingDelegate.ts#L155) |
| Alta | **Dos fallos de fin de grabación reproducidos localmente.** Un OPEN posterior al flanco OFF pierde la fecha de postroll porque solo se conserva con un stream activo y cada OPEN la borra. Una limpieza atrasada puede borrar un stream nuevo que reutiliza el mismo ID. En producción Wyze OG encadenó 26 solicitudes con 1–2 fragmentos y `NORMAL` entre 19:17:34.493 y 19:17:39.320, después de OFF y antes del siguiente ON (L1139, L1166–1262, L1266). La ráfaga encaja con la pérdida de la fecha de postroll. La contribución de la carrera a cada cierre requiere identificar la solicitud individual. | [Fecha y estado de la solicitud](../src/recording/CameraUiHdsRecordingDelegate.ts#L83), [limpieza por ID](../src/recording/CameraUiHdsRecordingDelegate.ts#L174), [liberación en HAP](../vendor/hap-nodejs/dist/lib/camera/RecordingManagement.js#L1326) |
| Alta | **Regresión confirmada del plazo de ACK en HAP 2.4.0.** La espera bajó de 30 a 12 s en beta.7. Cocina, C402 y Lavandería emitieron 19, 17 y 14 fragmentos con fin local. Los tres cerraron con `3 / CANCELLED` a los 12.000–12.001 s (L1074/1129, L1083/1140, L1087/1141). Es compatible con el temporizador local y es un grupo distinto de los cierres `NORMAL` antes del fin. No hay ACK en estos tres casos. | [plazo y cancelación](../vendor/hap-nodejs/dist/lib/camera/RecordingManagement.js#L1374), [fin de la transmisión](../vendor/hap-nodejs/dist/lib/camera/RecordingManagement.js#L1205) |
| Alta | **EZVIZ Visita tiene un fallo de origen.** Hay `dimensions not set` a las 19:19:36 y 19:20:56 (L1492 y L1732). También hay relevos de un productor sin salida y fallos con cero fragmentos. La cámara sí produjo flancos de movimiento (L1763, L2116, L2190, L2501). | [vigilancia del productor y salida de FFmpeg](../src/h264/H264RecordingSession.ts#L81), [validación de init H.264](../src/h264/H264RecordingSession.ts#L127) |
| Media | **Los flancos seguían saliendo del plugin.** Se registró ON en 15 de 16 cámaras y OFF en las 16. Ring Bodega solo registró el OFF inicial. Las seis cámaras señaladas tuvieron ambos valores. Ejemplo de Sala a las 19:22:33.066 (ON), 19:23:18.067 (OFF), 19:23:48.608 (ON) en L2238, L2492 y L2579. El log del plugin no registra el alta de la suscripción del Home Hub ni el envío HAP por conexión. | [movimiento y postroll](../src/accessories/CameraAccessoryManager.ts#L2317), [suscripción HAP](../vendor/hap-nodejs/dist/lib/Accessory.js#L1986), [envío HAP por conexión](../vendor/hap-nodejs/dist/lib/util/eventedhttp.js#L500) |
| Media | **La central envía `SHOULD_NOT_RECORD` por intervalo.** Hubo 110 mensajes de actividad 2 y los 110 vieron un productor CMAF listo, con edad del último fragmento de 150 a 4.750 ms. Todos son comandos del controlador, aunque coincidan con una apertura HDS. La decisión específica de Apple para cada intervalo no está en el log. | [enum de actividad](../vendor/hap-nodejs-overlay/src/lib/camera/SecureVideoTypes.ts#L138), [escritura TLV](../vendor/hap-nodejs-overlay/src/lib/controller/SecureVideoController.ts#L832), [diagnóstico del productor](../src/recording/HevcOpusCmafDelegate.ts#L47) |
| Media | **Recámara recuperó el origen tras varios 404 RTSP.** Falló `DESCRIBE` entre 19:15:49 y 19:16:54 (L146, L191, L301, L476, L764, L964). Hubo fragmentos desde 19:17:57, una apertura HDS a las 19:21:51.923 y 22 decisiones de actividad 2 con CMAF listo. En la ventana faltó confirmar una subida. | [recuperación de origen](../src/recording/CameraUiHdsRecordingDelegate.ts#L102), [estado CMAF](../src/recording/HevcOpusCmafDelegate.ts#L47) |
| Media | **EZVIZ Patio pierde y recupera la fuente.** Relevo del productor a las 19:19:19 y 19:22:40. `hds-source-ready` a las 19:19:24 y 19:22:46 (L1469–1484 y L2287–2318). Entregó fragmentos en tres solicitudes. Sus cierres con `NORMAL` son distintos de los relevos. | [vigía H.264](../src/h264/H264RecordingSession.ts#L83), [recuperación del delegado](../src/recording/CameraUiHdsRecordingDelegate.ts#L102) |
| Informativa | **Ring Bodega sigue sin entregar medios.** `CMAF segment timeout` a las 19:16:19 y 19:23:49, `Init segment timeout` a las 19:16:39 y 19:22:14 (L740, L852, L2171, L2589). Se mantiene separada por la desconexión física comunicada. Está ausente de la medición de H.264. | [arranque CMAF](../src/recording/HevcOpusCmafDelegate.ts#L96), [espera de init HDS](../src/recording/CameraUiHdsRecordingDelegate.ts#L139) |

## Recuento del 79 %

Se contaron eventos `hds-stream-end` del log por códec. Se consideró inequívoco un `CLOSE 0` junto al cierre del generador con el mismo ID de cámara y de stream y menos de 250 ms de separación. Los ID se reutilizan y el log carece de identificador de solicitud o conexión. El ejemplo de las 19:00:33 y el total histórico de 42/11 quedan fuera del tramo reproducible en el archivo accesible. En esta ventana hay **62 cierres H.264**, de los cuales **46 (74,2 %) llevan `aborted: true`**, 7 alcanzaron `finalized` y 9 tenían las dos banderas en falso. Cuatro de los siete fines locales tienen ACK. En HEVC, por separado, hubo 20 fines de generador HDS, 9 finalizados y 11 abortados.

- Se encontraron 41 de los 46 abortos H.264 con fragmentos ya entregados por el generador. De esos 41, 39 son `NORMAL`, uno `TIMEOUT` y uno `UNEXPECTED_FAILURE`. Estas cifras miden el generador y el cierre de transporte. La cantidad de clips disponibles en Casa requiere su propia comprobación.
- En los 39 cierres `NORMAL` con datos, la última marca de movimiento era OFF desde al menos 4 s en 29 casos, OFF desde hacía menos de 4 s en 9 y ON en uno. Wyze OG concentró 28 de los 39, incluidos los 26 reintentos rápidos. En Wyze Patio el cierre de las 19:19:09.712 llegó **3,550 s** después de OFF. El postroll de 4 s todavía no había vencido.
- El plugin solo marca `isLast` en un fragmento nuevo recibido después de la fecha de postroll. HAP pone `endOfStream` en el último chunk de ese fragmento. Un `CLOSE` que llega antes invalida el generador. Reducir chunks, cambiar el bitrate o quitar el postroll no está justificado por esta muestra.
- La migración `8e13cf0..a5e99da` reemplazó el temporizador de cierre tras transmisión de 30 s por `CLOSE_WAIT = 12000`, que en 2.4.0 también usan snapshots y backpressure. Los tres casos con código 3 tras EOS ocurren con `aborted=false`. Al proponer recuperar la espera previa de ACK, limitar el cambio exclusivamente a grabaciones finalizadas.

## Avisos en Casa y Apple TV

`updateCharacteristic` llama a `updateValue`. `MotionDetected` tiene permiso de notificación y HAP entrega inmediatamente los cambios de valor a las conexiones suscritas al AID/IID. El filtro por suscripción pertenece a cada conexión. Si hay un HTTP en curso, el evento queda en cola para enviarse después. El runtime local reprodujo `1 → 0`, ignoró un `true` repetido, omitió la entrega sin suscripción y volvió a entregar tras registrarla. En HEVC el controlador también actualiza `ContributingSensors` y publica un evento `MOTION` en el búfer.

Los logros y límites quedan en la [llamada a updateValue](../vendor/hap-nodejs/dist/lib/Service.js#L576), la [definición de MotionDetected](../vendor/hap-nodejs/dist/lib/definitions/CharacteristicDefinitions.js#L2149), el [despacho inmediato](../vendor/hap-nodejs/dist/lib/Accessory.js#L2153), el [envío de EVENT/1.0](../vendor/hap-nodejs/dist/lib/util/eventedhttp.js#L552) y el [evento CMAF](../vendor/hap-nodejs-overlay/src/lib/controller/SecureVideoController.ts#L776).

`motion-stale-held` y `motion-aggregate-ignored` son filtros de actualizaciones viejas. El log muestra ambos flancos en Wyze OG, Gym, EZVIZ Patio, C402, Sala y EZVIZ Visita. En la revisión del runtime 2.4.0 no se encontró un cambio que suprima ese camino de eventos de forma general. Desde beta.7 hay una limpieza de suscripciones al retirar AID/IID. Solo se ejecuta cuando se purgan identificadores y el AID/IID ya no existe. El log no demuestra que esto afectara a los sensores auditados. El evento `connection` del plugin refleja la conexión Camera.UI, sin indicar suscripción del Home Hub. [Limpieza de registros obsoletos](../vendor/hap-nodejs/dist/lib/Accessory.js#L1587).

Tras el arranque se leyeron los 16 archivos de almacenamiento del controlador. Todas las entradas de grabación y permisos de snapshots persistidas estaban en `true`, incluidas las representaciones duplicadas por controladores. Las ocho entradas explícitas de `MotionEnabled` de HKSV3 también estaban en `true`. La corrección de serialización de beta.16 preserva el valor, incluidos los `false` legítimos. El campo de movimiento activo del plugin y la configuración de avisos residen en capas distintas. Apple permite condicionar avisos a la presencia, la hora, el tipo de movimiento o un clip grabado. El log de esta versión no determina si la central perdió una suscripción para un flanco concreto ni por qué el cliente omitió un aviso. [Serialización y restauración](../vendor/hap-nodejs-overlay/src/lib/controller/SecureVideoController.ts#L989) · [Controles de avisos de Apple](https://support.apple.com/en-sg/guide/iphone/iph7bc5df9d9/27/ios/27).

## Jardín y Cochera

| Cámara / caso | Cadena comprobada por log |
| --- | --- |
| Jardín con subida | ON 19:16:02.287 (L389) → HDS 19:16:04.143 (L429) → comando 1 y `clip-start` 19:16:14.220 (L666–667) → `clip-segment` 19:17:25.872 (L1121) → comando 3 y `clip-stop` 19:17:36.766 (L1199–1200) → `clip-uploaded` 19:17:37.977 (L1228). El HDS terminó con código 3 y el CMAF sí subió. |
| Jardín con decisión de omitir | ON 19:19:51.285 (L1505) → HDS 19:19:51.332 (L1506) → actividad 2 a las 19:19:53.031 (L1508–1509) con fragmento de 435 ms de antigüedad y 2 en búfer. Hubo más mensajes de actividad 2 sin comando de subida para ese tramo. HDS cerró `NORMAL` con cinco fragmentos (L1581–1582). Jardín volvió a subir a las 19:21:49.309 (L2035). |
| Cochera con subida | ON 19:16:53.481 (L925) → HDS 19:16:53.546 (L927) → comando 1 y `clip-start` 19:16:53.644 (L930–931) → actividad 1 19:17:28.825 (L1135) y `clip-segment` hasta 19:18:15.417 (L1390) → comando 3 y `clip-stop` 19:18:16.583–584 (L1395–1396) → `clip-uploaded` 19:18:22.407 (L1404). También registró cinco decisiones de actividad 2 con el productor listo. |

## Cámaras en el tramo

ON y OFF incluyen cambios iniciales al arrancar. OPEN es un `hds-stream-start` con init listo. Un guion indica que el códec usa el flujo HDS clásico y no esta subida CMAF.

| Cámara | ID | ON / OFF | OPEN | ACK HDS | Subidas CMAF |
| --- | --- | ---: | ---: | ---: | ---: |
| Wyze OG | `053bf033` | 8 / 8 | 35 | 4 | — |
| Gym | `25237d2a` | 1 / 2 | 2 | 1 | 1 |
| Wyze Patio | `3d63e96f` | 4 / 3 | 5 | 0 | — |
| EZVIZ Patio | `4661fae4` | 3 / 3 | 3 | 0 | — |
| Ring Lavandería | `5019a1a4` | 4 / 2 | 2 | 0 | — |
| Recámara | `5715a9d4` | 1 / 2 | 1 | 0 | 0 |
| Tapo C402 | `5b61c0dc` | 4 / 3 | 4 | 0 | — |
| Sala | `af880e8a` | 3 / 3 | 4 | 0 | 4 |
| Ring Bodega | `b78626ee` | 0 / 1 | 0 | 0 | 0 |
| Oficina | `c0abed4c` | 3 / 3 | 3 | 2 | 0 |
| EZVIZ Visita | `c39aa73d` | 2 / 3 | 0 | 0 | — |
| Jardín | `c47abc56` | 4 / 4 | 6 | 1 | 2 |
| Tapo C120 | `ec110a11` | 1 / 1 | 1 | 0 | — |
| Nooie | `ee06ecea` | 3 / 3 | 3 | 0 | 2 |
| Ring Cocina | `f9922b88` | 1 / 1 | 1 | 0 | — |
| Cochera | `ffd37848` | 2 / 3 | 2 | 0 | 1 |

## Plan mínimo para beta.17

1. **Corregir la propiedad del stream y el postroll.** Asociar la sesión y su limpieza a una instancia propia, aunque el controlador reutilice el ID de protocolo. Conservar la fecha de postroll del episodio después de OFF para los OPEN tardíos del mismo episodio, con una ventana acotada. Cerrar en el último fragmento válido cuando corresponde. Preservar la continuación al reactivarse dentro del postroll y evitar heredar el final en el episodio siguiente. Probar OPEN tardío antes y después de la fecha, cierre seguido de reutilización inmediata del ID, salida de productor y una conexión que se cierra esperando init.
2. **Recuperar y medir la espera de ACK.** Probar 30 s solo para el ACK de una grabación que ya envió EOS. Mantener el timeout de escritura y el de snapshot actuales. Añadir un ID de intento y registrar quién inició el cierre, código, init/media enviados, EOS escrito y ACK válido. Cubrir `CLOSE NORMAL`, `CLOSE TIMEOUT`, ACK atrasado, socket caído, timeout local tras EOS y productor que falla antes de init.
3. **Aislar EZVIZ Visita.** Verificar que el perfil fuente entregue SPS/PPS y un IDR en el arranque con y sin GOP. Reabrir de forma acotada y validar dimensiones antes de promover ese productor. Mantener copia de video. Si ninguna ruta entrega un init válido, informar el fallo de origen y evitar reciclar el productor de forma agresiva. Validar que Patio se recupere en el siguiente OPEN y medir el 404 de Recámara por separado.
4. **Instrumentar avisos y validar Casa.** Registrar el alta y baja de suscripción en `MotionDetected`, pérdida de conexión, IID vigente y escritura de `EVENT` con IDs efímeros. Cruzar el flanco con HDS/CMAF, clip visible y aviso por dispositivo en una ventana con actividad observada. Hacer casos aislados y simultáneos con H.264 y HEVC, además de un arranque y una reconexión. Verificar dos clips anteriores y los IDs existentes. Una subida o un ACK por sí solo no verifica el aviso.
5. **Conservar permisos de snapshots.** En beta.17 mantener la serialización de beta.16 y hacer pruebas de ida y vuelta para `true` y `false`. Estos 16 archivos ya están sanos y el esquema antiguo no distingue un `false` explícito de uno grabado por error. Por tanto, conservar los valores existentes durante la actualización ordinaria.

Se aprobaron 94 pruebas locales dirigidas de HDS, movimiento, CMAF, almacenamiento e identidad. Además se verificó la entrega HAP con un receptor local simulado y se reprodujeron los dos defectos del delegado por separado en memoria. El alcance de esta entrega fue la auditoría y la documentación del plan.
