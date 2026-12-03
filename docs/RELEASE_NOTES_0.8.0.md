# HOMEKIT 4K v0.8.0

## Novedades principales

1. **Talkback HEVC en datos móviles (WebRTC vía Apple Home Hub):**
   - `WebRtcSecureVideoSession` mantiene `audioTransceiver.currentDirection` en `'sendrecv'` después de `applyAnswer` y `applyReoffer` aunque el Home Hub responda/renegocie `a=recvonly` antes de pulsar Hablar.
   - Registra los Payload Types dinámicos de audio (`96–127`, excluyendo los de video) en `audioTransceiver.receiver.codecs` para aceptar el flujo SFrame Opus entrante del Home Hub (p. ej. `PT 97`).
   - Se suscribe directamente al track receptor del transceiver además de `pc.onTrack`.
   - Aplica a todas las cámaras HEVC (`HKSV3_LOCAL_HEVC`): Vimtag, Ring y futuras.
2. **Talk Vimtag bajo demanda (`lazyVimtagTalkback`) sin errores de arranque:**
   - En `LiveRtpSession`, `sendAudio` mantiene encolados los paquetes iniciales en `lazyQueue` mientras `openVimtagTalkback` sigue conectando (`lazyStarting`), evitando `RTSP backchannel socket failed writing packet`.
3. **Recuperación de audio HEVC y luces MQTT:**
   - Recuperación ante audio silencioso en grabación HKSV HEVC (`CameraUiHdsRecordingDelegate`).
   - Exportación de luces blancas Vimtag en Home Assistant incluso con `speakerAlertsOnly` activo (`MqttPtzBridge`).
4. **Continuidad HomeKit intacta:**
   - Conserva `iid`s permanentes, emparejamientos e historial de grabaciones HKSV al actualizar desde `0.7.2` o `0.8.0-beta.x`.

## Actualización explícita de dependencias

| Paquete | Versión anterior (`0.7.2`) | Versión en `0.8.0` |
|---|---|---|
| `werift` | `0.26.0` | **`0.29.2`** |
| `@camera.ui/sdk` | `1.4.12` | `1.4.12` |
| `@camera.ui/cli` | `0.1.11` | `0.1.11` |
| `@noble/ciphers` | `2.4.0` | `2.4.0` |
| `mqtt` | `5.16.1` | `5.16.1` |
| `@msgpack/msgpack` | `3.1.3` | `3.1.3` |
| `fflate` | `0.8.3` | `0.8.3` |
| `json5` | `2.2.3` | `2.2.3` |
| `@homebridge/hap-nodejs` (vendorizado) | `2.3.0-homekit4k.1` | `2.3.0-homekit4k.1` |
| `typescript` / `eslint` / `typescript-eslint` | `5.9.3` / `10.15.0` / `8.74.0` | `5.9.3` / `10.15.0` / `8.74.0` |

## Verificación

- `npm run check` (`build`, `typecheck`, `lint`, `test`) y `npm run bundle:camera-ui`.
- Validación física en Mac mini con Camera.UI `v2.5.1`: streaming H.264/HEVC, grabación HKSV, talkback en Wi-Fi y datos móviles (`PT 97`, `307/307` y `92/92` paquetes descifrados), y snapshots `go2rtc` (`60–88 ms`).
