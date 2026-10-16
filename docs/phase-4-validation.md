# Fase 4 — Native Audio Engine

Estado: EN DESARROLLO. Versión: 0.4.0. Rama: phase/4-audio-engine.

## Cierre de Fase 3

PR #2: https://github.com/Chrisalvir1/homekit-4k/pull/2
Merge aprobado: 85406ee1e5f2bc594d9fdeee255a3cb28a0f3a29.
Tag anotado v0.3.0: HomeKit 4K — Phase 3 Native Video Engine.
Los tags v0.1.0 y v0.2.0 se conservaron intactos. Se repitieron check
(98/98), cobertura (90,63/77,99/92,31), test:media, verificador (14 intentos,
12 PASS, 1 FAIL, 1 UNKNOWN; 12/12 rutas), bundle, smoke y diff --check.
Una referencia local inválida con sufijo ` 2` impedía fetch; se conservó fuera
de refs en .git/hk4k-ref-backup antes de volver a sincronizar.

## Alcance de audio

Cuatro investigaciones independientes: H.264 live con pitido, H.264 recording
sin audio, HEVC live silencioso y HEVC recording como referencia conceptual.
Ninguna observación del plugin oficial demuestra una corrección en este plugin.

Se distinguen CLASSIC_CAMERA_AUDIO, MULTI_TIER_RTP_AUDIO, WEBRTC_AUDIO,
SECURE_VIDEO_AUDIO y HKSV_RECORDING_AUDIO. No se publican accesorios.
Video conserva la política de Fase 3; una conversión de audio nunca autoriza
un encoder de video ni una decisión de video diferente.

## Production Pilot futuro (no autorizado para ejecución en esta fase)

La restricción de tocar la Mac mini M4 se aplica durante el desarrollo y
validación de esta fase. Cuando los motores de video y audio estén aprobados
y exista un accesorio HomeKit funcional, el usuario autorizará un Production
Pilot separado. Comenzará con una sola cámara real. Antes de incorporarla se
retirará únicamente esa cámara de su exportación HomeKit actual para evitar
duplicados; las demás cámaras quedarán sin cambios.

Antes del cambio se conservarán configuración y procedimiento probado de
rollback para devolver inmediatamente esa cámara al plugin anterior. El piloto
registrará errores, reconexiones, codecs, audio/video, sesiones, recursos y
bundles de diagnóstico. La ampliación del despliegue requerirá evaluar esa
evidencia de hardware real. Esta nota no autoriza conectar producción ahora.

## Evidencia

REAL CAMERA.UI: pendiente de nuevas capturas sintéticas de audio.
REAL SYNTHETIC AUDIO: pendiente.
HARNESS: pendiente.
INFERRED: las causas de los problemas originales siguen siendo hipótesis.
NOT VERIFIED: Apple Home, HKSV/iCloud, SRTP, WebRTC, SFrame, Multi-Tier RTP,
PTZ, talkback y producción.

## Auditoría del SDK y HAP

COMPROBADO CON CÓDIGO REAL INSTALADO: Camera.UI 2.3.0 expone RtpSession con
códec, sampleRate, canales, frameDuration y payloadType de audio separados de
video. Fmp4Session solo expone encoderOptions para audio; node-av FMP4Stream
fija 44100 Hz y stereo al convertir audio no compatible. No se modifica el host.
El componente AAC mono usa el RTP del SDK más un muxer de audio independiente.

HAP clásico 2.2.3-homekit4k.1 enumera PCMU/PCMA/AAC-eld/OPUS/mSBC/AMR/AMR-WB
y 8/16/24 kHz para streaming; esto no define por sí solo el reloj RTP de Opus.
Recording enumera AAC-LC/AAC-ELD y 8/16/24/32/44,1/48 kHz. No se encontraron
contratos Multi-Tier RTP/WebRTC/SFrame en sus declaraciones auditadas. HDSFrame
(Data Stream) no es evidencia de soporte SFrame. Se documenta UNKNOWN y no se
anuncian capacidades inventadas. Referencia de reloj Opus: RFC 7587 §4.1
https://www.rfc-editor.org/rfc/rfc7587#section-4.1

## Primer harness

REAL SYNTHETIC AUDIO / HARNESS: cinco conversiones pasaron con FFmpeg de Camera.UI,
decodificación real, comparación de señal y control CLOCK_RATE_MISMATCH. Esto
no sustituye Camera.UI real. Los nuevos intentos se agregan al historial
docs/phase-4-harness.json, incluidas fallas.
