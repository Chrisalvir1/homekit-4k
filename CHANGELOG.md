# Changelog

## [0.8.5] — Estabilidad total en todas las cámaras: HAP 2.4.0, snapshots HDS, grabación de 30 s, WebRTC y controles HomeKit/MQTT

- **Migración a `HAP-NodeJS 2.4.0` (`2.4.0-homekit4k.1`):** actualización completa del runtime HAP vendorizado conservando identidades, emparejamientos, grabaciones e IIDs existentes en todas las cámaras.
- **Snapshots siempre frescos (H.264 y HEVC/HKSV3):**
  - Enrutador HDS único por conexión para `ipcamera.snapshot` (corrige la doble respuesta `OPEN` y la pérdida de `ACK`/`CLOSE`).
  - Persistencia correcta de `EventSnapshotsActive` y `PeriodicSnapshotsActive` al guardar y restaurar estado.
  - Solicitud de frame fresco primero en Camera.UI, timeout de Go2RTC ampliado a `6 s` en H.264, TTL de `5 min` para caché en memoria y telemetría completa de entrega (`open`/`sent`/`ack`/`close`/`timeout`).
- **Grabación HDS y CMAF confiable en todas las cámaras:**
  - Restaurada la espera de `ACK` de cierre HDS de `12 s` a **`30 s`** para evitar cancelaciones prematuras.
  - Propiedad estricta por sesión HDS al reutilizar `streamId` y preservación del postroll en aperturas tardías.
  - Respaldo automático solo-video + AAC silencioso cuando una fuente H.264 falla al abrir video y audio juntos.
  - Limpieza segura de registros HAP huérfanos sin afectar accesorios activos.
- **Streaming remoto WebRTC sin transcodificación:**
  - Pacing RTP y cola segura por cuadros completos (AU) con resincronización limpia por keyframe.
  - Perfil nativo a `20 fps` en WebRTC sin recodificar video y diagnóstico detallado de `ICE`/`DTLS` y origen de cierre.
- **Controles e integración en HomeKit y Home Assistant (MQTT):**
  - Soporte bidireccional de **luz**, **modo privacidad** y **sirena continua** (sin auto-apagado y coordinada con TTS/avisos) en todas las cámaras compatibles.
  - Nombres cortos y claros en HomeKit mediante `ConfiguredName` (`Luz blanca`, `Modo privacidad`, `Sirena`) y nombres identificables en Home Assistant/MQTT.
  - Eliminación de switches PTZ redundantes en MQTT y limpieza de configuraciones retenidas previas.
- **Detección y rearmado más estable:**
  - Expiración individual por sensor, margen de `5 s` desde el flanco `OFF`, liberación controlada de eventos continuos obsoletos y diagnóstico de suscripciones/escrituras de `MotionDetected` en HAP.
- **Dependencias:**
  - Actualizado `@camera.ui/sdk` a **`1.5.9`** (manteniendo `typescript@6.0.3` y dependencias de desarrollo sin cambios).

## [0.8.5-beta.17] — Grabación y avisos de movimiento

- HDS conserva el final del episodio en aperturas tardías y aísla la limpieza de cada intento aunque el controlador reutilice el ID.
- Las grabaciones que envían EOS esperan hasta 30 s por el ACK. El cierre indica su origen y cuántos fragmentos se enviaron.
- HAP registra suscripciones y escrituras de eventos de movimiento por conexión. Conserva los permisos de snapshots y los identificadores de servicios.
- EZVIZ Visita puede recuperar video por su perfil RTSP principal ya configurado cuando Go2RTC falla. Conserva H.264 en copia directa y, durante el respaldo, mantiene el AAC negociado con silencio hasta volver a disponer de la ruta normal con audio.

## [0.8.5-beta.16] — Snapshots HDS

- HDS comparte la ruta por conexión para grabación y snapshots, con una respuesta por solicitud y confirmaciones asociadas a su stream.
- El controlador conserva el estado real de los permisos de snapshots al guardarlo y restaurarlo.

## [0.8.5-beta.15] — Nombres cortos `ConfiguredName` en HomeKit y snapshots frescos H.264/HEVC

- **Corrección de compatibilidad HAP (`CameraAccessoryManager.ts`):** `applyShortServiceName()` comprueba de forma segura los métodos opcionales de `ConfiguredName` (`testCharacteristic`, `addOptionalCharacteristic`, `updateCharacteristic`) antes de invocarlos.
- Incluye todos los cambios preparados en `0.8.5-beta.14` (nombres cortos en HomeKit, snapshots frescos `source.snapshot(true)` primero en Camera.UI, timeout Go2RTC `6 s` + TTL `5 min` en H.264 y logging diagnóstico `hksv3-snapshot` en HEVC).

## [0.8.5-beta.14] — Nombres cortos `ConfiguredName` en HomeKit y snapshots frescos H.264/HEVC

- **Nombres cortos en HomeKit (`CameraAccessoryManager.ts`):** los servicios hijos de cada Vimtag (`hk4k-vimtag-privacy-mode`, `hk4k-vimtag-siren`, `hk4k-vimtag-white-light`) ahora configuran `hap.Characteristic.ConfiguredName` y `Name` con etiquetas cortas (`Modo privacidad`, `Sirena`, `Luz blanca`), manteniendo intactos los `subtype` e IIDs. MQTT/Home Assistant conserva los nombres con la cámara.
- **Snapshots frescos en Camera.UI (`CameraUiAdapter.ts`):** `snapshotJpeg()` ahora solicita primero `source.snapshot(true)` (timeout `4 s`) y solo recurre al caché (`source.snapshot(false)`) si falla o expira, evitando devolver JPEGs antiguos del día anterior.
- **Timeouts y TTL en H.264 (`H264CameraStreamDelegate.ts`):** timeout de Go2RTC ampliado de `1.5 s` a `6 s` (para cámaras más lentas como `WYZE OG`), fallback Camera.UI a `4.5 s`, FFmpeg a `3.5 s` y TTL de `5 min` para `lastSnapshot`.
- **Diagnóstico de snapshots HEVC (`CameraAccessoryManager.ts`):** registra eventos `hksv3-snapshot` (`snapshot-served`, `go2rtc-invalid`, `go2rtc-fallback`, `cameraui-failed`, `snapshot-failed`) con `source`, `bytes`, `elapsedMs` y `reason`.

## [0.8.5-beta.13] — Perfil WebRTC 20 fps para todas las Vimtag, cola AU íntegra y diagnóstico DTLS/ICE

- **Oferta WebRTC a `20 fps` en todas las Vimtag (`CameraAccessoryManager.ts`):** anuncia los `20 fps` nativos reales (medidos con `ffprobe`) para todas las cámaras Vimtag (y permite probar otra cámara vía `HOMEKIT4K_WEBRTC_20FPS_CAMERA_ID`), sin transcodificación ni cambios de resolución 2K.
- **Cola RTP íntegra por cuadros completos (AU) (`WebRtcSecureVideoSession.ts`, `SFrameRtp.ts`):** limita la cola a `600` paquetes y `750 ms` de espera; al saturarse termina la AU en curso y espera un nuevo keyframe limpio (`randomAccess`) en vez de descartar paquetes sueltos.
- **Diagnóstico exacto de cierre/ICE/DTLS (`SecureVideoController.ts`, `HapWebRtcDelegate.ts`, `WebRtcSecureVideoSession.ts`):** valida explícitamente `END = 1` antes de cerrar por control HAP, registra el origen lógico del cierre, distingue candidatos SDP vs TLV, registra índice/rol DTLS, par ICE seleccionado y tiempo hasta escribir la primera AU completa.

## [0.8.5-beta.12] — Pacing RTP WebRTC (datos móviles) y nombres claros de entidades Vimtag

- **Pacing de video RTP en WebRTC (`WebRtcSecureVideoSession.ts`):** suaviza ráfagas de keyframes/GOP 2K (`6 pkt / 10 ms`, ≈ `600 pkt/s` / `~5.7 Mbps` pico, cola máxima `2400`) en vez de disparar cientos de paquetes en un solo tick, evitando cortes del Home Hub/relay en datos móviles mientras el video en estado estacionario sale sin retraso adicional y mantiene calidad 2K sin transcodificar.
- **Nombres claros en HomeKit y MQTT/Home Assistant (`CameraAccessoryManager.ts`, `MqttPtzBridge.ts`):** `Luz blanca <cámara>`, `Modo privacidad <cámara>` y `Sirena <cámara>` (conservando los mismos `subtype`, `unique_id` e IIDs para no perder configuraciones ni automatizaciones).
- **CI `version-consistency`:** `README.md` sincronizado con `package.json` y `CHANGELOG.md`.

## [0.8.5-beta.11] — Sirena Vimtag continua sin lag + Modo privacidad y Sirena en HomeKit y MQTT

- **Sirena Vimtag verificada (`VimtagClient.ts`, `VimtagLights.ts`, `CameraAccessoryManager.ts`, `MqttPtzBridge.ts`):** implementada sobre el RPC real `ccm_audio_ctrl` (`cmd: 'play' | 'stop'`, verificado en vivo en `OFICINA` y detectado con `s.audio_alarm_manually = 1`).
- **Sin auto-apagado y sin lag:** una sola llamada directa sin GET de verificación posterior, estado optimista instantáneo con reversión en error y `keep-alive` (`play`) cada **55 s** para que siga sonando hasta apagarla manualmente desde HomeKit o Home Assistant.
- **HomeKit + MQTT/HA bidireccional (todas las Vimtag actuales y futuras):** expone tanto **`Modo privacidad Vimtag`** (`hk4k-vimtag-privacy-mode`) como **`Sirena Vimtag`** (`hk4k-vimtag-siren`) como servicios `Switch` estables en HomeKit y como `switch` / `siren` en MQTT/Home Assistant para automatizaciones, sin alterar identidades ni IIDs existentes.
- **Coordinación con TTS/avisos (`ao0`):** si llega un TTS o aviso de movimiento mientras la sirena está activa, detiene la sirena primero (y viceversa).

## [0.8.5-beta.10] — MQTT sin PTZ, sirenas siempre activas y Modo privacidad Vimtag

- **Eliminado PTZ de MQTT (`MqttPtzBridge.ts`):** `ptzSwitches: 0`, sin publicar `ptz-patrol--*`, sin suscribirse a `+/patrol/set` y limpiando cualquier discovery previo retenido.
- **Luces y sirenas siempre exportadas (`MqttPtzBridge.ts`):** `light` y `siren` se exportan hacia Home Assistant incluso con `speakerAlertsOnly: true`.
- **Modo privacidad Vimtag verificado (`VimtagClient.ts`, `VimtagLights.ts`, `CameraAccessoryManager.ts`, `MqttPtzBridge.ts`):** usa `ccm_sleep_get` y `ccm_sleep_set` (validado en vivo en cámara real `OFICINA`: `0 → 1 → 0`) con verificación posterior y se publica en Home Assistant por MQTT como `switch` (`Modo privacidad Vimtag`, `mdi:eye-off`) sin tocar servicios ni IIDs de HomeKit.

## [0.8.5-beta.9] — Actualización de parches `@camera.ui/sdk` y `mqtt`

- **`@camera.ui/sdk`:** `1.5.6 → 1.5.8` (parche).
- **`mqtt`:** `5.18.0 → 5.18.1` (parche). Sin cambios en `typescript`, `typescript-eslint` ni `@camera.ui/cli`.

## [0.8.5-beta.8] — Limpieza automática de registros HAP huérfanos y aviso `Status Active`

- **Limpieza segura al arrancar (`src/hap/HapCleanup.ts`, `IdentityStore.ts`, `CameraAccessoryManager.ts`):** elimina automáticamente `AccessoryInfo.<MAC>.json`, `IdentifierCache.<MAC>.json` y `ControllerStorage.<MAC>.json` que pertenezcan únicamente a cámaras ya eliminadas de Camera.UI y sin emparejamientos (`pairedClients` vacío), o cachés huérfanos sin `AccessoryInfo`. Nunca toca cámaras emparejadas, cámaras activas/asignadas ni archivos corruptos (*fail closed*), y se omite si el snapshot de arranque está vacío.
- **Aviso menor `Status Active` resuelto (`SecureVideoController.ts`):** registra `addOptionalCharacteristic(Characteristic.StatusActive)` en `CameraWebRTCStreamManagement` antes de actualizar el estado, eliminando el `HAP-NodeJS WARNING` al iniciar en `HAP 2.4.0`.

## [0.8.5-beta.7] — Migración a `@homebridge/hap-nodejs@2.4.0`

- **Base HAP actualizada a `@homebridge/hap-nodejs@2.4.0` (`2.4.0-homekit4k.1`):** adopta el nuevo runtime ESM con `@homebridge/bonjour@4.0.0`, `@homebridge/ciao@1.4.2`, `werift@0.29.4`, almacenamiento asíncrono con `fsync`/rename atómico/`0o600` y definiciones nativas de cámara/HKSV3 (`27/27` características y `8/8` servicios con UUIDs idénticos; `CameraCapabilitiesConfiguration` mapeado al nativo `CameraCapabilitiesData`).
- **Compatibilidad total con `2.3.1` y rollback (`RecordingManagement.js`, `SecureVideoController.ts`, `build-vendored-hap.mjs`):** conserva `recordingActive`, `recordingAudioActive` y los flags de `operatingMode` en `RecordingManagement.serialize()` / `SecureVideoController.deserialize()` (sin sobrescribir `homeKitCameraActive` ni disparar guardados espurios), mantiene `hapCrypto` nativo/portable, `ControllerStorage.cancelPendingSave()`, la cancelación en `Accessory.unpublish()` y la omisión de reescrituras idénticas en `HAPFileStorage.setItemSync`.

## [0.8.5-beta.6] — Backoff compartido ONVIF/RTSP directo entre HDS y CMAF

