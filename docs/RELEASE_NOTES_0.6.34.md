# HOMEKIT 4K v0.6.34

Esta versión corrige problemas de recuperación de grabaciones y estado de accesorios observados después de v0.6.33.

- Al fallar una entrada RTSP, HOMEKIT 4K solicita a Camera.UI actualizar la fuente antes del siguiente intento y usa la referencia de fuente vigente. Los intentos esperan progresivamente hasta 60 segundos. Un productor que deja de entregar fragmentos por 45 segundos se cierra antes de reconstruirse.
- Antes de reemplazar un accesorio, se guarda el estado pendiente de HomeKit para reducir la posibilidad de restaurar valores antiguos de grabación, incluido el audio. La elección guardada de audio se conserva.
- Las medidas HEVC requieren un sondeo real disponible. Un sondeo fallido ya no inventa resolución ni dispara una reconstrucción por códec no confirmado.
- El botón de resondeo inicia un trabajo de fondo por cámara, evita solicitudes duplicadas y muestra que el sondeo fue solicitado, sin afirmar que la publicación ya terminó.
- Se mantiene la base de rutas H.264/AAC y HEVC restaurada desde v0.6.32; no se anuncia una recuperación de una URL RTSP que Camera.UI siga devolviendo como 404.

## Verificación

Build, TypeScript, lint y suite: 304 pruebas, 297 aprobadas, 7 omitidas y 0 fallos. Las pruebas adicionales con FFmpeg real completaron 12 casos H.264 y 4 HEVC. El bundle de Camera.UI y su prueba smoke pasaron; smoke usa una inyección del SDK y no es una prueba con el host físico.

La verificación local no confirma que Camera.UI/go2rtc de la instalación pueda restablecer la ruta de Vimtag Cochera ni que Apple haya guardado los clips en iCloud. La recuperación real de esas cámaras debe confirmarse en el host.
