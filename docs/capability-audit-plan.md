# Auditoría de perfiles, HEVC, entidades y estado HomeKit

Fecha: 2026-10-20
Versión inspeccionada: 0.6.4
Rama: `fix/remote-webrtc-observability`

## Alcance y orden

Se mantiene el orden acordado: (1) clasificación automática de H.264/HEVC sin interferir con H.264; (2) comprobar preservación de video HEVC; (3) descubrir entidades Camera.UI y auditar audio bidireccional; (4) verificar la luz indicadora de HomeKit. No se modifica `CameraUiHdsRecordingDelegate.ts`, la ruta de grabación/detección HKSV ni la implementación de H.264 live/recording. No se restablece pairing.

## 1. Perfil automático por códec

**Hallazgo:** el formulario Admin global ofrecía `CLASSIC_H264` como valor predeterminado. Además, `CameraAccessoryManager.enable()` convertía cualquier error de sondeo en H.264. Eso podía seleccionar el delegate incorrecto para una cámara HEVC o exportar como H.264 una fuente cuyo códec se desconocía.

**Cambio aplicado:** el formulario ya no pide un protocolo manual. La selección usa una sonda reciente de la fuente; un códec H.264/HEVC declarado por Camera.UI sirve de respaldo solo cuando la sonda no aporta un códec reconocido. Si la fuente permanece sin confirmar, se rechaza la exportación. Una selección manual que contradiga la sonda también se rechaza. Las cámaras nuevas quedan sin exportar hasta que el usuario selecciona explícitamente la cámara/fuente y HomeKit 4K confirma el códec.

**Aislamiento:** las rutas existentes siguen separadas por `videoMode`: H.264 usa sus delegates clásicos y HEVC usa Secure Video/WebRTC. Este cambio no modifica la implementación de los delegates H.264. El perfil de transporte/audio que corresponde al códec vive en el código del plugin y se aplica a futuras cámaras identificadas con ese códec; la identidad, fuente elegida y estado de pairing siguen siendo datos locales por cámara.

**Límite:** quitar una cámara no exporta automáticamente otra ni sincroniza el pairing entre computadoras. En otro equipo se aplica la política incluida en esa versión del plugin, pero hay que seleccionar/exportar cada cámara y emparejarla allí.

## 2. Preservación de HEVC

**Código inspeccionado:** `LocalSecureVideoRtpDelegate` clona el paquete RTP recibido, conserva el payload HEVC y modifica el payload type/SSRC negociados antes de protegerlo con SRTP. No llama a un decodificador ni codificador de video. En WebRTC, `HapWebRtcDelegate` agrupa los NAL HEVC de una access unit, aplica SFrame al contenido comprimido y lo vuelve a paquetizar para el RTP negociado; tampoco hay decodificador/codificador de video en esa ruta.

**Estado correcto de diagnóstico:** `UNKNOWN_NOT_VERIFIED` sigue siendo el predeterminado para cada sesión. La resolución o el códec declarado no bastan para marcar passthrough verificado. La captura de laboratorio disponible compara una fuente Camera.UI con un fixture, no observa por sí sola el resultado cifrado que recibió HomeKit. Para subir a `VERIFIED_PASSTHROUGH` hace falta evidencia correlacionada fuente→salida de la sesión real.

**Conclusión:** el código inspeccionado preserva HEVC y no recodifica video, pero eso no constituye una verificación empírica de salida para todas las cámaras, transportes, hubs o redes. El usuario confirmó audio live en su instalación al iniciar esta revisión; esa confirmación no demuestra por sí sola passthrough universal.

## 3. Entidades, plugins de Camera.UI y talkback

**Entidades:** HomeKit 4K consulta sensores que Camera.UI asigna a cada `cameraId`. Motion, Doorbell, Light/Brightness, Siren y Battery se mapean a servicios HAP neutrales. Los sensores añadidos después de publicar el accesorio ahora se enlazan al accesorio existente sin duplicar servicios ni recrearlo. La liberación de un sensor aún no elimina dinámicamente el servicio HAP ya creado; queda pendiente manejar esa eliminación/actualización de topología.

**Hub/otros plugins:** Camera.UI debe exponer el sensor/evento y su asociación con la cámara. El plugin no puede inferir que OpenCV, CoreML u otro plugin produjo una detección si el SDK no entrega ese origen. El QR solo contiene los datos HAP para emparejar el accesorio; los servicios y entidades se anuncian por separado en la descripción HAP.

**Audio bidireccional:** no está implementado. Las fuentes WebRTC y RTP se abren con `backchannel: false`; la actualización de claves SFrame entrantes para audio/talkback falla explícitamente porque falta esa ruta. El audio de cámara hacia HomeKit (live/recording) es una función distinta y no implica que HomeKit pueda enviar voz a la cámara.

## 4. Luz indicadora

El accesorio real HEVC se construye con el `SecureVideoController` de HAP-NodeJS. Su controlador incluye `operatingModeIndicator` en `serialize()` y lo restaura con `deserialize()`. Se añadió una prueba usando la dependencia HAP real para verificar que el estado OFF se conserva en el estado serializado y vuelve como OFF al restaurarlo. HAP maneja ese estado en el estado persistente del controlador del accesorio; no se debe reemplazar la identidad ni borrar `AccessoryInfo` para arreglarlo.

La característica Camera Operating Mode Indicator comunica el estado al ecosistema HomeKit. El SDK de Camera.UI no proporciona aquí una operación que confirme o cambie el LED físico de cada modelo de cámara. Una segunda implementación de servicio local RTP dentro del repositorio mantiene una variable temporal, pero no está conectada a `CameraAccessoryManager`; no se toma como la ruta activa ni como evidencia de persistencia.

## Pendientes y siguiente validación

1. Capturar, por sesión, evidencia fuente→RTP/WebRTC descifrada en un banco controlado, manteniendo secretos fuera de logs; clasificar cada resultado como `VERIFIED_PASSTHROUGH`, `REMUX/REPACKETIZATION`, o `UNKNOWN_NOT_VERIFIED`.
2. Probar de extremo a extremo más de una fuente HEVC y H.264 en Apple Home, incluida LAN y acceso remoto, sin cambiar sus rutas de video.
3. Completar la retirada de servicios al eliminar un sensor Camera.UI y preservar asociaciones por cámara.
4. Implementar talkback solo después de confirmar una API Camera.UI de backchannel y la negociación HomeKit/SFrame que se debe soportar.
5. Verificar en la app Casa que la luz indicadora permanece apagada tras cerrar/abrir la vista y reiniciar el worker, sin borrar el pairing. A nivel de código, HAP ya serializa/restaura este estado.

## Validación automatizada de este cambio

`pnpm check`: build, typecheck, lint y pruebas. Cobertura de la batería: 209 pruebas totales, 203 aprobadas, 0 fallidas y 6 omitidas por requerir FFmpeg de Camera.UI o una prueba multimedia opcional. Estas pruebas no sustituyen la verificación de Apple Home con todas las cámaras.