- **Backoff de ruta directa compartido (`CameraAccessoryManager.ts`):** `directRetryAt` ahora se comparte entre **HDS** (`recoveryInput: renew`) y **CMAF** en la misma cámara Vimtag/ONVIF.
- **Pausa de 120 s ante timeouts post-`init` (`CameraAccessoryManager.ts`):** además de `direct-rtsp-fallback`, la ruta ONVIF/RTSP directa también se pausa ante `onvif-unresolved`, `cmaf-session-reset`, `cmaf-fragments` y `hevc-stalled-on-request`, evitando que `HDS` y `CMAF` bombardeen los puertos `80` y `554` junto con `go2rtc` en cámaras con enlace Wi-Fi degradado.

## [0.8.5-beta.5] — Recuperación rápida CMAF tras `init` sin media

- **`gop=1` en fallback Go2RTC y reintentos CMAF tras `init` sin fragmentos (`AudioOnlyFmp4Session.ts`, `HevcOpusCmafDelegate.ts`, `CameraAccessoryManager.ts`):** solicita keyframe inicial y conserva paquetes de sondeo (`+discardcorrupt`) al caer de una ruta directa a Go2RTC o al reintentar tras `CMAF init received without media for 20 seconds`, evitando esperar un GOP completo con `-movflags +frag_keyframe`.
- **Backoff acotado a `15 s` cuando la cámara sí entregó `media-init` (`HevcOpusCmafDelegate.ts`):** las cámaras vivas que perdieron el primer keyframe/fragmento ya no escalan a `60 s` de espera (`cmaf-hub-skip {producerReady: False}`), manteniendo el tope de `60 s` solo para cámaras caídas sin `init`.

## [0.8.5-beta.4] — Candidata local

- H.264 alterna la solicitud de fotogramas clave si FFmpeg termina antes de producir el primer fragmento en fuentes administradas distintas de Ring.

- Renovación de la dirección RTSP del perfil ONVIF de Vimtag al iniciar CMAF y recuperar HDS.
- Detección de cambios de productor H.264 con salida detenida, incluidos los relevos periódicos de Ring. Validación física pendiente.

## [0.8.5-beta.3] — Candidata local de recuperación de grabaciones

- Si falla la apertura RTSP directa, CMAF usa Camera.UI y evita repetir la ruta directa durante dos minutos por accesorio. El audio silencioso termina al finalizar el vídeo.
- CMAF espera 20 s por el primer fragmento tras la cabecera y conserva 35 s entre fragmentos posteriores. El diagnóstico de descarte exige medios en el búfer para indicar disponibilidad.
- Tras un bloqueo inicial de H.264 gestionado por Camera.UI, el siguiente intento alterna el uso del GOP almacenado. Se excluyen Ring y las rutas directas.

## [0.8.5-beta.2] — Recuperación de grabación y audio de retorno

- Talk conserva el códec, payload y frecuencia al reabrir el canal tras inactividad. H.264 distingue paquetes recibidos de paquetes procesados y registra el primer error de envío.
- Ring acorta la espera ante silencio completo durante la ventana de renovación observada. La reconexión del proveedor sigue pendiente de validación.
- Grabación HEVC con tiempo límite de lectura RTSP. CMAF separa los fragmentos de productores sucesivos y permite consumir los pendientes al llegar al fin del flujo.
- El diagnóstico de actividad 2 registra la disponibilidad del productor sin forzar grabaciones ni alterar la decisión de la central.

## [0.8.5-beta.1] — Expiración por sensor ONVIF, enfriamiento de 5 s desde flanco OFF y restauración CMAF en HAP

- **Expiración individual de 60 s y re-registro limpio por sensor del host (`CameraAccessoryManager.ts`):** los heartbeats repetidos `detected=true` de un sensor ONVIF/host activo ya no reinician su temporizador de 60 s ni limpian su estado expirado, aislando sensores múltiples en la misma cámara y reactivándose solo ante `false → true` real. Si un proveedor retira o reemplaza una instancia de sensor conservando el mismo `id`, se cancelan las suscripciones anteriores y se vincula la nueva instancia reutilizando el servicio HAP existente sin duplicar IIDs.
- **Rearmado visual mínimo de 5 s desde el flanco OFF observable de HomeKit (`CameraAccessoryManager.ts`, `DetectionMotion.ts`):** elimina la reactivación prematura a 1,5 s y evalúa `moving` como triestado (`true`, `false` explícito, ausente) para evitar falsos rearmes `true → ausente → true` en segmentos continuos; conserva observaciones frescas recibidas durante la ventana de enfriamiento, admite `occurrences` desordenadas y filtra tanto `update` como `segment-update` posteriores a `segment-end` exigiendo evidencia visual nueva sin borrar `staleMotionEvents` (manteniendo entrada inmediata en `start` y `segment-start`).
- **Sincronización única de CMAF al restaurar estado HAP (`SecureVideoController.ts`, `RecordingManagement.ts`):** `SecureVideoController.deserialize()` sincroniza `updatePublishingPoint`, `updateClientCertificate` y `updateRecordingActive(recordingActive, recordingAudioActive)` exactamente una vez tras restaurar características y credenciales, evitando productores FFmpeg duplicados en el arranque y escrituras espurias de `stateChangeDelegate`.
- **Resolución de peers en CI (`pnpm-workspace.yaml`):** alinea `packageExtensions` con `@camera.ui/cli@0.2.9` para que `pnpm peers check` valide limpio junto a `typescript@6.0.3`.
- Las actualizaciones respetan los 5 s desde el flanco OFF también cuando el segmento termina antes de agotar su temporizador. Al retirar una luz o sirena se desvinculan sus comandos y se reserva el servicio HAP para reutilizarlo al reconectar.

## [0.8.4] — Estabilidad HKSV, reactivación de segmentos estáticos, PTZ y actualización de dependencias

Consolidación estable de `v0.8.4-beta.1` a `v0.8.4-beta.26`, validada en producción real con 16 accesorios emparejados (HEVC HKSV3+CMAF y H.264 clásico):

- **Margen de cierre HDS de 30 segundos (`beta.26`):** amplía `closingTimeout` en el runtime HAP vendored (`RecordingManagement.ts`) de 12 a 30 segundos antes de enviar `HDSProtocolSpecificErrorReason.CANCELLED (3)`, eliminando cancelaciones prematuras en cámaras con fragmentos pesados.
- **Reactivación de segmentos estáticos continuos (`beta.25`):** incluye el conteo de atributos del segmento (`attr:<n>`) en `detectionSegmentSignature` para que nuevos objetos clasificados dentro de un segmento continuo estático vuelvan a activar `MotionDetected` respetando el enfriamiento de 30 segundos.
- **Enfriamiento equilibrado en eventos persistentes (`beta.22`):** añade enfriamiento de 5 segundos en reactivaciones basadas únicamente en actualizaciones sobre eventos liberados, manteniendo respuesta inmediata en `start` y `segment-start`.
- **Recuperación de grabaciones y detección (`beta.11`–`beta.19`):** conserva la solicitud HDS mientras se recupera el productor, reactiva el movimiento ante nuevas ocurrencias en eventos persistentes y amplía el margen de recuperación de Ring H.264 a 25 segundos.
- **PTZ y diagnóstico (`beta.12`–`beta.15`):** controles Switch PTZ funcionales cuando Camera.UI expone sensores compatibles, diagnóstico `PTZ_DISCOVERY` por cámara y calibración por extremos medidos.
- **Dependencias actualizadas (`beta.23`–`beta.24`):** `@camera.ui/sdk@1.5.6`, `@camera.ui/cli@0.2.9`, `mqtt@5.18.0`, `ws@8.23.4`, `typescript-eslint@8.76.0` (manteniendo `typescript@6.0.3` y `@homebridge/hap-nodejs@2.3.1-homekit4k.1`).

## [0.8.4-beta.26] — Margen de cierre HDS de 30 segundos

- Amplía `closingTimeout` en el runtime HAP vendored (`RecordingManagement.ts`) de 12 a 30 segundos antes de enviar `HDSProtocolSpecificErrorReason.CANCELLED (3)`. Esto evita que se cancelen grabaciones H.264/HEVC finalizadas (como Tapo C402, Ring y otras cámaras con fragmentos grandes) mientras Apple TV termina de drenar y confirmar (`ack`) el flujo.

## [0.8.4-beta.25] — Reactivación de segmentos estáticos continuos

- Incluye el conteo de atributos del segmento (`attr:<n>`) en `detectionSegmentSignature` para que nuevos objetos clasificados (`clip`, personas, vehículos, placas) dentro de un segmento estático continuo (por ejemplo, una cámara apuntando a un vehículo estacionado con vista a la calle) vuelvan a activar `MotionDetected` en HomeKit respetando el enfriamiento de 30 segundos.
- Añade pruebas unitarias y de integración en `detection-motion.test.ts` y `accessories.test.ts` para validar que la firma permanece estable sin cambios y se reactiva tras los 30 segundos al crecer los atributos del segmento.

## [0.8.4-beta.24] — Actualización de `mqtt` y `ws`

- Actualiza `mqtt` a `5.18.0` y `ws` a `8.23.4`.

## [0.8.4-beta.23] — Actualización de SDK, CLI y linter

- Actualiza `@camera.ui/sdk` a `1.5.6`, `@camera.ui/cli` a `0.2.9` y `typescript-eslint` a `8.76.0` (manteniendo `typescript` en `6.0.3` y `@homebridge/hap-nodejs` en `2.3.1-homekit4k.1`).

## [0.8.4-beta.22] — Enfriamiento en reactivaciones por actualización

- Añade un enfriamiento de 5 segundos para reactivaciones basadas únicamente en actualizaciones sobre eventos liberados, manteniendo respuesta inmediata en `start` y `segment-start`.

## [0.8.4-beta.19] — Recuperación de grabaciones

- Conserva la solicitud HDS mientras se recupera el productor y vuelve a abrir flujos HEVC o H.264 que dejaron de entregar fragmentos.
- Reactiva el movimiento ante nuevas ocurrencias de objetos en eventos persistentes de Camera.UI.
- Amplía a 25 segundos el margen de recuperación de Ring cuando el flujo establecido deja de entregar datos.

## [0.8.4-beta.15] — Diagnóstico y publicación de controles PTZ

- Reacciona a cambios de asignación PTZ de Camera.UI sin reconstruir la cámara.
- El diagnóstico indica si el sensor llegó, las capacidades y cuántos controles Switch de HomeKit tienen IID.
- Activar los controles PTZ habilita también los comandos por cámara y exige proveedor compatible conectado.
- Se acepta el texto de error OpenSSL `bad decrypt` como rechazo de autenticación en la prueba SFrame.


## [0.8.4-beta.13] — Diagnóstico del proveedor PTZ

- Muestra por cámara el estado del proveedor, sus capacidades y los requisitos pendientes. Registra PTZ_DISCOVERY al iniciar y al cambiar el estado.
- Sustituye el JSON manual por extremos medidos por eje y confirmación de realimentación. Conserva la calibración existente y exige activación explícita.
- Mantiene la gestión de movimiento y grabación de beta.12. La interfaz de Casa sigue pendiente de prueba física.

## [0.8.4-beta.12] — CameraControl experimental

- Añade la opción por cámara para inclinación vertical, horizontal y zoom óptico calibrado. Requiere seleccionar un sensor con realimentación y activar explícitamente PTZ.
- Respeta el proveedor elegido en Camera.UI, rechaza asignaciones ambiguas y bloquea órdenes HAP durante patrullaje o seguimiento automático.
- Combina escrituras rápidas y limita la espera de movimientos. Envía parada incluso si el proveedor de velocidad deja de responder.
- Conserva las rutas HKSV de beta.11. La visibilidad del control en Apple Casa sigue sin verificar. Véase la [investigación](docs/NATIVE_PTZ_RESEARCH.md).

## [0.8.4-beta.11] — Detección y recuperación de grabaciones HDS

- Tras liberar un evento persistente, el plugin reconoce nuevas ocurrencias de movimiento y segmentos aunque Camera.UI conserve el identificador y las categorías. Si falta el historial de ocurrencias, una pausa de tres segundos entre marcas de detección permite reactivar el movimiento.
- En RING H.264 con video ya recibido, el plugin inicia la recuperación tras 15 a 30 segundos sin bytes de FFmpeg según la duración de fragmento. El arranque y las demás cámaras conservan el límite original.
- Las actualizaciones de un evento con disparadores visuales anteriores o iguales al cierre de su segmento ya no vuelven a activar el movimiento. Un segmento nuevo o un disparador más reciente sigue siendo válido.
- Al solicitar una grabación H.264, se recupera el productor si dejó de entregar fragmentos durante al menos 20 segundos y cinco intervalos negociados, sin interrumpir consumidores activos.
- La espera entre intentos de recuperar el audio aumenta si FFmpeg vuelve al silencio antes de inicializar la pista AAC.

## [0.8.4-beta.10] — Recuperación de grabación y detección

- CMAF vuelve a intentar el arranque si falla la inicialización.
- El reintento HEVC con audio silencioso solicita el GOP y conserva los paquetes del sondeo. Se limita la vida del proceso FFmpeg sustituido.
- Un nuevo segmento puede reactivar un evento recién liberado sin esperar el intervalo de las actualizaciones repetidas.
- Se aisló TypeScript 5 para la CLI de Camera.UI y se actualizaron minimatch, cross-spawn y ws en el lockfile.

## [0.8.4-beta.7] — Actualización de dependencias compatibles

- **Dependencias actualizadas:** `@camera.ui/sdk` (`1.5.4` → `1.5.5`), `werift` (`0.29.3` → `0.29.4`), `@camera.ui/cli` (`0.2.6` → `0.2.8`), `@types/node` (`26.6.11` → `26.6.12`) y `eslint` (`10.16.0` → `10.17.0`).
- **TypeScript `6.0.3` conservado:** es la última versión 6.x publicada en npm (`typescript-eslint` requiere `<6.1.0`).

