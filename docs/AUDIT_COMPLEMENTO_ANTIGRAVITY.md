# Segunda Auditoría Técnica — HOMEKIT 4K (Antigravity)

**Fecha:** 2 de diciembre de 2026  
**Base auditada:** `v0.7.2` (`a89848e5537a0437613af9a44ae3d16ffbbefa3c`) + mejoras locales de resiliencia (`MqttPtzBridge`, `CameraAccessoryManager`, `CameraUiHdsRecordingDelegate`, `LocalRtpDelegate`, `LiveRtpSession`, `VimtagLights`)  
**Entorno:** macOS arm64, Node.js `v24.22.3`, FFmpeg `8.1-Jellyfin` (`/Applications/camera.ui.app/Contents/Resources/app/node_modules/node-av/binary/ffmpeg`)

---

## 1. Resultados de verificación ejecutados

| Comando | Resultado | Detalle observado |
|---|---|---|
| `npm run check` (`build`, `typecheck`, `lint`, `test` sin `HK4K_FFMPEG`) | **APROBADO** | `342` pruebas: `333` aprobadas, `0` fallidas, `9` omitidas por falta de `HK4K_FFMPEG`. |
| `node --test .test-dist/tests/*.test.js` con `HK4K_FFMPEG` y `HOMEKIT4K_H264_FFMPEG` | **APROBADO** | `350` pruebas: **`347` aprobadas, `0` fallidas**, `3` omitidas (`hevc-recording-process.test.js` requiere `HK4K_RECORDING_FIXTURE`). |
| `npm run test:media` | **APROBADO** | `HARNESS_CONTROLLED_TRANSCODE`: `H.264 1920x1080 30fps` → `1280x720 30fps`, `90/90` paquetes, `classification: VIDEO_TRANSCODING`. |
| `npm run test:fixture-determinism` | **APROBADO** | `h264_videotoolbox` (`h264-720p`) y `hevc_videotoolbox` (`hevc-1080p`), ambos `bitstreamDeterministic: true`, `byteDeterministic: false`. |
| `npm run smoke:bundle` | **APROBADO** | `protocol 2`, `HAP: 2.3.0-homekit4k.1 NATIVE`. |
| `npm run test:audio` | **FALLIDA (fixture ausente)** | Falta `.lab-artifacts/audio/pcma-8k-mono.wav`. |

---

## 2. Contraste con la auditoría de Codex (puntos clave para el siguiente paso)

1. **Coincidencia total en Werift `0.26.0` vs `0.28/0.29.2` y DTLS 1.3**:
   - [`src/hksv3/WebRtcSecureVideoSession.ts`](../src/hksv3/WebRtcSecureVideoSession.ts#L77-L106) (`replayEarlyDtls`) accede a internos privados de Werift (`transport.dtls?.transport.socket` y `socket.onData`).
   - La matriz `0.26` / `0.27` / `0.28` / `0.29.2` ejecutó JS precompilado de `v0.7.2`, por lo que **no** sustituye una compilación `tsc` contra los tipos de `0.29.2` ni una prueba remota real en Casa.
   - **Decisión compartida:** mantener `werift 0.26.0`, Node 24 LTS y `@homebridge/hap-nodejs` vendorizado (`2.3.0-homekit4k.1`) hasta reproducir la regresión en una sesión WebRTC remota real.

2. **Aclaración arquitectónica (Local vs. Remoto en Apple Home)**:
   - En producción (Mac mini `192.168.110.62`), el streaming y Talk en **red local (LAN)** no pasan por Werift, sino por [`LocalRtpDelegate.ts`](../src/hksv3/LocalRtpDelegate.ts) + [`CameraUiTalkbackSession`](../src/h264/LiveRtpSession.ts) + [`VimtagRtdpTalkbackClient`](../src/vimtag/VimtagRtdpClient.ts) / `NooieSpeaker` / `Go2RtcBackchannelClient`.
   - `WebRtcSecureVideoSession.ts` (Werift) se usa para **acceso remoto vía relé de Apple (Home Hub)**. Por tanto, cualquier validación física de Werift `0.29.2` / DTLS 1.3 debe probarse específicamente **fuera de la LAN** (ej. datos móviles a través de Apple TV/HomePod) capturando SDP, PT, SSRC y `onTrack`.

3. **Hallazgos adicionales resueltos en esta sesión (post-`0.7.2`)**:
   - **Audio silencioso persistente en grabación HKSV**: [`CameraUiHdsRecordingDelegate.ts`](../src/recording/CameraUiHdsRecordingDelegate.ts) quedaba indefinidamente en `anullsrc` si `stream_2` fallaba al arranque; se añadió reintento automático cada 2 minutos (`silentAudioRetryMs`) sin cortar subidas activas.
   - **Fallback de audio en directo HEVC**: [`LocalRtpDelegate.ts`](../src/hksv3/LocalRtpDelegate.ts) ahora cae al audio de `stream_1` si `stream_2` falla al iniciar y no tumba el video si la pista de audio secundaria se desconecta.
   - **Bloqueo de Talk y altavoz MQTT por vistas pasivas**: [`LiveRtpSession.ts`](../src/h264/LiveRtpSession.ts) usaba `ccm_talk` de forma ansiosa en cada vista pasiva de HomeKit (`samples=0`), provocando `ccm.system.err` en dispositivos concurrentes y bloqueando el altavoz MQTT (`liveUsers > 0`). Se implementó `lazyVimtagTalkback` con liberación tras 15 s de inactividad.
   - **Resiliencia Vimtag tras cortes de luz**: [`CameraAccessoryManager.ts`](../src/accessories/CameraAccessoryManager.ts) y [`VimtagLights.ts`](../src/vimtag/VimtagLights.ts) reintentan descubrimiento y sesión MIPC automáticamente.
   - **Luces en Home Assistant vía MQTT**: [`MqttPtzBridge.ts`](../src/mqtt/MqttPtzBridge.ts) exporta luces nativas y `Luz blanca Vimtag` para todas las cámaras incluso con `speakerAlertsOnly: true`.

4. **Aviso `mqtt → ws@8.22.1` (severidad alta)**:
   - En el entorno de producción actual, MQTT opera por TCP plano en LAN (`192.168.110.147:1883`) sin WebSockets expuestos, por lo que la exposición real es mínima; conviene actualizar `mqtt` (`5.16.1` → `5.17.0`) en la siguiente versión junto con las pruebas de reconexión.
