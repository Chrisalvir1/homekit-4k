# Regla atómica: perfil HEVC/HKSV3

**Estado:** perfil de producto vigente; revisión 1

**Ámbito:** cámaras exportadas por HomeKit 4K cuyo modo efectivo es `HKSV3_LOCAL_HEVC`

**Aislamiento:** esta regla no modifica ni configura el modo `CLASSIC_H264`.

## Regla

Para una cámara cuyo video HEVC haya sido confirmado, HomeKit 4K conserva el
bitstream HEVC de Camera.UI y convierte sólo el audio para el transporte en vivo
HKSV3/WebRTC. La ruta en vivo solicita audio PCMA mono a 8 kHz a node-av,
decodifica G.711 A-law y produce RTP Opus mono de 48 kHz, 20 ms y 48 kbit/s.
Los paquetes de audio se protegen con SFrame y se empaquetan para el RTP WebRTC
negociado. La señalización SFrame de salida se mantiene activa para esta ruta.

El video no pasa por un decodificador ni por un codificador de video. WebRTC
reagrupa las unidades HEVC necesarias para SFrame y las vuelve a paquetizar;
esa operación cambia el transporte RTP, no el códec de video. El delegado
Multi-Tier local conserva el video HEVC y lo protege con SRTP.

## Límites de aislamiento

- El perfil se selecciona por cámara/fuente y sólo se construye cuando el modo
  efectivo es `HKSV3_LOCAL_HEVC`.
- `CLASSIC_H264` conserva sus delegados y su ruta de audio propios. Ningún
  cambio del perfil HEVC debe cambiar su negociación, audio, grabación o
  resolución.
- La grabación y detección HKSV usan sus delegates y configuración existentes;
  esta regla de audio live no define ni altera su formato.
- No se modifica la identidad de accesorio, pairing, PIN ni estado persistente
  de HomeKit.
- No se fuerzan opciones en Camera.UI, go2rtc o la cámara física.

## Condiciones para una fuente

La regla es reutilizable para cualquier cámara que Camera.UI exponga como una
fuente compatible, pero no demuestra compatibilidad universal de todos los
orígenes. La fuente debe producir video HEVC utilizable y node-av debe poder
abrirla, conservar su video RTP y entregar PCMA para la ruta de audio. Si una
fuente RTSP/CUI u otro adaptador no ofrece ese formato, la sesión debe informar
el error real; no se debe anunciar que el audio fue normalizado exitosamente.

El perfil no depende de marca/modelo ni de una identidad de cámara. La
clasificación debe apoyarse en el códec sondeado o declarado por Camera.UI. La
ruta actual aún tiene que cambiarse para que un sondeo fallido o un códec
desconocido no se interprete silenciosamente como H.264; ese caso debe quedar
`UNKNOWN` y pedir selección/confirmación antes de publicar.

## Evidencia y límites actuales

- `pnpm typecheck` pasó para la revisión que introduce la normalización PCMA →
  Opus en la sesión WebRTC.
- `pnpm test` pasó: 201 aprobadas, 6 omitidas.
- La integración de prueba de FFmpeg confirma generación local de RTP Opus;
  las pruebas del empaquetador cubren el marcador RTP de origen.
- El usuario confirmó video HEVC remoto, detección y clips HKSV con audio antes
  de esta última corrección de audio live.
- El bundle 0.6.4 con esta regla quedó instalado en Camera.UI del MacBook. Falta
  confirmar en Apple Home que el audio audible live funciona con esta revisión.
- La clasificación de passthrough en el Admin sigue siendo
  `UNKNOWN_NOT_VERIFIED`; para declararlo verificado en cada clase de fuente se
  necesita evidencia correlacionada de unidades HEVC desde Camera.UI hasta la
  salida HomeKit/WebRTC.

## Cambios que requieren revisión de esta regla

Antes de cambiar codecs, relojes, canal, duración de paquete, cifrado, ruta de
video, selección automática de modo o aislamiento H.264/HEVC, actualizar esta
regla y añadir evidencia del caso afectado. No dar por validada una ruta por
metadatos, conteo de paquetes o pruebas unitarias solamente. La prueba de sonido
en Apple Home y la comparación de video en la salida son verificaciones
separadas.