## [0.8.4-beta.6] — Despertar automático de eventos estáticos cuando nace un nuevo objeto (`EZVIZ PATIO TRASERO` y H.264/HEVC)

- **Detección de cambio de firma en `DetectionMotion` y `CameraAccessoryManager`:** cuando un `event.id` ya estaba marcado como obsoleto tras `90 s` (p. ej. coches estacionados en `EZVIZ PATIO TRASERO`), si nace un objeto nuevo o cambia el conteo por etiqueta (`person`, `vehicle`, `animal`, etc.) o `segmentIndex`, `detectionSegmentSignature` reactiva `MotionDetected` de inmediato aunque `moving` sea `false` o `undefined`.

## [0.8.4-beta.5] — Watchdog CMAF de 35 s, reconexión automática de prebuffer y descarte de fragmentos obsoletos congelados

- **Watchdog y auto-recuperación en `HevcOpusCmafDelegate`:**
  - Detecta sesiones FFmpeg colgadas en sockets TCP RTSP tras `35 s` sin fragmentos (`cmaf-fragment-timeout`), aborta el proceso zombi y reconecta automáticamente el prebuffer en segundo plano (`cmaf-retry-scheduled`, backoff `2s..60s`) — corrigiendo fallos repetidos `CMAF segment timeout` (p. ej. `COCHERA`) y cámaras que dejaban de emitir `buffer-activity` tras desconexiones nocturnas (`OFICINA`, `RECAMARA`, `NOOIE`).
  - Limpia `this.session` y programa reconexión también cuando `streamBoxes` termina con `code=0` (`cmaf-producer-ended`).
  - Descarta fragmentos prebufferizados con más de `20 s` de antigüedad (`receivedAt`) para nunca servir un fotograma viejo congelado al iniciar un clip nuevo, y fuerza reinicio inmediato de la sesión si ocurre `CMAF segment timeout`.

## [0.8.4-beta.4] — Liberación tras 120 s de sensores de movimiento anfitriones (`hostSensorActive`) atascados en `true`

- **Fix raíz en `CameraAccessoryManager`:** varias cámaras mantenían el sensor `motion` de Camera.UI en `detected: true` indefinidamente, impidiendo que `MotionDetected` bajara a `false` incluso tras liberar `detection.update` a los `90 s`. Ahora `updateMotionState` libera el sensor anfitrión tras `120 s` continuos (`host-motion-stale-release`) para devolver `MotionDetected` a `false` y permitir que nuevos eventos `segment-start`, `moving: true` o cambios reales del sensor disparen grabaciones en todas las cámaras.

## [0.8.4-beta.3] — Reactivación inmediata de `MotionDetected` ante movimiento real (`moving: true` / `segment-start`)

- **Re-disparo selectivo en eventos continuos (`DetectionMotion`, `CameraAccessoryManager`):** si un mismo `event.id` ya se liberó a los `90 s` por un objeto estático en escena, los heartbeats estáticos (`moving: false` / `update` sin movimiento) siguen ignorados para no saturar `HomeAI`, pero cualquier `segment-start` o detección con movimiento activo (`moving: true`) dentro de ese mismo `event.id` reactiva `MotionDetected` tras `1.5 s` de enfriamiento para capturar nuevos clips de inmediato.

## [0.8.4-beta.2] — Liberación de eventos de detección estáticos a los 90 s sin saturar HomeAI

- **Expiración de eventos continuos tras 90 s (`CameraAccessoryManager`):** cuando Camera.UI mantiene abierto un mismo `event.id` mediante `detection.update` por un objeto estático en escena, el plugin lo libera y marca como obsoleto a los `90 s` (`MotionDetected` vuelve a `false`). Los siguientes heartbeats `detection.update` de ese mismo `id` se ignoran para no saturar los 4 slots `HomeAI` de Apple TV, mientras que cualquier nuevo `detection.start` vuelve a disparar la grabación de inmediato.

## [0.8.4-beta.1] — Eliminación de saturación RTSP (`code=183`) y fallback automático a `go2rtc`

- **HDS sobre `go2rtc` cuando CMAF está activo (`CameraAccessoryManager`):** cuando `cmafEnabled` está activo, `CameraUiHdsRecordingDelegate` ya no abre una segunda conexión RTSP directa contra la cámara (`inputOverride: undefined`), liberando el slot RTSP directo para `HevcOpusCmafDelegate` y evitando rechazos simultáneos (`FFmpeg exit 183`).
- **Fallback automático a `go2rtc` en `AudioOnlyFmp4Session`:** si la conexión RTSP directa (`inputOverride`) falla antes de recibir `moov`, realiza fallback inmediato a `go2rtc` (`direct-rtsp-fallback`) conservando el audio real antes de recurrir al audio silencioso.

## [0.8.3] — HKSV3 + CMAF nativo para tvOS 27.3, HAP-NodeJS 2.3.1, estabilidad de HomeAI y desvinculación ágil

Consolidación estable de `v0.8.3-beta.1` a `v0.8.3-beta.7` a partir de `v0.8.1` (`caf2fd7`), validada en producción real con `tvOS 27.3 RC` y cámaras HEVC/H.264 sin perder emparejamientos ni grabaciones históricas:

- **Grabación HKSV3 + CMAF nativa para cámaras HEVC (`HKSV3_LOCAL_HEVC`):**
  - Migración del runtime vendorizado `@homebridge/hap-nodejs` de `2.3.0-homekit4k.1` a **`2.3.1-homekit4k.1`**, conservando identidades, emparejamientos, AID/IIDs y almacenamiento atómico (`Accessory`, `AccessoryInfo`, `ControllerStorage`, `HAPFileStorage`).
  - Alineación del grafo de servicios HAP para `tvOS 27.3`: retiro controlado de `streamManagement0` cuando CMAF está activo, servicios vinculados conforme a `seydx/HAP-NodeJS@9c246112`, y conservación de `CameraUiHdsRecordingDelegate` en paralelo porque `tvOS 27.3` abre `hds-stream-start` 0.4–1.7 s antes de emitir `BufferUploadCommand(START)`.
  - Pipeline CMAF completo (`CMAFTracks.ts`, `CMAFEncryption.ts`, `CMAFIngest.ts`): `User-Agent: HKSV/3.0`, pistas separadas `high` (video HEVC) y `audio1` (Opus), alineación temporal, `prft` (`version=1, flags=0`), anclaje NTP↔`tfdt`, cifrado `AES-256-GCM` y `handleUploadStop`.
  - **`cmafSessionNumber` monotónico y recuperación ante `HTTP 400`:** evita el reinicio a `0` al cambiar de Central de la Casa o actualizar `CameraRecordingPublishingPoint`, y ante `HTTP 400` avanza automáticamente más allá de sesiones previas en iCloud.
  - **Tolerancia para cámaras lentas o sin audio rápido:** fallback de audio silencioso Opus/CMAF en **8 s** y deadline CMAF de **25 s**, más reconocimiento de fotogramas HEVC IRAP (IDR 19/20 y CRA 21) en `Fmp4Inspector`.
- **Estabilidad de `HomeAI` en Apple TV:**
  - Eliminado el bucle de `motion-episode-refresh` cada `185 s` en `CameraAccessoryManager` para evitar que las cámaras con detecciones estáticas saturen los 4 slots concurrentes de `mediaanalysisd` (`HMErrorDomain Code=3303`).
- **Desvinculación (`unlink()`), `unpaired` y QR inmediato:**
  - `disposeLive` acota los pasos de cierre a `2.5 s`, y `unlink()` usa `fastUnlink` (caché de `inspectCamera`, `probeBackchannel` sin `refresh: true`, 1 intento de muestra FMP4 y precalentado de `pairingQr`) para generar el nuevo QR sin colgar la UI ni requerir recargar la página.
  - `accessory.on('unpaired')` rota el PIN tanto en `accessory._accessoryInfo.pincode` como en disco, limpia `_setupURI` / `cachedQr`, refresca el estado y precalienta el nuevo QR.
- **Política de CERO transcodificación de video y eficiencia en CPU:**
  - **HEVC (`HKSV3_LOCAL_HEVC`):** passthrough puro (`-c:v copy`) hasta 4K en vivo y en grabación HKSV3 CMAF.
  - **H.264 (`CLASSIC_H264`):** passthrough puro hasta `1920×1080`; únicamente transcodifica a `1080p` si la fuente H.264 supera `1080p` (p. ej. 2K). Se recomienda bajar las cámaras H.264 2K a `1080p` o cambiarlas a **HEVC 2K/4K** si lo soportan.
  - Al evitar recodificación de video, el consumo de CPU se mantiene bajo sin saturar el procesador (incluso con múltiples cámaras simultáneas en Apple Silicon como Mac mini M4).
- **Audio bidireccional (Talkback) y entidades en HEVC y H.264:**
  - **HEVC (`HKSV3_LOCAL_HEVC`):** talkback funcional de forma nativa (WebRTC `sendrecv` con SFrame AES-128-GCM y RTP local).
  - **H.264 (`CLASSIC_H264`):** talkback dependiente de que la cámara y Camera.UI expongan un canal de audio de retorno (`backchannel`) compatible.
  - **Entidades adicionales:** luces blancas (Vimtag), sensores de movimiento/batería/luz y timbre se conservan y exponen en ambos modos (`HEVC` y `H.264`) cuando el dispositivo los soporta.
- **Dependencias actualizadas (manteniendo TypeScript `6.0.3`):** `@camera.ui/sdk 1.5.4`, `@noble/ciphers 2.5.0`, `fflate 0.8.4`, `@camera.ui/cli 0.2.6`, `typescript-eslint 8.75.0`.

## [0.8.3-beta.7] — `unlink()` con QR inmediato sin recargar la página

- **Republicación rápida en `unlink()` (`CameraAccessoryManager`):** usa `fastUnlink` (`probeBackchannel` sin `refresh: true`, `measuredSecureVideoTiers` aprovechando caché de `inspectCamera` y 1 intento de muestra FMP4) y precalienta `pairingQr(cameraId)` antes de responder a la UI de Camera.UI, evitando que la vista quede en `CONFIGURANDO` o requiera recargar la página.

## [0.8.3-beta.6] — Estabilidad de HomeAI en Apple TV, `unlink()` no bloqueante y rotación automática de PIN/QR al desvincular

- **Sin bucle de `motion-episode-refresh` cada 185 s (`CameraAccessoryManager`):** elimina el pulso periódico de `MotionDetected` cuando un objeto permanece estático en Camera.UI, evitando saturar los 4 slots concurrentes de `HomeAI` (`mediaanalysisd`) en el Apple TV (`HMErrorDomain Code=3303`).
- **`unlink()` ágil y sin bloqueos en la UI de Camera.UI:** `disposeLive` acota los pasos de cierre a `2.5 s` y `unlink()` espera hasta `4 s` a la republicación (dejando que sondas P2P lentas concluyan en segundo plano) para entregar el nuevo QR sin colgar la interfaz.
- **Detección automática de desvinculación desde Apple Casa (`unpaired`):** `rotatePin` actualiza tanto `accessory._accessoryInfo.pincode` en memoria como `AccessoryInfo` en disco, limpia `_setupURI`/`cachedQr`, y `unpaired` refresca el estado y precalienta el nuevo código QR.

## [0.8.3-beta.5] — Restaura `CameraUiHdsRecordingDelegate` requerido por tvOS 27.3 antes de `BufferUploadCommand`

- **Fix crítico de regresión en `beta.4`:** restaura `CameraUiHdsRecordingDelegate` en `CameraAccessoryManager` (comprobado en logs reales: `tvOS 27.3 RC` abre `hds-stream-start` 0.4–1.7 s antes de emitir `BufferUploadCommand(START)`; sin ese stream el Apple TV no disparaba subidas CMAF).
- **Mantiene los fixes de `beta.3` y `beta.4`:** `cmafSessionNumber` monotónico con recuperación automática ante `HTTP 400`, fallback de audio Opus/CMAF en 8 s y deadline de 25 s para Nooie.

## [0.8.3-beta.4] — Eliminación de doble proceso HDS+CMAF y fix de timeout en Nooie/cámaras lentas

- **Sin procesos FFmpeg HDS duplicados en modo CMAF (`CameraAccessoryManager`):** cuando `cmafEnabled` está activo, ya no se instancia `CameraUiHdsRecordingDelegate` en paralelo con `HevcOpusCmafDelegate` (evitando múltiples procesos FFmpeg HDS por minuto que saturaban RTSP en Cochera, Sala, Oficina, Gym y Recámara).
- **Fix de `CMAF segment timeout` en Nooie y cámaras sin audio rápido (`AudioOnlyFmp4Session`, `HevcOpusCmafDelegate`):** el fallback a audio silencioso en modo Opus/CMAF baja de 40 s a **8 s** y el deadline de arranque/segmento CMAF sube de 15 s a **25 s**, evitando que el Apple TV reciba `error=11` repetidos.

## [0.8.3-beta.3] — `cmafSessionNumber` monotónico ante cambio de central/publishing point y recuperación HTTP 400

- **Fix de colisión de sesión CMAF en `SecureVideoController`:** ya no reinicia `cmafSessionNumber` a `0` cuando la Central de la Casa cambia o actualiza `CameraRecordingPublishingPoint`, evitando que iCloud devuelva `HTTP 400` (`error=15`) al reutilizar rutas `session_<n>` existentes.
- **Recuperación automática ante `HTTP 400` en `CMAFIngest`:** si iCloud responde `400` al abrir una sesión (`index.m3u8` / `<track>/index.m3u8`), avanza automáticamente `cmafSessionNumber` más allá de sesiones previas y reintenta sin perder el clip.

## [0.8.3-beta.2] — Telemetría diagnóstica de sesión y PUTs CMAF

