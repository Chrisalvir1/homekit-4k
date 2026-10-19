# HKSV3 + HEVC + Opus: resumen de cambios

Aplica a **toda cámara con fuente HEVC**: `src/index.ts` selecciona automáticamente `HKSV3_LOCAL_HEVC` cuando la fuente probada es HEVC (H.264 usa `CLASSIC_H264`). Video siempre en passthrough (`-c:v copy`); solo el audio se transcodifica (PCMA → Opus).

## Stream en vivo (ya verificado)
- `src/hap/SrtpContext.ts`: SRTCP (`protectRtcp`, RFC 3711).
- `src/hksv3/LocalRtpDelegate.ts`: conserva los SSRC preparados, enlaza a `sourceAddress` y envía Sender Reports cada 500 ms.
- Tier de video/audio anunciado = `1` (se conserva para no romper el emparejamiento).

## Detección de movimiento
- `src/accessories/CameraAccessoryManager.ts`:
  - `sensorsChanged()` ahora enlaza sensores de movimiento registrados **después** de publicar (OpenCV se registra ~24 ms tarde; antes nunca se enlazaba, por eso `MotionDetected` no llegaba a HomeKit).
  - `onDetectionEvent` acepta `event.types` y `event.triggers`, y consulta los sensores vigentes.

## Grabación de eventos (CMAF, Opus)
Causa raíz (log): `CMAF fragment lacks timing or a leading keyframe`. FFmpeg usaba `-frag_duration 2s`, que corta a mitad del GOP (~3 s) y produce fragmentos sin keyframe inicial; el delegado abortaba toda la sesión.
- `src/recording/AudioOnlyFmp4Session.ts`: `-frag_duration` → `-min_frag_duration` (fragmentos alineados a keyframe; verificado en vivo: 60 muestras, `keyframes=[0]`).
- `src/recording/HevcOpusCmafDelegate.ts`:
  - Inicia el prebuffer en cuanto Casa activa la grabación.
  - Fragmentos inválidos se omiten en vez de matar la sesión; se recupera tras un fallo.
  - Diagnósticos: `clip-start`, `clip-segment`, `clip-uploaded`, `cmaf-upload` (errores), `publishing-point`, `client-certificate`, `buffer-activity`.
- Se mantiene `ingest` CMAF (el hub ya lo aprovisionó: publishing point, certificado y llave guardados), por lo que no se rompe el vínculo.

## Verificación
`pnpm check`: 171 pruebas OK, 6 omitidas (requieren FFmpeg).
