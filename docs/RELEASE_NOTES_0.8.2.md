# HOMEKIT 4K v0.8.2

## Resumen

`v0.8.2` restablece la grabación de clips HKSV para cámaras `HKSV3_LOCAL_HEVC` en `tvOS 27.3 RC` manteniendo el streaming en vivo en **HEVC passthrough** y sin alterar emparejamientos HAP ni clips previos en iCloud.

## Cambios principales

- **Live en vivo HEVC passthrough:** WebRTC y Multi-Tier RTP continúan exactamente igual que en `v0.8.1`.
- **Grabación HDS en H.264:**
  - Cuando la cámara tiene un substream `H264` disponible, la grabación HDS lo usa con `-c:v copy`.
  - Cuando todas las fuentes están en HEVC, `AudioOnlyFmp4Session` usa `h264_videotoolbox` (aceleración por hardware en macOS Apple Silicon, con fallback `libx264`) para entregar `avc1` + `AAC-LC` (`1920x1080` máx., GOP 4 s) por HDS.
- **CMAF diferido a `v0.8.3`:** el trabajo de ingesta CMAF HEVC passthrough permanece preservado en la rama `feat/hksv3-cmaf-jardin-pilot` para una futura versión cuando tvOS 27 dispare `BufferUploadCommand`.
