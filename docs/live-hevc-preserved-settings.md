# Ajustes HEVC live conservados

Confirmación funcional del usuario: 2026-10-18, cámara IPCAM IPC.

La implementación común de LocalSecureVideoRtpDelegate conserva el SSRC de PREPARE para Multi-Tier, separándolo del manejo legacy. Emite SR SRTCP cada 1000 ms por los puertos RTP, con reloj de video 90000 Hz y Opus 48000 Hz. El timer se libera al cerrar la sesión.

OpusRtpTranscoder consume PCM16LE mono a 8000 Hz desde PCMA y produce Opus mono a 48000 Hz, 20 ms, PT 111. Keepalive: 320 bytes por 20 ms. Video no entra al transcodificador.

Los parámetros se instancian para cada sesión y no contienen IP, UUID, PIN ni claves de la cámara de prueba. Las futuras cámaras HEVC exportadas usan las mismas clases. No se exporta ninguna cámara automáticamente. Resolución nativa proviene del perfil de la fuente; no se limita a 2560×1440.

No se modifican grabación/detección, CameraUiHdsRecordingDelegate ni identidades de HomeKit. El bundle generado es local para revisión; no se publica. Otras cámaras, fuentes de audio y resoluciones requieren validación real antes de afirmar compatibilidad. La tabla de tiers anunciada requiere revisión antes de publicación general; no certifica múltiples fuentes nativas concurrentes.
