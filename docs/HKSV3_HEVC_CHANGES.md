# Perfiles compartidos H.264/HKSV y HEVC/HKSV3

Los perfiles se seleccionan a partir del códec medido o declarado de la fuente
cuando Camera.UI asigna una cámara con una fuente utilizable. Viven en el plugin
y no dependen del ID o nombre de una cámara concreta. Cada accesorio conserva su
identidad, fuente y preferencias de Apple Home.

La cámara se publica automáticamente al asignarla si el códec se puede confirmar
y existe una fuente usable. Si el usuario elige «Dejar de exportar», ese
accesorio no se publica automáticamente de nuevo. Si la fuente aún no está
disponible o el sondeo falla, el plugin reintenta hasta tres veces y permite
reintentar al cambiar la fuente desde sus ajustes.

## Rutas

- HEVC/H.265 usa la ruta segura HKSV3 separada de H.264. El video live y de
  grabación se conserva comprimido; este cambio no añade transcodificación de
  video.
- H.264 usa HKSV. El video medido de hasta 1920×1080 va en passthrough; fuentes
  mayores usan la conversión existente a 1920×1080.
- El audio H.264 live usa la negociación y normalización de su ruta HKSV. Esta
  regla se mantiene separada del transporte live HEVC/HKSV3.
- El audio live se negocia y se envía por la ruta RTP/WebRTC HEVC existente.
- La grabación HKSV y HKSV3 usa audio AAC-LC cuando Casa tiene
  `RecordingAudioActive` habilitado y la fuente ofrece audio.
- Los sensores y eventos de Camera.UI que estén asignados a una cámara se
  enlazan con su accesorio HomeKit. El plugin no cambia los umbrales ni asigna
  CoreML/OpenCV por su cuenta; HomeKit decide qué clips guarda y qué etiqueta
  muestra el hub.

La activación de OpenCV/CoreML y la asignación de sus sensores se hacen en
Camera.UI. Que esos plugins estén instalados o habilitados globalmente no prueba
que sus sensores estén asignados a cada cámara. El plugin solo puede exportar
las entidades y eventos que Camera.UI entregue asociados a esa cámara.

## Defaults de audio de grabación

El valor de `RecordingAudioActive` se restaura de forma independiente para cada
accesorio HomeKit. El plugin enciende el audio una vez por perfil y cámara,
después de restaurar el estado HAP, y guarda la versión aplicada solo si el
controlador y la característica están disponibles. H.264 y HEVC tienen números
de versión independientes para que cambiar el códec no reescriba la elección
guardada en el otro perfil. Las preferencias elegidas después en Casa se
conservan en publicaciones futuras.

Una entrada de cámara que no contenga audio no puede producir audio real para
la grabación. En ese caso los diagnósticos mostrarán `audioCodec: none`; no se
debe confundir con el audio Opus del stream live, que usa una captura separada.

## Límites de verificación

Las pruebas locales verifican los defaults de ambos perfiles. La
confirmación de extremo a extremo requiere que el Home Hub solicite un clip y
que Casa guarde una grabación con audio real. Las etiquetas de persona, animal y
vehículo solo se consideran confirmadas cuando los eventos Camera.UI llegan al
puente y el hub guarda el clip correspondiente.