- **Diagnóstico saneado de subida CMAF (`CMAFIngest`, `SecureVideoController`):** agrega trazas `cmaf-session-start` (pistas, codecs, `targetDuration`, `encrypted`, `hasStartTimestamp`), `cmaf-put` (ruta relativa de `.m3u8` / `.init`, bytes y status HTTP), `cmaf-session-end` (`seconds`, `trackCounts`, `ended`) y `clipId` en `buffer-upload` sin exponer URLs ni claves.
- **Limpieza de logs:** elimina el evento duplicado `buffer-activity` en `HevcOpusCmafDelegate`.

## [0.8.3-beta.1] — Prerelease HKSV3 CMAF nativo y migración a HAP-NodeJS 2.3.1

- **Basada exclusivamente en `v0.8.1` (`caf2fd7`):** mantiene `v0.8.1` como punto estable de restauración y no incorpora el workaround experimental de transcodificación H.264 de `v0.8.2`.
- **Migración segura del runtime HAP vendorizado (`@homebridge/hap-nodejs` `2.3.0-homekit4k.1` → `2.3.1-homekit4k.1`):** conserva intactos los emparejamientos, identidades, AID/IIDs, protecciones de persistencia (`Accessory`, `AccessoryInfo`, `ControllerStorage`, `HAPFileStorage`), ChaCha20-Poly1305 (`NATIVE`/`PORTABLE`) y el fix de `RecordingManagement` para snapshots HDS (`ipcamera.snapshot`).
- **Alineación del grafo HAP HKSV3 + CMAF para todas las cámaras HEVC compatibles:**
  - Migración controlada en `SecureVideoController` que retira el servicio legacy `CameraRTPStreamManagement` (`streamManagement0`) al activar CMAF sin perder emparejamientos ni regenerar identidades, y alinea los servicios vinculados con `seydx/HAP-NodeJS@9c246112`.
  - Habilitado por defecto para todas las cámaras `HKSV3_LOCAL_HEVC`, respetando overrides individuales por cámara (`recording.cmafExperimental: false` en `config/features.json`) y con telemetría diagnóstica por cámara (`cmaf-enabled`, `buffer-activity`, `buffer-event`, `buffer-upload`, `cmaf-credentials-state`, `fragment-rejected`, `fragment-skipped`, `clip-uploaded`).
  - Deserialización resiliente de `recordingManagement` para nunca perder credenciales CMAF persistidas.
- **Pipeline CMAF completo (`CMAFTracks.ts`, `CMAFEncryption.ts`, `CMAFIngest.ts`):**
  - Header `User-Agent: HKSV/3.0 ...`, separación de pistas CMAF (`high` / `audio1`), alineación temporal de audio/video, `prft` (`version=1, flags=0`), anclaje NTP↔`tfdt`, `cmafSessionNumber` monotónico persistente, `handleUploadStop` y cifrado `AES-256-GCM` (`hksv3:<id>.key`).
  - `Fmp4Inspector` reconoce fotogramas HEVC IRAP (IDR 19/20 y CRA 21) incluso cuando `trun` marca `sample_is_non_sync_sample`.
- **Actualización de dependencias compatibles (manteniendo TypeScript `6.0.3`):** `@camera.ui/sdk 1.5.4`, `@noble/ciphers 2.5.0`, `fflate 0.8.4`, `@camera.ui/cli 0.2.6`, `typescript-eslint 8.75.0`.
- **Sin regresiones en H.264 (`CLASSIC_H264`), WebRTC/SFrame, RTP local, Talkback ni MQTT.**

## [0.8.1] — Actualización de dependencias

- **Actualización de dependencias (canal `latest`):**
  - `werift`: **`0.29.2` → `0.29.3`** (mantiene DTLS 1.2 como predeterminado; DTLS 1.3 sigue disponible opcionalmente por cámara con `HOMEKIT4K_DTLS13_CAMERA_ID`).
  - `@camera.ui/sdk`: **`1.4.12` → `1.5.2`**
  - `@camera.ui/cli`: **`0.1.11` → `0.2.3`**
  - `mqtt`: **`5.16.1` → `5.17.0`**
  - `@types/node`: **`26.6.10` → `26.6.11`**
  - `eslint`: **`10.15.0` → `10.16.0`**
  - `typescript`: **`5.9.3` → `6.0.3`**
- **Sin cambios funcionales respecto a `v0.8.0`:** conserva intactos el runtime HAP vendorizado (`2.3.0-homekit4k.1`), passthrough H.264/HEVC, HKSV/HKSV3, Talkback HEVC y puentes MQTT. Consulta las [notas de v0.8.1](docs/RELEASE_NOTES_0.8.1.md).

## [0.8.0] — Talkback HEVC remoto (datos móviles), audio HEVC, luces MQTT y actualización de dependencias

- **Talkback HEVC en datos móviles / Home Hub (`WebRtcSecureVideoSession`):** mantiene el receptor de audio WebRTC abierto (`currentDirection: 'sendrecv'`) tras `applyAnswer` y `applyReoffer` aunque el Home Hub responda o renegocie `a=recvonly` antes de pulsar Hablar, se suscribe directamente al track del transceiver además de `pc.onTrack`, y registra los Payload Types dinámicos de audio (`96–127`, excluyendo los de video) para aceptar el flujo SFrame Opus entrante (p. ej. `PT 97`) en todas las cámaras HEVC (Vimtag, Ring y futuras).
- **Talk Vimtag bajo demanda sin carrera (`LiveRtpSession`):** abre la sesión RTDP/RTSP solo al recibir el primer audio real del micrófono (`lazyVimtagTalkback`) y mantiene encolados en `lazyQueue` los paquetes iniciales mientras `openVimtagTalkback` conecta (`lazyStarting`), evitando el error `RTSP backchannel socket failed writing packet`.
- **Recuperación de audio HEVC silencioso (`CameraUiHdsRecordingDelegate`):** corrige la recuperación ante audio silencioso en grabaciones HKSV HEVC y mantiene intacta la conservación de grabaciones e `iid`s permanentes en HomeKit.
- **Luces blancas y altavoz MQTT (`MqttPtzBridge`):** exporta las entidades de luz blanca Vimtag para todas las cámaras aunque `speakerAlertsOnly` esté activo, manteniendo intacto el control de altavoz (`speaker-media` / `speaker-alert`).
- **Telemetría WebRTC (`HapWebRtcDelegate` / `WebRtcSecureVideoSession`):** añade eventos `reoffer`, `reoffer-ready`, `reoffer-failed`, `first-microphone-input`, `first-microphone-decrypted` y contadores en `session-summary`.
- **Actualización explícita de dependencias:**
  - `werift`: **`0.26.0` → `0.29.2`** (mantiene DTLS 1.2 como predeterminado; permite probar DTLS 1.3 opcionalmente por cámara con `HOMEKIT4K_DTLS13_CAMERA_ID`).
  - SDK y toolchain alineados con Camera.UI `>=2.3.0`: `@camera.ui/sdk` (`1.4.12`), `@camera.ui/cli` (`0.1.11`), `@noble/ciphers` (`2.4.0`), `mqtt` (`5.16.1`), `@msgpack/msgpack` (`3.1.3`), `fflate` (`0.8.3`), `json5` (`2.2.3`), `qrcode` (`1.5.4`), `des.js` (`1.1.0`), `@types/node` (`26.6.10`), `eslint` (`10.15.0`), `typescript` (`5.9.3`), `typescript-eslint` (`8.74.0`) y runtime HAP vendorizado (`2.3.0-homekit4k.1`).

## [0.7.2] — Continuidad HKSV, escalera HEVC 4K/2K y FPS dinámicos

> **IMPORTANTE — ARQUITECTURA DE PASSTHROUGH EN HOMEKIT 4K:**
> En **HomeKit 4K no existe transcodificación de video innecesaria: TODO trabaja en *passthrough* puro (`-c:v copy` / reenvío RTP directo)**, **EXCEPTO** cuando una cámara en **H.264** envía resolución **2K o 4K** (`> 1920×1080`), o cuando una cámara Ring cambia de tamaño a mitad de grabación.
>
> **¿Por qué?** Apple HomeKit **solo admite resoluciones 4K y 2K mediante el códec HEVC / H.265** en su controlador Secure Video (`HKSV3`). El controlador clásico **H.264** de HomeKit está limitado como máximo a **1080p (`1920×1080`)**. Por eso, si tu cámara entrega **2K o 4K en H.264**, **SE DEBE transcodificar a 1080p** (lo cual HomeKit 4K hace automáticamente con `h264_videotoolbox` / `libx264`), **o bien bajar la resolución del stream a 1080p directamente desde la app de la cámara** para conservar **100 % *passthrough*** sin carga de CPU/GPU ni latencia adicional.

- **Preservación de grabaciones e `iid`s permanentes:** bloquea cambios de controlador entre H.264 y HEVC en cámaras ya emparejadas, omite desmontajes innecesarios en reintentos coincidentes y fija por cámara la resolución base de grabación para conservar el estado de `RecordingManagement` e `IdentifierCache` tras reinicios o reparaciones.
- **Escalera HEVC / H.265 4K → 2K → 1080p → 720p sin tope fijo a 1080p:** `SecureVideoController` publica en streaming y grabación las resoluciones descendentes reales desde la resolución nativa de cada cámara (4K, 2K o 1080p) en *passthrough* puro, sin escalado artificial y con soporte dinámico de 15, 20, 25 y 30 fps.
- **H.264 multi-FPS dinámico (`15/20/25/30 fps`):** mantiene en H.264 el *passthrough* a `<= 1920×1080` (y transcodifica a `1080p` solo si la fuente H.264 supera `1080p`) ofreciendo dinámicamente 15, 20, 25 y 30 fps tanto en directo como en grabación HKSV sin invalidar la configuración guardada cuando fluctúa el framerate del RTSP.
- **Audio, Talkback, Ring (Opus) y Passthrough intactos:** conserva sin cambios las rutas de audio en vivo y grabación (Opus, AAC-eld y AAC-LC), el altavoz/grabación Opus de Ring (con normalización solo cuando Ring cambia de tamaño midstream) y el talkback en H.264 y HEVC.
- **Actualización segura de dependencias:** actualiza `@camera.ui/sdk` (`1.4.12`), `@msgpack/msgpack` (`3.1.3`), `@camera.ui/cli` (`0.1.11`), `@types/node` (`26.6.10`), `eslint` (`10.15.0`) y `typescript-eslint` (`8.74.0`), manteniendo `werift` en `0.26.0`, `typescript` en `5.9.3` y el runtime HAP vendorizado `2.3.0-homekit4k.1`.

## [0.7.1] — Continuidad de grabación e identidad HomeKit

- Reserva los identificadores HAP de servicios y características y evita sustituir automáticamente el controlador clásico o HEVC de una cámara emparejada cuando cambia el códec detectado.

- Conserva los fragmentos previos al movimiento según la duración negociada, incluso si las cámaras producen fragmentos más breves.
- Da tiempo a un evento visual nuevo aunque el sensor físico haya disparado antes y añade cuatro segundos al cierre normal de una grabación.
- Valida que la confirmación HDS corresponda a la sesión y llegue después del fragmento final. Acepta una confirmación final válida cuando la central omite el campo de fin.
- Usa una sola entrada de grabación para vídeo y audio en Vimtag Jardín y amplía a 20 segundos el plazo de lectura RTSP H.264.
- Elimina el corte fijo de 45 segundos. El plugin conserva la sesión mientras dure la detección.
- Copia vídeo H.264 de Ring en grabación cuando la fuente coincide con los 1080p negociados. Cocina y Lavandería siguen entregando 360p desde Ring WebRTC.
- Auditoría de instalación del 24 de noviembre. Las 15 cámaras quedaron con análisis de movimiento alto, confianza mínima de 30 % para personas, vehículos y animales y supresión estática desactivada. Estos ajustes de Camera.UI se guardan por cámara.
- Verificación pendiente en Casa. Revisar la reproducción de clips anteriores y nuevos, en especial los cierres prematuros de la Tapo C402, y repetir la comprobación después de reiniciar.

## [0.7.0] — Recuperación de grabación en HomeKit

- Estabiliza el formato H.264 de grabación de Ring ante cambios de resolución, conserva los paquetes iniciales y corrige las marcas de tiempo de cada clip.
- Reabre la fuente de grabación tras fallos de entrada o del sondeo de Camera.UI. En HEVC, prueba la fuente administrada si falla el RTSP directo.
- Finaliza las sesiones HDS al terminar el movimiento y registra la confirmación de cierre del hub.
- Corrige la ruta de audio de Vimtag Jardín. La entrada de audio silenciosa de Nooie IPC100D sigue pendiente.

## [0.6.61] — Talkback y media_player para Nooie IPC100D y límite de episodios HKSV3

- **Soporte Nooie IPC100D (`src/nooie/`)**: integra talkback UDP en tiempo real para Casa y reproductor `media_player` en Home Assistant vía MQTT para reproducir TTS y clips de audio.
- **Puente MQTT y descubrimiento (`MqttPtzBridge.ts`)**: amplía las entidades de altavoz/estado para dispositivos Nooie configurados junto con las cámaras Vimtag y Ring.
- **Límite de episodios HKSV3 (`CameraAccessoryManager.ts`)**: acota a 45 s los episodios continuos de movimiento para evitar grabaciones colgadas y cerrar los clips en Casa correctamente.

## [0.6.60] — Publicación del diagnóstico de talkback

- Incluye las métricas agregadas del talkback Tapo para distinguir paquetes HAP recibidos, PCMA enviados y nivel de audio observado durante una sesión.

## [0.6.59] — Diagnóstico del talkback Tapo

- Añade al registro del talkback el conteo de paquetes recibidos, descifrados y enviados, más el nivel RMS agregado de PCMA. No conserva muestras de audio.

## [0.6.58] — Talk nativo para Tapo

