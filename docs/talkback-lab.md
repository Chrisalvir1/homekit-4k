# Talk de HomeKit y luz blanca de Vimtag

Trabajo de laboratorio en `codex/talkback-lab`, con v0.6.38 (`90349b4`) como base. La instalación activa sigue en v0.6.38. La ruta experimental solo se usa para cámaras H.264 seleccionadas por ID cuya sonda original no detecte Talk y que tengan habilitado el retorno de voz. Las Ring conservan su ruta de v0.6.38. El cambio se limita al micrófono de Casa hacia el altavoz de la cámara. La selección de fuentes, el vídeo en vivo, el audio de escucha y la grabación siguen por las rutas existentes de H.264/HKSV y HEVC/HKSV3.

## Qué quedó implementado

- **Talk para H.264.** El ajuste **Rutas de altavoz H.264 (experimental)** permite asignar una ruta RTSP en un go2rtc local a una cámara por su ID. El plugin negocia el retorno antes de anunciar Talk a Casa y comprueba la pista de nuevo al abrir la sesión. Recibe SRTP de Casa y envía audio RTP por la conexión dedicada. Los formatos admitidos para esta ruta son Opus a 48 kHz y PCMA o PCMU mono a 8 kHz.
- **LED blanco de Vimtag.** La copia experimental registra una luz Camera.UI con un ID estable cuando la cámara adoptada anuncia `s.white_light`. HomeKit 4K ya exporta las luces de Camera.UI. El control usa el cliente de Vimtag para leer el modo, aplicar blanco o rojo/IR y verificar la respuesta. Camino de la copia experimental en `VIMTAG PLUGIN/camera-ui-vimtag-talk-lab`. El paquete local quedó en `bundle/bundle.zip` dentro de esa copia.
- **Talk de Vimtag sigue pendiente.** El helper existente negocia RTDP y publica el micrófono del emulador. En el código de Canny Cam aparece `MediaEngine.onMicFrame`, que entrega PCM a `Mec.write` en un canal publicador. Falta confirmar que un canal con el destino de `ccm_talk` acepte PCM externo y que la voz se oiga en Jardín. El botón de Talk en Casa requiere completar esa conexión.

## Cómo probar con una C120

1. Preparar el alias `c120_talk` en una instancia de go2rtc para laboratorio con el [transporte Tapo nativo](https://github.com/AlexxIT/go2rtc/blob/master/internal/tapo/README.md). Usar las credenciales solo en la configuración de go2rtc. Confirmar el puerto RTSP local y que la fuente entregue una pista de retorno.
2. En una instalación de prueba de HOMEKIT 4K, abrir los ajustes globales del plugin y pegar este mapa en **Rutas de altavoz H.264 (experimental)**. Sustituir el ID y el puerto por los reales. El ID aparece en el estado de la cámara en los ajustes de HomeKit 4K.

   ```json
   { "ID_REAL_C120": "rtsp://127.0.0.1:8554/c120_talk" }
   ```

3. Guardar y reiniciar el plugin de prueba. Buscar `dedicated-talkback-probe` en el log. Abrir la C120 en Casa, pulsar el micrófono y confirmar que se oiga una frase en el altavoz. Al cerrar la vista, comprobar que la sesión se libera. Para retirar el ensayo, borrar ese ID del ajuste y reiniciar el plugin de prueba.

La misma ruta sirve para probar **Wyze o Ezviz** si el modelo y su transporte exponen un canal compatible. La **C402** requiere un transporte propietario capaz de enviar voz al altavoz. La configuración de laboratorio todavía no aporta ese transporte.

## Verificación

- HOMEKIT 4K compiló con Node 24 y pasó ESLint en los archivos editados. La suite ejecutó 311 casos con 306 aprobados, 5 omitidos y 0 fallos. Se usó el FFmpeg de Camera.UI para las pruebas que aceptan su ruta. Los cinco casos omitidos dependen de binarios o medios de prueba adicionales.
- La prueba RTSP confirmó que una oferta de solo escucha se rechaza. Con retorno habilitado, el servidor simulado recibió el RTP descifrado de la sesión de Talk con el payload type negociado.
- La copia experimental de Vimtag pasó TypeScript y la CLI de Camera.UI generó el paquete local. El control de luz nuevo y el Talk desde Casa quedan pendientes de prueba con dispositivos físicos.
- El trabajo fue local. `main` y los tags conservan sus referencias. No se instaló ni se publicó ningún paquete.
