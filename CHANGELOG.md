# Changelog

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