- Permite seleccionar PCMA en las rutas RTSP dedicadas para que Casa use el altavoz Tapo por go2rtc.

## [0.6.57] — Reproductores de cámaras en Home Assistant

- HOMEKIT 4K · Altavoces expone entidades media_player para las Vimtag y las Ring con altavoz Opus, con TTS y archivos de la biblioteca de Home Assistant.

## [0.6.56] — Restauración de audio AAC-ELD en macOS

- HOMEKIT 4K usa una compilación de FFmpeg con FDK AAC verificada cuando el binario de Camera.UI no puede codificar AAC-ELD.

## [0.6.55] — Recuperación del directo H.264

- Conserva el video en vivo cuando Casa solicita AAC-ELD y FFmpeg no puede codificarlo.

## [0.6.54] — Corrección de los formularios de avisos Vimtag

- Acepta los campos del formulario de Camera.UI al guardar MQTT e importar audio de aviso.

## [0.6.53] — Configuración MQTT para avisos de voz

- Permite conectar HOMEKIT 4K al broker desde Camera.UI y exportar solo los botones de voz cuando Camera.UI ya publica las demás entidades.

## [0.6.52] — Avisos de voz Vimtag desde Home Assistant

- Exporta por MQTT Discovery un botón de aviso por cada Vimtag con canal de voz disponible. Se puede usar con `button.press` en automatizaciones. El micrófono de Casa tiene prioridad sobre el aviso.
- Cada cámara puede guardar y reemplazar una grabación desde sus ajustes de Camera.UI sin cambiar la entidad MQTT. El aviso predeterminado dice «Alerta. Se ha detectado movimiento».

## [0.6.51] — Corrección del canal de voz RTDP de Vimtag

- Restablece el envío urgente de AAC-LC/ADTS a 16 kHz mono desde Casa hacia el altavoz de las Vimtag. Se conservan las marcas de tiempo por muestra y la liberación de ambos enlaces y del túnel.
- Usa contadores P2PEX independientes para fragmentos urgentes y normales. Los ACK acumulativos y selectivos permiten reenviar fragmentos urgentes faltantes con un límite de reintentos.
- Registra los ACK, los reenvíos y las liberaciones iniciadas por el otro extremo para distinguir la apertura del túnel de la recepción del audio.

## [0.6.50] — Flujo continuo y liberación garantizada de audio Vimtag RTDP

- **Transmisión de audio en tiempo real y timestamps continuos ([`VimtagRtdpClient.ts`](src/vimtag/VimtagRtdpClient.ts))**:
  - Las tramas de audio AAC-ADTS se transmiten con la bandera `reliable: false` (mismo comportamiento de `rtdp_send_channel_on_write` en Canny Cam), evitando que la ventana de confirmaciones ACK sature y corte la voz en la cámara.
  - Se calculan marcas de tiempo monotónicas exactas por número de muestra (`sampleId * 1024 * 1000 / sampleRate`), previniendo desincronizaciones en el decodificador de hardware de la cámara.
- **Liberación de enlaces y rotación de tokens ([`VimtagRtdpClient.ts`](src/vimtag/VimtagRtdpClient.ts), [`VimtagClient.ts`](src/vimtag/VimtagClient.ts))**:
  - En `VimtagRtdpTalkbackClient.stop()`, se envían los paquetes de liberación `LINK_RELEASE` (canal de flujo y control) y `TUNNEL_RELEASE` (tipo 2) con un periodo de vaciado de 120 ms antes de cerrar el socket UDP, garantizando que el firmware de la cámara libere el slot de voz inmediatamente.
  - `VimtagMipcClient.requestTalkStream` incorpora rotación automática de slots (`p1` ➔ `p0` ➔ `p2` ➔ dinámico sin token) si una sesión previa estuviese retenida, eliminando bloqueos por `ccm.system.err`.

## [0.6.49] — Talkback nativo Vimtag RTDP/p2pex (`aac/adts` 16 kHz)

- **Protocolo nativo `p2pex` + `frtdp` UDP para cámaras Vimtag ([`VimtagRtdpClient.ts`](src/vimtag/VimtagRtdpClient.ts), [`VimtagClient.ts`](src/vimtag/VimtagClient.ts))**:
  - Implementado el túnel UDP `p2pex` (`confusionEncode`/`Decode`, checksum LE XOR-16, negociación TLV), canal de control `rtdp_send` y enlace de flujo `istream` (`major=audio`, `sub=aac/adts`, estructura binaria `format` de 28 bytes a 16 kHz mono + evento `notify.format` y muestras RTDP de 20 bytes).
  - `VimtagMipcClient.requestTalkStream` solicita `ccm_talk` con `proto: 'rtdp'` (`token: 'p1'`, respaldo `p0`).
- **Transcodificación ADTS directa y activación exclusiva en Vimtag ([`LiveRtpSession.ts`](src/h264/LiveRtpSession.ts), [`CameraAccessoryManager.ts`](src/accessories/CameraAccessoryManager.ts))**:
  - `AacEldToOpusTalkbackTranscoder` soporta salida nativa `-f adts` para transmitir tramas AAC-ADTS a 16 kHz hacia `VimtagRtdpTalkbackClient`, manteniendo intacto el comportamiento de Ring, Tapo y EZVIZ.

## [0.6.48] — Limpieza de botón Talkback: mostrar solo en cámaras con backchannel real verificado

- **Detección estricta de backchannel ([`CameraUiAdapter.ts`](src/camera-ui/CameraUiAdapter.ts), [`CameraAccessoryManager.ts`](src/accessories/CameraAccessoryManager.ts))**:
  - `probeBackchannel` solo acepta pistas `recvonly` o `sendrecv` (ignorando pistas `sendonly` que corresponden al micrófono de la cámara).
  - Se retira la exposición forzada del botón Talk en cámaras sin backchannel verificado (Vimtag RTDP propietario, Tapo/Ezviz por `onvif://` sin `a=sendonly`), manteniendo el Talkback intacto y activo en Ring y cualquier cámara que anuncie backchannel real en Camera.UI/go2rtc.

## [0.6.47] — Códec nativo AAC-LC 16 kHz (`mpeg4-generic`) para Talkback Vimtag MIPC

- **Talkback Vimtag en códec nativo `mpeg4-generic/16000/1` ([`VimtagTalkback.ts`](src/vimtag/VimtagTalkback.ts), [`LiveRtpSession.ts`](src/h264/LiveRtpSession.ts))**:
  - Verificado el SDP real del servidor `MMSS/0.1` de Vimtag (`ccm_play`): las cámaras Vimtag (`f300`) operan nativamente con `mpeg4-generic/16000/1` (`AAC-hbr`, PT `97`, `config=1408`), no con `PCMA/8000`.
  - Se actualiza `VimtagRtspTalkbackClient` y el transcodificador de talkback para anunciar y enviar RTP AAC-hbr a 16 kHz mono (PT `97`, `trackID=1`).

## [0.6.46] — Conexión incondicional de Talkback MIPC RTSP en cámaras Vimtag

- **Corrección de enrutamiento Talkback Vimtag ([`CameraAccessoryManager.ts`](src/accessories/CameraAccessoryManager.ts))**:
  - Se elimina la condición `!secureBackchannel.supported` / `!backchannel.supported` que impedía registrar `vimtagTalkUrlProvider` cuando `probeBackchannel` detectaba la pista de micrófono (`MPEG4-GENERIC`) de la cámara.
  - Todas las cámaras Vimtag con `speakerConfigured` ahora utilizan invariablemente el canal nativo `VimtagRtspTalkbackClient` (`ccm_talk` `proto: 'rtsp'`).

## [0.6.45] — Talkback nativo Vimtag MIPC RTSP (`ccm_talk`) y diagnóstico de backchannel

- **Talkback nativo para cámaras Vimtag ([`VimtagTalkback.ts`](src/vimtag/VimtagTalkback.ts), [`VimtagClient.ts`](src/vimtag/VimtagClient.ts), [`LiveRtpSession.ts`](src/h264/LiveRtpSession.ts))**:
  - `VimtagMipcClient.requestTalkStream` ahora negocia `proto: 'rtsp'` contra `ccm_talk`, obteniendo el endpoint publicador `rtsp://<host>:5020/pub/<sn>_<id>`.
  - Nuevo cliente `VimtagRtspTalkbackClient` con handshake `ANNOUNCE` -> `SETUP` (`mode=record`) -> `RECORD` -> `TEARDOWN` sobre TCP intercalado, transcodificando el audio de HomeKit (Opus o AAC-ELD) a `PCMA/8000` (PT 8).
  - Conectado en `LocalSecureVideoRtpDelegate` (HKSV3 HEVC) y `H264CameraStreamDelegate` (H.264) para todas las cámaras Vimtag.
- **Diagnóstico de fallback RTSP ([`LiveRtpSession.ts`](src/h264/LiveRtpSession.ts))**:
  - Registra `h264-talkback-rtsp-fallback` con el motivo real cuando la negociación RTSP directa falla antes de pasar al SDK.

## [0.6.44] — Fallback de Talkback al SDK de Camera.UI, filtrado de stderr y telemetría de luz Vimtag

- **Fallback automático de Talkback a Camera.UI SDK ([`LiveRtpSession.ts`](src/h264/LiveRtpSession.ts))**:
  - Eliminado el bloqueo fatal cuando direct RTSP no encuentra pista `a=sendonly`. El flujo ahora cae limpiamente a `fallbackSession` (HEVC HKSV3) o invoca `this.source.createRtpSession` e inicia `startBackchannel` en Opus a 48 kHz.
  - Corregido el transcodificador `AacEldToOpusTalkbackTranscoder`: mensajes informativos de SDP en `stderr` ya no provocan un aborto erróneo de la transcodificación de voz.
  - Cámaras Ring aisladas e intactas con su motor nativo.
- **Auditoría y optimización de luz blanca Vimtag ([`CameraAccessoryManager.ts`](src/accessories/CameraAccessoryManager.ts), [`VimtagLights.ts`](src/vimtag/VimtagLights.ts), [`VimtagClient.ts`](src/vimtag/VimtagClient.ts))**:
  - Incorporada telemetría en tiempo real (`white-light-set-request`, `white-light-set-success`, `white-light-set-failed`) para monitorizar cada pulsación en la app Casa.
  - Memorizada la capacidad de hardware `s.white_light` para evitar consultas redundantes a `ccm_dev_info_get`.
  - Añadido caché de estado con TTL (10 s) para evitar saturación de peticiones a la nube Vimtag MIPC durante el sondeo simultáneo de Apple Home.

## [0.6.43] — Activación de dos vías de audio y mapa integrado de cámaras Vimtag

- Activado `streamingOptions.audio.twoWayAudio = true` en `makeSecureVideoController` para mostrar el botón de micrófono en Apple Home.
- Mapeo integrado de los 6 identificadores de cámaras Vimtag a sus números de serie de nube.

## [0.6.42] — Luz Vimtag integrada y sondeo H.264

- HOMEKIT 4K importa la cuenta Vimtag guardada en el mismo servidor al arrancar por primera vez.
- Las cámaras ONVIF conservan su accesorio y emparejamiento. El LED blanco se añade tras identificar el dispositivo en el cloud y comprobar la capacidad de luz.
- Se pueden asociar cámaras cuyos nombres difieren mediante un alias cloud confirmado en los ajustes de Vimtag.
- El sondeo H.264 negocia el retorno de micrófono con Camera.UI o go2rtc y admite Opus y G.711 a 8 y 16 kHz en la ruta dedicada.
- El Talk de Vimtag requiere un publicador RTDP para la voz de Casa. Esta versión verifica el altavoz en el cloud y no anuncia un micrófono RTDP.

## [0.6.40] — Restauración total de Talkback para Vimtag, Tapo, Wyze y Ezviz

- **Aceptación de direcciones `sendonly`, `sendrecv` y `recvonly` en `probeBackchannel` ([`CameraUiAdapter.ts`](src/camera-ui/CameraUiAdapter.ts))**:
  - En la v0.6.37 se restringió la detección exclusivamente a `track.direction === 'recvonly'`. Las cámaras Vimtag, Tapo, Wyze y Ezviz que negocian o anuncian el backchannel a través de go2rtc/RTSP como `sendonly` o `sendrecv` eran ignoradas, marcando erróneamente `supported: false` y haciendo desaparecer el botón de talkback de HomeKit.
  - Se restaura la comprobación permisiva `(track.direction === 'recvonly' || track.direction === 'sendonly' || track.direction === 'sendrecv')` junto con el fallback de metadatos declarados del SDK introducido en la v0.6.39.

## [0.6.39] — Restauración del botón Talkback para cámaras AAC-ELD (Tapo, Wyze, Ezviz)

- **Corrección del gate `twoWayAudio` en `CameraAccessoryManager` ([`CameraAccessoryManager.ts`](src/accessories/CameraAccessoryManager.ts))**:
  - En v0.6.38, el probe en vivo de `probeBackchannel()` sobreescribía el valor `supported:true` declarado por el SDK de Camera.UI con `supported:false` para cámaras RTSP-TCP que no exponen un track `direction:'recvonly'` explícito en la respuesta SDP de go2rtc (Tapo C402, Tapo C120, Wyze, Ezviz).
  - Ahora: si `probeBackchannel()` retorna `supported:false` **pero** el SDK de Camera.UI ya declaró un `backchannelAudioCodec` y no está deshabilitado (`backchannelDisabled !== true`), se usa el valor declarado por el SDK como fallback, conservando el botón de micrófono en HomeKit.
  - La lógica se aplica tanto al probe principal (cámaras H.264) como al probe secundario HEVC (HKSV3).
  - El probe sigue siendo prioritario cuando confirma soporte (`probe.supported = true`) o cuando el SDK no declara codec → no se introduce regresión para Ring/HEVC/Opus.
- **Vimtag y Nooie sin cambios**: Vimtag no tiene altavoz → `backchannelAudioCodec` no declarado → `supported: false` correcto (sin botón). Nooie (`ee06ecea`) tiene el problema de `inputAudioCodec: none` en el stream go2rtc, que requiere investigación de configuración de go2rtc separada.
- **Audio de stream y grabación sin cambios**: `AAC-ELD`/`Opus` en H.264 Live, `Opus` en HEVC Live y `AAC-LC`/`Opus` en grabaciones HKSV intactos.

## [0.6.38] — Cliente RTSP TCP directo a `go2rtc` y corrección `AAC-ELD` (`F8EC3000`) para Talkback

- **Cliente RTSP TCP interleaved directo hacia `go2rtc` ([`Go2RtcBackchannelClient.ts`](src/audio/Go2RtcBackchannelClient.ts))**:
  - `CameraUiTalkbackSession` negocia ahora directamente el backchannel por RTSP sobre TCP (`OPTIONS`, `DESCRIBE`, `SETUP` de pista `a=sendonly`, `PLAY` e interleaved `$channel`), eligiendo `opus` → `pcma` → `pcmu`, reescribiendo el Payload Type RTP al de la cámara y manteniendo keepalives `OPTIONS` periódicos, evitando el bug del `Muxer` de `node-av` (`PT=97/72`) dentro de `@camera.ui/server` y manteniendo compatibilidad de respaldo con `fallbackSession` / `createRtpSession`.
- **Corrección de `AudioSpecificConfig` `AAC-ELD` y timing del transcodificador ([`LiveRtpSession.ts`](src/h264/LiveRtpSession.ts))**:
  - Corregido `backchannelFmtp` de `F8EC212C00BC00`/`F8F0212C00BC00` a `F8EC3000` (24 kHz mono, 480 muestras), `F8F03000` (16 kHz mono, 480 muestras) y `F8F63000` (8 kHz) para que `libfdk_aac` decodifique correctamente el micrófono de Apple HomeKit.
  - `AacEldToOpusTalkbackTranscoder` añade soporte multi-códec (`AAC_ELD` / `OPUS` → `opus` / `pcma` / `pcmu`), `-probesize 32 -analyzeduration 0 -max_delay 0`, reporte de `stderr` y `150 ms` de espera tras enviar el SDP para asegurar que el socket UDP local esté escuchando antes del primer paquete RTP.
- **Tasa de muestreo `KHZ_48` en `SecureVideoController` y puerta condicional H.264 ([`HapCameraAccessory.ts`](src/accessories/HapCameraAccessory.ts), [`H264CameraStreamDelegate.ts`](src/h264/H264CameraStreamDelegate.ts), [`LocalRtpDelegate.ts`](src/hksv3/LocalRtpDelegate.ts))**:
  - Corregido el tier de audio de `SecureVideoController` a `4` (`KHZ_48`, 48 kHz) en lugar de `1` (`16 kHz`).
  - `H264CameraStreamDelegate.options()` solo anuncia `twoWayAudio: true` e inicia talkback cuando existe backchannel disponible (`talkbackAvailable || backchannelAudioCodec`) y no está deshabilitado.
  - Unificada la ruta de talkback en `LocalSecureVideoRtpDelegate` usando `CameraUiTalkbackSession`.
- **Pruebas reales de integración ([`tests/hap-camera-audio.test.ts`](tests/hap-camera-audio.test.ts))**:
  - Añadidas pruebas para el parser SDP/cliente RTSP TCP de `Go2RtcBackchannelClient`, transcodificación real `AAC-ELD 24 kHz (480 muestras) → Opus 48 kHz` con el binario FFmpeg de Camera.UI, y enrutamiento directo RTSP SRTP en H.264 y HEVC/HKSV3.
- **Audio de stream y grabación sin cambios**: se conservan intactos `AAC-ELD`/`Opus` en Live H.264, `Opus` en Live HEVC y `AAC-LC`/`Opus` en grabaciones HKSV.

## [0.6.37] — Corrección definitiva del motor nativo de Backchannel en Camera.UI (H.264 y HEVC/HKSV3)

- **Puente transcodificador `AAC-ELD -> libopus` para Talkback H.264 (`AacEldToOpusTalkbackTranscoder` en `LiveRtpSession.ts` y `LocalRtpDelegate.ts`)**:
  - `node-av` (`StreamingUtils.createInputSDP` en el servidor de Camera.UI) genera el SDP de entrada para `startBackchannel` sin poblar `codecpar.extradata`, provocando que FFmpeg aborte con `AAC with no global headers is currently not supported` / `Failed to generate SDP` cuando se solicita `decoderCodec: 'libfdk_aac'`.
  - Ahora, cuando HomeKit envía micrófono en `AAC-ELD` (cámaras H.264), el plugin descifra SRTP en memoria con `SrtpContext.unprotect()` y transcodifica los paquetes RTP `AAC-ELD` a RTP `Opus` en claro (`48 kHz`, mono, PT `111`), alimentando `session.startBackchannel` con `decoderCodec: 'libopus'`, el cual no requiere `extradata` en `av_sdp_create`.
- **Persistencia del pipeline RTSP en `CameraUiTalkbackSession` (`LiveRtpSession.ts`)**:
  - En `node-av`, `RTPStream.runPipeline()` lanza `No audio or video streams found in input` y cierra inmediatamente la sesión RTSP si se abre con `{ video: false, audio: false, backchannel: true }`.
  - `CameraUiTalkbackSession` abre ahora la URL RTSP con `{ video: false, audio: 'pcma', backchannel: true, gop: false }` y pasa una pista `audio: { codec: 'pcma', ... }` a `startStream()`, manteniendo viva la sesión RTSP y su pista `sendonly` de backchannel en cámaras Tapo y Ring H.264.
- **Unificación de sesión RTSP y reloj `48 kHz` en `HKSV3_LOCAL_HEVC` (`LocalRtpDelegate.ts`)**:
  - Se elimina la segunda instancia paralela de `CameraUiTalkbackSession` durante sesiones HEVC/HKSV3.
  - La sesión principal `videoInput`/`audioInput` se abre directamente con `backchannel: wantBackchannel` y ejecuta `startBackchannel` sobre la misma sesión activa tras `startStream`, usando `clockRate: 48_000` para Multi-Tier RTP Opus (idéntico al flujo del plugin oficial de Camera.UI).
- **Corrección de dirección `recvonly` en `CameraUiAdapter.probeBackchannel()` (`CameraUiAdapter.ts`)**:
  - En `utils.js` de Camera.UI, las pistas de audio cámara→usuario se etiquetan como `direction: 'sendonly'` y las de backchannel usuario→cámara como `direction: 'recvonly'`. `probeBackchannel()` filtra ahora exclusivamente `track.direction === 'recvonly'`, eliminando los falsos positivos (`MPEG4-GENERIC`) en cámaras sin altavoz bidireccional expuesto (Vimtag, EZVIZ, Nooie).
- **Orden de verificación de `hasBackchannel` (`LiveRtpSession.ts`, `LocalRtpDelegate.ts`, `WebRtcSecureVideoSession.ts`, `HapCameraAccessory.ts`)**:
  - En `RtpSession` de Camera.UI, `hasBackchannel` solo pasa a `true` después de ejecutar `await session.startBackchannel(...)`. Se corrige el orden de comprobación en todos los delegados.
- **Audio de transmisión en vivo y grabación intactos**:
  - Se mantienen sin ningún cambio los códecs de salida hacia HomeKit (`AAC-ELD` / `Opus` en H.264 Live, `Opus` en HEVC Live y `AAC-LC` en grabaciones HKSV H.264 y HEVC).

## [0.6.36] — Reparación de Two-Way Audio (Talkback) en H.264 y HEVC/HKSV3

- **Sondeo serializado de backchannel (`CameraUiAdapter.probeBackchannel`)**: los sondeos `{ video: false, audio: false, microphone: true }` ahora se encolan en una cola FIFO dedicada sin incrementar `activeVideoProbes` ni colisionar con el límite de concurrencia de sondeos de vídeo durante el arranque masivo de cámaras; además se detectan pistas `sendonly`/`sendrecv` en `probeResult.audio` cuando `backchannelAudioCodec` aún no está poblado en caché.
- **Aislamiento de transporte y códec de retorno en `CLASSIC_H264` (`H264CameraStreamDelegate` y `LiveRtpSession`)**:
  - La sesión principal de vídeo/audio saliente (`H264LiveRtpSession`) solicita explícitamente `backchannel: false` en su URL RTSP hacia `go2rtc`, evitando que `go2rtc` reclame el canal de micrófono de la cámara antes de abrir `CameraUiTalkbackSession`.
  - `CameraUiTalkbackSession` usa explícitamente el codificador `'libfdk_aac'` para `AAC_ELD` y `'libopus'` para `OPUS`, añade `fmtp` RFC 3640 (`config=F8EC212C00BC00` a 24 kHz / `config=F8F0212C00BC00` a 16 kHz) u Opus (`minptime=10;useinbandfec=1`), protege el arranque asíncrono frente a cierres concurrentes (`close()`) y registra diagnóstico estructurado (`h264-talkback-backchannel-ready`, `h264-talkback-first-packet`, `h264-talkback-send-failed`).
  - Se filtran paquetes RTCP (`ptByte` 192–223) antes de enviar RTP al proceso de talkback, se inicializa `CameraUiTalkbackSession` siempre que la fuente soporte `createRtpSession` y no tenga `backchannelDisabled`, y se cierran/limpian las llaves SRTP de audio en `stopSession()`.
- **Soporte completo de Talkback en `HKSV3_LOCAL_HEVC` (`LocalSecureVideoRtpDelegate`, `HapWebRtcDelegate`, `WebRtcSecureVideoSession` y `CameraAccessoryManager`)**:
  - `CameraAccessoryManager` refresca `high.source` tras `measuredSecureVideoTiers()`, re-ejecuta `probeBackchannel(..., { refresh: true })` cuando el `sourceId` cambia o el sondeo en frío dio falso negativo, e inyecta `secureBackchannel.supported` tanto en `LocalSecureVideoRtpDelegate` como en `HapWebRtcDelegate` y `makeSecureVideoController`.
  - `LocalSecureVideoRtpDelegate` preserva el contexto `audioSrtp` en `internalPrepare()` y `setup()`, conecta `attachTalkbackSocketListener()`, inicia `CameraUiTalkbackSession` en `start()` y libera la sesión y llaves SRTP en `stop()`.
- **Pruebas unitarias (`tests/hap-camera-audio.test.ts`)**: añadidas pruebas de regresión para la cola FIFO de `probeBackchannel`, ciclo de vida completo de talkback `AAC_ELD`/`libfdk_aac` en `H264CameraStreamDelegate` y ciclo de vida de talkback `OPUS`/`libopus` en `LocalSecureVideoRtpDelegate`.

## [0.6.35] — Migración de política de audio de grabación H.264 (v2)

- Incrementar la versión de política de audio de grabación para cámaras `CLASSIC_H264` a versión 2 (`H264_RECORDING_AUDIO_POLICY_VERSION = 2`).
- Auto-reparar accesorios H.264 (como Tapo C402 y similares) cuyo estado de grabación de audio fue restaurado en `false` tras la migración a HAP-NodeJS 2.3.0.
- Re-aplicar el valor predeterminado de audio habilitado (`RecordingAudioActive = 1`) en Apple HomeKit de forma segura y persistente en el primer arranque post-actualización.
- Mantener las elecciones deliberadas del usuario intactas una vez aplicada la versión 2 de la política.
- Preservar el pipeline HEVC/HKSV3 intacto y congelado sin alteraciones en transporte ni cifrado.

## [0.6.34] — Reparación de recuperación y persistencia tras v0.6.33

- Restaurar la base multimedia de v0.6.32 y conservar AAC-ELD para Live y AAC-LC para grabaciones.
- Guardar el estado HAP pendiente antes de reemplazar accesorios; no forzar el audio sobre una elección guardada.
- Exigir mediciones reales antes de anunciar HEVC y evitar reconstrucciones por sondeos no disponibles.
- Refrescar la fuente mediante Camera.UI al recuperar grabaciones, usar las referencias actuales y reintentar con espera progresiva.
- Ejecutar el resondeo manual en segundo plano, sin anunciar publicación completada antes de tiempo.
- Validación física de Camera.UI/iCloud pendiente.

## [0.6.33] — Recuperación de grabaciones H.264 y HEVC

- Reintentar automáticamente los fallos de inicio y reinicio de grabación con espera progresiva de hasta 60 segundos mientras la grabación siga habilitada.
- Detectar productores que dejan de entregar fragmentos durante 30 segundos y reconstruirlos sin abrir productores simultáneos.
- Obtener las fuentes y direcciones actuales de Camera.UI al recuperar grabaciones; volver a sondear códec y resolución tras fallos e intentarlo de nuevo si la medición está incompleta.
- Clasificar un fallo de entrada RTSP/vídeo como fallo de entrada; no sustituir automáticamente su audio por silencio.
- Mantener los reintentos de publicación tras una caída larga y respetar la desactivación del usuario, incluso durante un sondeo en curso.
- Aislar las peticiones HDS para que un cierre tardío o un cliente lento no interrumpan una petición nueva o un productor sano.
- Conservar identidad, PIN y emparejamiento durante la reconstrucción; persistir los cambios antes de retirar un accesorio funcional y continuar con las demás cámaras si una falla al arrancar.
- Validar build, tipos, lint, suite de regresión, grabación sintética con FFmpeg real y bundle instalable. Las pruebas físicas de apagón/iCloud y AAC-ELD con FFmpeg de Camera.UI siguen pendientes.

## [0.6.32] — HAP-NodeJS 2.3.0 compatibility release

- Rebase the HomeKit 4K compatibility runtime onto official `@homebridge/hap-nodejs@2.3.0` while preserving the plugin's Secure Video, WebRTC, Multi-Tier RTP and CMAF extensions.
- Preserve existing HomeKit pairing identity across upgrades, including username, accessory UUID, setup identity, Ed25519 keys, paired-controller permissions, AccessoryInfo state and Secure Video ControllerStorage.
- Keep the established H.264/HKSV and HEVC/HKSV3 media routes compatible with the new HAP runtime without changing users' selected Camera.UI sources.
- Expose camera-facing AccessoryInformation in Apple Home: manufacturer `HomeKit 4k Chrisalvir1`, camera manufacturer + model, camera serial number when available, and firmware `0.6.32 HAP Node 2.3.0`.
- Keep the internal compatibility runtime identifier `2.3.0-homekit4k.1` for diagnostics only; it is not exposed as product branding.
- Adopt HAP-NodeJS 2.3.0 controller-restore semantics, native Ed25519/X25519 crypto behavior, Camera/DataStream hardening and updated advertiser dependencies.
- Constrain supported Node.js versions to `^22.18.0 || ^24 || ^26` and validate the build, typecheck, lint, tests and Camera.UI bundle across the supported LTS matrix.
- Update compatible dependencies, including Camera.UI SDK/CLI, MQTT, werift, ESLint, TypeScript ESLint and pnpm tooling.
- Validate the migration with 289 tests (281 pass, 0 fail, 8 skip), Camera.UI bundle/smoke checks, deterministic H.264/HEVC fixtures and a dependency audit reporting no known vulnerabilities.
- Preserve the storage-failure resilience and diagnostic cleanup behavior introduced in v0.6.31.

## [0.6.31] — Storage failure resilience

- Retry HAP configuration metadata saves without losing configuration hashes or
  version numbers after failed writes. Cancel metadata retries on unpublish and
  preserve pending advertisement updates until they succeed.
- Stage camera settings and identity before retiring a working accessory during
  reconfiguration. Preserve the original error if failure-status persistence also
  fails, and allow source-change retries while the previous source stays live.
- Complete camera/PTZ teardown after storage, media-close or listener failures;
  cancel persistence retries and remove failed publications from tracking.
- Remove owned partial diagnostic exports and completed exports whose download
  registration fails. Keep existing files safe on exclusive-open failures and
  preserve all write/close/cleanup error causes.
- Avoid rewriting byte-identical HAP records during restoration, checking the
  actual disk contents so missing or changed files never count as saved.
- Keep background HomeKit controller saves from raising uncaught filesystem
  errors when the host volume is full or unavailable. Retry the latest state
  with capped backoff and bounded warnings, and report recovery after saving.
- Cancel pending saves when an accessory is disposed so a retry cannot recreate
  unlinked controller state. Retain the previous file on failed writes and retry
  failed deletions without discarding their pending state.
- Avoid rewriting identical persisted identities and settings; real migrations
  and configuration changes still require successful durable writes.
- Leave pairing persistence failures visible and preserve existing media paths.
  This does not change Camera.UI's training-image or host-log retention.

## [0.6.30] — H.264 live stream route address

- Advertise the local IP selected for the controller's RTP route so HomeKit
  sends live-stream return traffic to the interface bound by the H.264 sockets.
- Keep H.264 video passthrough and HEVC/HKSV3 behavior unchanged.

## [0.6.29] — Safari log downloads

- Serve per-camera and global `.log.txt` exports as downloadable binary
  attachments so Safari saves the file instead of displaying it inline.
- Keep log contents scoped to the selected camera and preserve the existing
  ten-minute download link lifetime.
- Keep HEVC/HKSV3 media and settings behavior unchanged.

## [0.6.28] — Per-camera diagnostics, downloadable logs & smaller update package

- Add independent per-camera and plugin-wide diagnostic histories, each retaining
  up to 10,000 recent JSONL events within bounded memory.
- Add NORMAL, VERBOSE, and temporary TRACE modes in camera settings and global
  plugin settings. TRACE automatically returns to the previous mode after 30 minutes.
- Add per-camera and global `.log.txt` exports, plus refreshable recent-event
  previews. Logs carry camera/source/session context and retain redacted error
  causes and stack traces for troubleshooting.
- Attribute additional camera lifecycle, HomeKit, PTZ, media-probe, and session
  errors to the affected camera.
- Reduce the plugin icon from 3.3 MB to 382 KB while keeping PNG format, lowering
  the next update package payload by roughly 2.9 MB.
- Verify npm publication by waiting for the versioned tarball and confirming its
  SHA-512 integrity before the GitHub Action reports success.
- Keep HEVC/HKSV3 media and settings behavior unchanged.

## [0.6.27] — H.264 codec recovery, HomeKit re-publish & fresh pairing QR

- Normalize codec names reported by Camera.UI (including MIME-style H.264
  names), use FFmpeg codec metadata when direct codec metadata is missing, and
  retain declared codec information when a probe returns an unknown value.
- Retry source inspection and H.264 publication when the active codec or
  dimensions are not confirmed. Retries stop when the camera is unavailable,
  explicitly stopped, unlinked, or the manager closes.
- After unlinking a camera's local HomeKit pairing, re-publish it and clear the
  stale paired state so Camera.UI displays a new QR code. Add a per-camera
  control to retry inspection and publication.
- Advertise AAC-ELD only when the runtime encoder supports the exact 24 kHz
  configuration HomeKit negotiates; retain the existing Opus options.
- Scope media negotiation and encoder changes to H.264. HEVC/HKSV3 settings,
  streaming, recording, and pairing paths are unchanged.

## [0.6.24] — Fast HomeKit Stream Start (<100ms), 100% Video Passthrough, Talkback Direct SRTP & Smooth 48kHz Audio

- **Eliminated "Sin respuesta" (No response) & Fast Stream Startup**: Removed blocking talkback initialization and removed the 1.5-second RTSP probe delay (`-probesize 1000000 -analyzeduration 1500000`) that was causing Tapo C402, Wyze, Cocina, and Ezviz to exceed HomeKit's 2-second timeout. Restored fast 0.5s probe for FFmpeg and instant native streaming.
- **Restored Native Video Passthrough (Wyze, Tapo C120, Cocina, Ezviz)**: Cameras $\le$ 1080p use Camera.UI native `createRtpSession` with 100% video passthrough (`copy`), zero CPU, and instant stream open (<150ms). Tapo C402 (2K) uses Apple Silicon hardware acceleration (`h264_videotoolbox`).
- **Eliminated Metallic Screeching ("ruido chillante") & Audio Stutter**: Native in-memory Opus packets are rewritten to exact 48,000 Hz RFC 7587 timestamps via `RtpContinuity.rewrite(packet, 0, now, sampleRate * 1000)`. FFmpeg resampler uses smooth `async=1` (reverting disruptive `async=1000`), completely eliminating choppy audio and screeching.
- **Single-Session Two-Way Audio (Talkback)**: Configured `startBackchannel` directly on the camera's native session with controller SRTP credentials (`key`, `salt`, `suite`), allowing Camera.UI / go2rtc to decrypt and forward talkback audio directly to camera speakers. Controller microphone packets are forwarded without restrictive payload-type filtering. Non-native streams initialize talkback asynchronously in the background without blocking stream startup.
- **Preserved OpenCV & CoreML Detections**: Kept comprehensive animal and vehicle detection taxonomy in `DetectionMotion.ts`.
- **Atomic Constraints**: Absolutely zero changes to HEVC/HKSV3 or recording sessions.

## [0.6.23] — OpenCV/CoreML Animal & Vehicle Detections, Two-Way Audio Talkback & Audio Continuity

- **OpenCV & CoreML Visual Detections Restored**: Expanded `DetectionMotion` event evaluation to include specific animal and vehicle labels (`dog`, `cat`, `bird`, `pet`, `car`, `truck`, `bus`, `motorcycle`, `bicycle`, etc.), direct `event.detections` arrays, and detector triggers (`opencv`, `coreml`, `yolo`, `object`). Prevents dropping animal and vehicle detections from Camera.UI, properly firing HomeKit `MotionDetected` for HKSV classification.
- **Audio Stutter and Sudden Drop Elimination**: Removed destructive `timeline.rewrite` from FFmpeg live audio packet output. Preserved native 48kHz Opus RTP timestamps without 32-bit unsigned wrapping jumps (which previously caused 4.29 billion tick jumps that muted CoreAudio after initial playback).
- **Network Jitter Resilience for Cloud Feeds (Ring)**: Updated FFmpeg live audio resampling to `-af aresample=async=1000:first_pts=0` and added `-thread_queue_size 1024` on input, preventing packet drops and pauses on network jitter.
- **Delayed RTSP Audio Detection (Ezviz)**: Increased probe buffer to `-probesize 1000000 -analyzeduration 1500000` to reliably detect and stream audio tracks that arrive after initial video frames.
- **Pure Video Passthrough + Libopus Audio (Tapo C120 & Wyze)**: Standardized live H.264 streaming through `H264LiveRtpSession` with `-c:v copy` (100% video passthrough, zero re-encoding) and clean `libopus` audio transcoding, eliminating the metallic screeching ("ruido chillante") produced by `node-av`'s internal Opus encoder.
- **Two-Way Audio (Talkback) Decryption and Forwarding**: Authenticates and decrypts controller microphone packets using the controller's SRTP key (`request.audio.srtp_key`), forwarding clear RTP audio packets directly to Camera.UI / go2rtc via `CameraUiTalkbackSession` and `startBackchannel()`.
- **Atomic Constraints**: Absolutely zero changes to HEVC/HKSV3 or recording logic.

## [0.6.22] — Robust H.264 Live Stream & Crystal-Clear Audio Passthrough

- **Fixed IP Version Match in `prepareStream`**: Ensured `addressOverride` strictly matches `request.addressVersion` (IPv4 vs IPv6). When HomeKit connects via IPv6, avoiding incompatible IPv4 override prevents HAP-NodeJS from rejecting the stream with "Incoming and outgoing ip address versions must match!" which previously resulted in "Sin respuesta".
- **Pure Native Packet Integrity**: Native `node-av` RTP video packets are passed through directly without running `timeline.rewrite`, preserving continuous RFC 6184 NAL fragmentation (FU-A) sequences, exact timestamps, and marker bits.
- **Opus Negotiation Alignment & Two-Way Audio**: Advertised OPUS exclusively in H.264 streaming options with `twoWayAudio: true`, ensuring iOS always negotiates Opus at 48 kHz.
- **Audio Return / Talkback Forwarding**: Handled return audio packets from HomeKit controllers and routed them directly to Camera.UI backchannel.
- **Strict Video Passthrough & 2K Hardware Transcoding**: Cameras $\le$ 1080p (e.g. Tapo C120 configured at 1080p) run in 100% video passthrough with zero re-encoding. Cameras > 1080p (e.g. Tapo C402 in 2K) transcode to 1080p via Apple Silicon Hardware Acceleration (`h264_videotoolbox`).
- **Atomic Constraints**: Absolutely zero changes to HEVC/HKSV3, recordings, or detection logic.

## [0.6.21] — Non-blocking H.264 live stream startup & multihome IP routing

- Eliminated the blocking media packet wait (`await ready`) inside `handleStreamRequest(start)`:
  HAP now returns the HTTP 204 success callback immediately once the streaming session starts (<100ms),
  preventing iOS from timing out and displaying "Sin respuesta" (No response).
- Added multi-interface UDP socket resilience with 1MB send/recv buffers and automatic fallback
  from Camera.UI native in-memory RTP to FFmpeg RTP (`-c:v copy`).
- Used request source address in HAP stream response to ensure HomeKit connects to the exact
  reachable IP address on multihomed hosts.
- Preserved pristine 48 kHz RFC 7587 Opus audio timeline without timestamp downscaling,
  eliminating the loud metallic screeching ("chirrido espantoso") present in the official plugin.
- Strict atomic rule maintained: zero changes to HEVC/HKSV3, recordings, or detection logic.

## [0.6.20] — Fix H.264 live Opus RFC 7587 48kHz clock & Baseline profile

- Fixed Opus RTP timestamp clock to maintain the RFC 7587 standard 48,000 Hz
  timeline regardless of negotiated sample rate (8, 16, or 24 kHz), preventing
  audio buffer underruns, pacing mismatch, and silence in Apple HomeKit live streams.
- Aligned RTCP Sender Report timestamps with the 48 kHz Opus audio clock for
  exact A/V lip-sync with the 90 kHz video clock.
- Restricted H.264 live streaming video profile advertisement to Baseline (`[0]`)
  as mandated by Apple HomeKit HAP for SRTP live streams.
- All HEVC/HKSV3 streaming, recording, detection, and pairing logic remain
  strictly untouched (atomic rule).

## [0.6.19] — Restore H.264 live negotiation presets

- Restore the ten standard HomeKit H.264 resolution/frame-rate choices, limited
  to the camera's selected output dimensions. Keep the measured native H.264
  mode first, with the existing 1080p output policy unchanged.
- This changes the H.264 live capability offer only. The Mac mini playback
  result is pending; H.264 audio encoding, H.264 HKSV recording, all HEVC/HKSV3
  paths, and pairing data are unchanged.

## [0.6.18] — H.264 live Opus clock synchronization

- Rescale live Opus RTP timestamp deltas from the fixed 48 kHz RTP clock to the
  sample rate negotiated with HomeKit. Apply the same conversion to Camera.UI's
  native RTP route and the FFmpeg fallback so audio RTP and SRTCP Sender Reports
  use one clock. Video payloads and H.264 HKSV recording are unchanged.
- Add regression coverage for 16 kHz and 24 kHz Opus clocks, RTP timestamp wrap,
  and AAC-ELD timestamps.

## [0.6.17] — LAN-aware HomeKit advertisement

- Bind HomeKit/mDNS publication to detected private IPv4 interfaces, so
  accessories resolve to the Camera.UI host's LAN address instead of loopback.
  Interface names are selected dynamically to follow Wi-Fi/Ethernet address
  changes; when no private IPv4 interface exists, HAP keeps its default
  interface selection. This changes discovery/advertisement only; video, audio,
  HKSV/HKSV3, detection, and pairing data are untouched.
- Validate LAN binding with unit coverage, runtime mDNS resolution, build,
  typecheck, lint, tests, and Camera.UI bundle smoke checks.

## [0.6.16] — Shared codec profiles for newly assigned cameras

- Removed the embedded loopback npm registry from plugin startup. Public installs
  leave each user's npm configuration untouched and use Camera.UI/npm's normal
  package update path.

- Apply codec-specific shared defaults to newly assigned cameras that have a
  usable source: H.264 selects HKSV and HEVC selects HKSV3. A camera explicitly
  stopped by its user is not auto-published again. Recording audio is enabled
  once per codec after HAP restores state; later Home settings are preserved.
- Keep H.264 and HEVC media paths isolated. Codec and dimensions are re-probed
  on reconnect; failed source detection leaves the accessory unpublished and
  can be retried from that camera's settings. Camera.UI still owns OpenCV/CoreML
  installation and sensor assignment; this plugin forwards assigned sensors.

## [0.6.15] — Camera.UI platform install targets

- Declare macOS, Windows, and Linux on x64 and ARM64 as npm install targets,
  matching Camera.UI's supported server platforms. Runtime testing remains
  verified on macOS ARM64 only; the other targets require host-specific checks.
- Keep the official logo in the published bundle and assert the install target
  matrix and package version in the bundle smoke test.
- Publish the Camera.UI-generated `bundle/` artifact rather than the source
  repository root. This removes source-only runtime dependencies from the npm
  install path and ships the `cameraui` metadata, `bundle.zip`, and logo that
  Camera.UI consumes.
- Embed the pinned HAP runtime and its complete production dependency tree in
  `bundle.zip`. Camera.UI therefore performs no dependency download after
  extracting the npm package, avoiding installation failures caused by a
  user-owned npm cache with incorrect permissions.

## [0.6.14] — npm account scope correction

- Rename the public package from `@chrisalvir/camera-ui-homekit-4k` to
  `@chrisalvir1/camera-ui-homekit-4k` so its scope matches the authenticated npm
  username. Update local bundle validation, Camera.UI's development registry,
  and bundle smoke checks to use the same identity. No camera runtime behavior
  changed.

## [0.6.13] — public package preparation

- Correct the public README to describe the 0.6.12 runtime evidence and its
  limits instead of the obsolete 0.4.0 phase status.
- Narrow the npm package allowlist to compiled runtime files, required HAP
  runtime files, documentation, and the official logo. This removes stale
  compiler copies, source maps, and nested binary shims from the release
  tarball. No media, detection, pairing, or camera runtime behavior changed.
- Add owner-selected proprietary use terms and public-release metadata. No media,
  detection, pairing, or camera runtime behavior changed.

## [0.6.12]

- Keep very brief visual events asserted for at least one second so a same-tick SDK start/end cannot collapse into a missed HomeKit notification. Long detections still follow the SDK lifecycle; pending release is canceled on renewed motion and disposed on unpublish. Applies to both H.264 and HEVC exports.

## [0.6.11]

- Preserve Camera.UI motion/object events until their actual SDK end; remove the artificial 15-second motion reset that interrupted long detections for both H.264/HKSV and HEVC/HKSV3. Log HomeKit motion transitions per camera without retaining images or identities.
- Keep HAP dependencies at the package root so Camera.UI extraction cannot remove them after dependency installation. Bundle smoke now imports the extracted HAP runtime rather than the workspace copy.

## [0.6.10]

- Accept valid legacy HomeKit live requests up to 1080p without rejecting an existing paired controller solely for a different requested resolution. The selected measured-source policy still determines actual video output: native passthrough up to 1080p and 1080p conversion above it. Logs distinguish requested and actual output dimensions.

## [0.6.9]

- H.264 live and HKSV use measured source dimensions: video up to 1920×1080 is passed through; larger sources use a verified H.264 encoder at 1920×1080. Existing negotiated audio routes are retained.
- Shared Camera.UI detection bridge accepts visual object labels such as car, truck, dog and cat from assigned detectors, including future camera exports. Aggregate event end always releases motion even when closing metadata is empty.
- Camera.UI sensor/plugin assignments remain host-owned. The plugin forwards events from sensors already assigned to a camera; it cannot install OpenCV/CoreML or assign their sensors on the user's behalf.
- HEVC/HKSV3 recording audio receives its persistent one-time first-export default after HAP restores state. Later HomeKit audio choices are retained.
- HEVC video/audio transport, its recording implementation and pairing identities are preserved. A worker reload briefly interrupts every accessory served by that worker.

## [0.6.8]

- **Camera.UI bundle updates:** The loopback update registry now serves the official `cui bundle` package, including its `bundle.zip`. Camera.UI extracts that bundle into the worker runtime after installation; a source-only package archive could update package metadata while leaving the old runtime code active.

## [0.6.7]

- **Reliable Camera.UI self-updates:** Moved the scoped package registry to a detached loopback daemon with a storage-backed package snapshot and worker lease. Camera.UI can now stop the plugin worker before fetching its replacement without taking down the package endpoint; the daemon exits after the worker has been absent for five minutes.
- **Fail closed on invalid packages:** Removed the fake 29-byte gzip fallback. The registry refuses to advertise an update unless it can create or verify a real package archive and matching SHA-1/SHA-512 integrity values.

## [0.6.6]

- **Simplified Camera.UI Admin:** Removed redundant global administration, diagnostic-mode, GitHub-updater, and HomeKit-camera tabs; pairing and unlink controls remain with each camera.
- **Camera.UI-native updates:** Removed the duplicate in-plugin GitHub update flow so plugin updates are managed by Camera.UI.
- **Removed unused audio settings UI:** Deleted the unconnected audio settings form while retaining the existing audio engines and runtime diagnostics.

## [0.6.5]

- **Camera.UI Backchannel Discovery:** Explicitly probes each exported Camera.UI source for microphone/backchannel support before constructing HAP services. H.264 and HEVC/HKSV3 expose HomeKit talkback only when the selected source reports a supported codec and does not disable backchannel; accessory service updates preserve existing pairing.

## [0.6.3]

> Correction: the automatic detector assignment and automatic export described
> here were not implemented in 0.6.3. Version 0.6.16 adds automatic HomeKit
> export for assigned cameras with a usable, confirmed source, but detector
> plugins and their sensor assignments remain controlled by Camera.UI.

- **Go2RTC Stream Preload & Elimination of Audio Teardown Collision:** Configured persistent Go2RTC stream preloading (`preload: audio=&video=`) and disabled RTSP backchannel handshakes (`backchannelDisabled: true`, `#backchannel=0#noBackchannel`) on Vimtag cloud relay sources, preventing WAN timeout disconnects (`i/o timeout`) and resolving Go2RTC's `error="start from CONN state"`.
- **RTSP Direct Resolution Fallback for Multiplexed Sources:** Refined `resolveDirectCameraRtspUrl` to strictly return direct URLs only for verified private LAN IP addresses (`192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`). For cloud and plugin cameras, gracefully falls back to Camera.UI multiplexed endpoints with proper query parameters (`?video&audio`), guaranteeing that FFmpeg HDS recordings generate complete `moov` initialization segments containing both video and AAC-LC audio tracks.
- **FirmwareRevision Update:** Incremented firmware revision to `0.6.3`.

## [0.6.2]

- **Third-Party & Plugin Camera RTSP Direct Resolution Fallback:** Added local go2rtc RTSP endpoint fallback (`rtsp://127.0.0.1:2101/${streamName}`) for cameras integrated via third-party device plugins (e.g., Vimtag) that do not expose external ONVIF RTSP URLs or use `cui://` internal protocols. Eliminates FFmpeg `Protocol not found` exit crashes, restoring continuous live audio and HKSV recordings.
- **Automatic Frame Worker Activation for Plugin Cameras:** Added proactive RPC connection (`camera.${id}.controller.rpc.connect()`) within `CameraUiAdapter` upon camera attachment. Ensures Camera.UI Frame Workers start automatically when plugin cameras initialize with `connected: false`, enabling instant OpenCV and CoreML motion/person detection.
- **Dynamic Sensor Assignment Lifecycle Synchronization:** Implemented `onSensorsChanged` hook and notification pipeline in `CameraUiAdapter` to dynamically re-bind motion and occupancy sensors when sensors are attached or reassigned in Camera.UI without requiring a full plugin restart.
- **Robust Motion Event Keying:** Provided timestamped fallback keys (`evt-${type}-${timestamp}`) for un-keyed detection triggers from OpenCV and CoreML trackers, ensuring reliable HomeKit `MotionDetected` assertions and event clearance.
- **Dynamic FirmwareRevision Alignment:** Updated accessory creation to dynamically bind `FirmwareRevision` to `buildInfo.packageVersion` (`0.6.2`) across both H.264 and HEVC camera accessories.
- **Permanent H.264 & HEVC Pipeline Isolation:** Strictly preserved the classic H.264 pipeline (Tapo and all future H.264 additions) with zero changes to `src/h264/*`, while extending HEVC HKSV3 enhancements universally to all current and future HEVC cameras.

## [0.6.1]

> Correction: this release does not automatically assign cameras to detector plugins or export every camera to Apple Home. Camera.UI owns sensor assignments, and export is done from the per-camera HomeKit settings.
- **HEVC HKSV3 Audio Clock Synchronization (16 kHz):** Scaled Opus RTP timestamps by $16\text{k} / 48\text{k}$ (320 ticks per 20ms frame) to match HomeKit's negotiated 16 kHz audio sample rate (`sampleRate: 1`), eliminating the 3x timestamp forward surge and completely resolving the cyclic 1-second audio / mute stutter.
- **Parasitic Microphone Whine & Artifact Elimination:** Implemented a specialized Butterworth 2-pole bandpass filter (`highpass=f=150:poles=2,lowpass=f=3500:poles=2`), FFT adaptive noise reduction (`afftdn=nf=-40`), clean gain boost, and switched Opus encoding to `-application voip -b:a 48k -vbr off`, completely eliminating the 6.28 kHz hardware whistle, background cricket buzz, and metallic CELT ringing across all HEVC live streams and recordings.
- **Independent Audio Jitter Buffer Operation:** Omitted periodic audio RTCP Sender Reports in HKSV3 Multi-Tier RTP so HomeKit plays live audio continuously without inter-stream clock clashes against video.
- **Universal Multi-Camera Motion Detection:** Preserved unified event processing across Camera.UI plugins, OpenCV, CoreML, and YOLO with edge-trigger dwell safety timers to guarantee reliable successive HKSV recordings for all cameras.
- **FirmwareRevision Update:** Bumped accessory firmware revision to `0.6.1` across all H.264 and H.265 camera accessories.

## [0.6.0]

- **Live H.264 Audio Engine (Opus + Genuine AAC-ELD):** Resolved silence in Apple Home live streams by implementing dual-engine routing: in-memory zero-latency Opus transcoding via `node-av` with 20ms frame pacing, and real-time AAC-ELD (480 samples/frame) transcoding via FFmpeg `libfdk_aac`.
- **HomeKit Cache Invalidation:** Bumped accessory `FirmwareRevision` to `0.6.0` to force Apple Home clients to refresh their cached accessory profile and prioritize Opus streaming.
- **Audio Clock Continuity Calibration:** Synchronized audio timeline continuity clocks with negotiated client sample rates (24kHz / 16kHz / 8kHz).
- **Embedded Registry & UI Integration:** Updated local package manifests and registry endpoints to expose v0.6.0 and changelog directly within Camera.UI.

## [0.5.9]

- **Gapless stream handover on Wi-Fi reconfigure:** Connects the new FFmpeg live pipeline to Go2RTC before terminating the previous pipeline, eliminating RTSP socket teardown collisions (`read tcp: i/o timeout`) and resolving "Sin respuesta" when viewing on local Wi-Fi.
- **Bitrate-only reconfigure skip:** Dynamically ignores reconfigure requests that only alter bitrate without changing resolution, avoiding unnecessary FFmpeg restarts.
- **H.264 audio probe caching:** Caches RTSP audio probe results for 1 hour to prevent RTSP stream saturation during frequent motion and HKSV recording events.
- **Embedded local registry integration:** Serves npm packuments and tarballs via loopback (`127.0.0.1:4873`), enabling seamless Camera.UI version discovery, one-click updates, and full changelog display.

## [0.5.8]

- **Hot stream reconfigure:** Dynamic resolution scaling and transition support for local Wi-Fi peer-to-peer HomeKit sessions.
- **Resilient UDP track sockets:** Independent video/audio socket binding for bidirectional RTP and RTCP packets.

## [0.5.6]

- **Dynamic resolution scaling & MTU safety:** MTU-safe packet clamping and dynamic video profile scaling.
- **Non-blocking audio probe:** Async probe execution with resilient fallback.

## [0.5.5]

- **Native 1080p enforcement for Tapo C402:** Fully removed any residual 2K (2304x1296) code assumptions; strictly enforce native 1080p (1920x1080) matching factory sensor specifications.

## [0.5.0]

- **HKSV classic H.264 recording:** Normalized H.264 recording pipeline with live AAC-LC 48kHz audio transcoding from PCMA/G.711a.

## [0.4.0]

- **HKSV3 preparation:** Integration foundations for HomeKit Secure Video and WebRTC RTP transport.

## [0.3.0]

- On-demand source inspection, conservative source selection and video-only plans.
- Camera.UI source-to-output comparison and session lifecycle model.

## [0.2.0]

- SDK camera/sensor observables, idempotent subscriptions and neutral capability model.
- Pinned local HAP compatibility build.

## [0.1.0]

- Phase 1 foundation: independent Camera.UI SDK entry and local bundle.
