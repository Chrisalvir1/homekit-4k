# HOMEKIT 4K — by Chrisalvir

![HOMEKIT 4K — by Chrisalvir](logo.png)

<!-- github-release-version:start -->
**Versión actual:** **v0.8.5** · [Último Release](../../releases/latest) · [Changelog](CHANGELOG.md)
<!-- github-release-version:end -->

**Última beta:** **v0.8.5-beta.11** · [Tag beta.11](../../tree/v0.8.5-beta.11) · [Changelog beta](../../blob/v0.8.5-beta.11/CHANGELOG.md)

**HOMEKIT 4K** exporta las cámaras configuradas en **Camera.UI** hacia **Apple Home (HomeKit)** como accesorios IP independientes, conservando el códec nativo de cada cámara (**H.264** clásico mediante HDS o **HEVC/H.265** 2K/4K mediante **HKSV3 + CMAF** preparado para **tvOS 27.3 / iOS 26.x+**).

---

## Novedades clave de v0.8.5 (estable)

- **Migración a `HAP-NodeJS 2.4.0` (`2.4.0-homekit4k.1`):** mayor estabilidad y compatibilidad moderna con Apple Home, tvOS e iOS en **todas las cámaras**, conservando identidades, emparejamientos, grabaciones e IIDs existentes.
- **Snapshots siempre frescos en todas las cámaras (H.264 y HEVC/HKSV3):**
  - Enrutador HDS único por conexión para `ipcamera.snapshot` y preservación real de `EventSnapshotsActive` y `PeriodicSnapshotsActive` al guardar y restaurar estado.
  - Prioridad a frames frescos en Camera.UI, mayor margen de espera en Go2RTC (`6 s`) para H.264, expiración (`5 min`) del caché en memoria y confirmación `ACK` en diagnóstico.
- **Grabación HDS y CMAF más confiable en todas las cámaras:**
  - Espera de `ACK` de cierre HDS restaurada a **`30 s`** para evitar cancelaciones prematuras (`CANCELLED`).
  - Propiedad estricta por sesión HDS al reutilizar `streamId`, conservación del postroll en aperturas tardías y respaldo solo-video + audio silencioso cuando una fuente H.264 falla al abrir ambos tracks juntos.
  - Limpieza segura de cachés/registros HAP huérfanos sin afectar accesorios emparejados.
- **Streaming remoto WebRTC y datos móviles sin transcodificación:**
  - Pacing de paquetes RTP y cola por cuadros completos (AU) que evita enviar fotogramas rotos bajo saturación.
  - Perfil nativo a `20 fps` en WebRTC sin recodificar video y diagnóstico detallado de `ICE`/`DTLS` y origen de cierre.
- **Controles e integración HomeKit / Home Assistant (MQTT) para todas las cámaras compatibles:**
  - Exposición bidireccional de **luz**, **modo privacidad** y **sirena continua** (sin auto-apagado y con coordinación automática frente a TTS/avisos).
  - Nombres cortos y claros en HomeKit mediante `ConfiguredName` (`Luz blanca`, `Modo privacidad`, `Sirena`) y nombres identificables en Home Assistant/MQTT.
  - Limpieza de entidades PTZ innecesarias en MQTT y de registros previos retenidos.
- **Detección y rearmado más estable en todas las cámaras:**
  - Expiración individual por sensor, enfriamiento de `5 s` desde el flanco `OFF`, liberación segura de eventos continuos obsoletos y diagnóstico de suscripciones/escrituras de `MotionDetected`.
- **Dependencias:**
  - `@camera.ui/sdk` actualizado a **`1.5.9`** (manteniendo `typescript@6.0.3` y dependencias de desarrollo intactas).

## PTZ experimental en v0.8.5

En los ajustes de cada cámara, **Diagnóstico PTZ** muestra lo que comunica el proveedor. Activa los comandos y escribe los dos extremos medidos de cada eje separados por coma. Usa punto decimal para el zoom óptico. Deja vacíos los ejes sin calibrar. Confirma la telemetría, guarda y activa la opción experimental. La configuración anterior se conserva.

La opción **Native Apple Home PTZ (Experimental)** está apagada por defecto. Añade CameraControl al accesorio existente cuando el proveedor PTZ admite posición absoluta y existe una calibración verificada. Empieza por la inclinación vertical. La interfaz de Apple Casa y el movimiento desde ella siguen pendientes de validación física.

Consulta [requisitos, calibración y prueba reversible](docs/NATIVE_PTZ_RESEARCH.md). Conserva el emparejamiento actual. El servicio experimental no cambia los filtros de grabación ni controla la privacidad.

## Novedades clave de v0.8.4 (estable)

- **Estabilidad de grabación HDS y CMAF:**
  - Margen de cierre HDS (`closingTimeout`) ampliado de 12 a **30 segundos** en el runtime HAP vendored (`2.3.1-homekit4k.1`) para evitar cancelaciones prematuras (`CANCELLED / reason 3`) en grabaciones H.264/HEVC pesadas mientras Apple TV drena y confirma (`ack`).
  - Recuperación automática de flujos H.264/HEVC y preservación de la solicitud HDS mientras el productor se restablece.
- **Detección continua y segmentos estáticos:**
  - Reactivación inteligente de `MotionDetected` ante nuevos atributos clasificados (`attr:<n>`) en segmentos estáticos continuos (p. ej. vehículos estacionados con vista a la calle) respetando un enfriamiento de **30 segundos**.
  - Enfriamiento de **5 segundos** en reactivaciones basadas únicamente en actualizaciones sobre eventos liberados, manteniendo respuesta inmediata en `start` y `segment-start`.
- **Controles PTZ funcionales y diagnóstico:**
  - Publicación y reactividad de controles Switch PTZ cuando Camera.UI expone sensores compatibles, más diagnóstico `PTZ_DISCOVERY` por cámara.
- **Dependencias actualizadas:**
  - `@camera.ui/sdk@1.5.6`, `@camera.ui/cli@0.2.9`, `mqtt@5.18.0`, `ws@8.23.4`, `typescript-eslint@8.76.0` (manteniendo `typescript@6.0.3` y `@homebridge/hap-nodejs@2.3.1-homekit4k.1`).

## Novedades clave de v0.8.3 (preparado para tvOS 27.3)

- **HKSV3 + CMAF nativo para cámaras HEVC (`HKSV3_LOCAL_HEVC`):**
  - Migración del runtime vendorizado `@homebridge/hap-nodejs` a **`2.3.1-homekit4k.1`**, conservando identidades HAP, emparejamientos existentes, AID/IIDs y grabaciones históricas.
  - Grafo de servicios HAP alineado con Apple HKSV3 (eliminación controlada de `streamManagement0` en modo CMAF, servicios vinculados conforme a `seydx/HAP-NodeJS@9c246112`, y mantenimiento de `CameraUiHdsRecordingDelegate` requerido por `tvOS 27.3` antes de `BufferUploadCommand`).
  - Pipeline CMAF completo (`CMAFTracks`, `CMAFEncryption`, `CMAFIngest`): `User-Agent: HKSV/3.0`, pistas separadas `high` (HEVC) y `audio1` (Opus), alineación temporal, cajas `prft` (`version=1, flags=0`), anclaje NTP↔`tfdt`, cifrado `AES-256-GCM` y cierre limpio con `handleUploadStop`.
  - **`cmafSessionNumber` monotónico y recuperación automática ante `HTTP 400`** al cambiar de Central de la Casa o actualizar `CameraRecordingPublishingPoint`.
  - Fallback de audio silencioso Opus/CMAF en **8 s** y deadline de segmento CMAF de **25 s** para cámaras lentas o sin pista de audio rápida, además de soporte completo para fotogramas HEVC IRAP (IDR `19/20` y CRA `21`).
- **Estabilidad de `HomeAI` en Apple TV (`mediaanalysisd`):**
  - Eliminado el pulso artificial cada `185 s` (`motion-episode-refresh`) cuando una detección permanece estática en Camera.UI, evitando saturar los 4 slots concurrentes de análisis de Apple TV (`HMErrorDomain Code=3303`).
- **Desvinculación rápida y rotación automática de QR:**
  - `unlink()` acota el cierre de sesiones a `2.5 s`, usa `fastUnlink` para republicar con caché/fallbacks SDK y precalienta el nuevo código QR antes de responder a Camera.UI.
  - Al eliminar una cámara desde Apple Casa (`unpaired`), el plugin rota el PIN tanto en memoria como en disco y prepara automáticamente un QR nuevo.
- **Audio bidireccional (Talkback) y entidades auxiliares:**
  - **HEVC (`HKSV3_LOCAL_HEVC`):** Talkback operativo de forma nativa vía WebRTC (`sendrecv`, SFrame AES-128-GCM) y RTP local.
  - **H.264 (`CLASSIC_H264`):** El Talkback depende de que la cámara y Camera.UI expongan un canal de retorno de audio (`backchannel`) compatible.
  - **Entidades adicionales:** Luces blancas (p. ej. Vimtag), sensores de movimiento/batería/luz y timbres (`Doorbell`) se exponen y mantienen en ambos modos (`HEVC` y `H.264`) siempre que la cámara los soporte.

Consulta también el [Changelog completo](CHANGELOG.md), el [documento de validación v0.8.3](docs/V083_CMAF_VALIDATION.md) y las notas previas de [v0.8.1](docs/RELEASE_NOTES_0.8.1.md) y [v0.8.0](docs/RELEASE_NOTES_0.8.0.md).

---

## Cómo funciona (Arquitectura por códec)

| Modo HomeKit | Códec fuente | Streaming en vivo | Grabación HKSV | Talkback (audio bidireccional) | Entidades (luz, sensores, timbre) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`HKSV3_LOCAL_HEVC`** | **HEVC / H.265** (hasta 4K) | **Passthrough puro** (`-c:v copy`, cero transcodificación) | **HKSV3 CMAF** (`hvc1` + Opus, `AES-256-GCM`, cero transcodificación) | **Sí** (nativo WebRTC / RTP) | **Sí** (si la cámara dispone de ellas) |
| **`CLASSIC_H264`** | **H.264 / AVC** | **Passthrough** `<=1080p`; **transcodifica a `1920×1080`** si es `>1080p` (ej. 2K) | **HKSV clásico HDS** (`avc1` + AAC-LC) | **Depende de la cámara** (si expone `backchannel`) | **Sí** (si la cámara dispone de ellas) |

- **Política de CERO transcodificación y recomendación de códec:**
  - **HEVC / H.265:** es **100 % passthrough** tanto en vivo como en grabación HKSV3 (2K/4K nativos sin recodificar video).
  - **H.264:** es **passthrough** hasta `1920×1080` (`1080p`). Si una cámara H.264 entrega más de `1080p` (por ejemplo `2K`), se transcodifica a `1920×1080`. **Recomendación:** si la cámara solo tiene H.264 y está en 2K, baja la calidad de su fuente a **1080p** para mantener passthrough puro; y si la cámara soporta **HEVC/H.265**, selecciona **HEVC a 2K/4K** para evitar cualquier transcodificación.
- **Consumo mínimo de CPU (ej. Apple Silicon / Mac mini M4):** Al operar en passthrough sin recodificar video (únicamente remuxing fMP4/RTP y normalización ligera de audio), no lleva la CPU al máximo ni siquiera con más de una docena de cámaras activas en un Mac mini con Apple Silicon (como M4), evitando cuellos de botella frente a soluciones que transcodifican cada stream.
- **Detección automática de códec:** Al asignar o restablecer una cámara, Camera.UI sondea el stream y el plugin selecciona automáticamente `HKSV3_LOCAL_HEVC` o `CLASSIC_H264`.
- **Protección de emparejamientos e historial:** Las identidades HAP, `AccessoryInfo`, AID/IIDs y configuraciones por cámara se guardan en el volumen persistente de Camera.UI y se conservan al actualizar. Una cámara ya emparejada bloquea cambios accidentales de controlador (`H.264 ↔ HEVC`) hasta desvincularla explícitamente.
- **Override opcional por cámara:** Es posible desactivar CMAF por cámara mediante `recording.cmafExperimental: false` en `config/features.json` si se requiere diagnosticar un dispositivo específico.
- **Eventos de movimiento y detección:** Los eventos de movimiento y detección visual de Camera.UI alimentan el disparador `MotionDetected` de HomeKit tanto en `CLASSIC_H264` como en `HKSV3_LOCAL_HEVC`. La clasificación final (Personas, Animales, Vehículos) y la retención de clips en iCloud dependen de la Central de la Casa (Apple TV / HomePod).

---

## Requisitos e instalación

- **Camera.UI:** `>= 2.3.0`
- **Node.js:** líneas LTS soportadas `^22.18.0`, `^24` o `^26`
- **Plataformas:** macOS (ARM64/x64), Linux (ARM64/x64) y Windows (x64/ARM64). *(Validado en producción real sobre macOS ARM64 con tvOS 27.3).*
- **Instalación desde Camera.UI:** en la tienda de plugins de Camera.UI busca `camera-ui-homekit-4k` y selecciona **`@chrisalvir1/camera-ui-homekit-4k`**.

---

## Emparejamiento y desvinculación segura

1. Al asignar una cámara a HOMEKIT 4K, el plugin publica un accesorio independiente y genera su QR y código manual en la pestaña **Plugins → HOMEKIT 4K** de esa cámara.
2. Si necesitas cambiar una cámara de `CLASSIC_H264` a `HKSV3_LOCAL_HEVC` (o regenerar su vínculo):
   - Primero **elimina la cámara** desde la app **Casa** de Apple.
   - Después pulsa **"Restablecer vínculo y generar QR"** en Camera.UI; el plugin limpia `AccessoryInfo`, vuelve a sondear el códec real y entrega el nuevo QR.
3. Si solo deseas detener temporalmente la exportación sin perder el emparejamiento ni el historial HKSV, usa **"Dejar de exportar esta cámara"**.

---

## Reproducir TTS y avisos de Home Assistant (MQTT)

Con HOMEKIT 4K y MQTT conectado, copia la carpeta `custom_components/homekit4k_media` de este repositorio a `/config/custom_components/` en Home Assistant, reinicia y añade **HOMEKIT 4K · Altavoces** en **Ajustes → Dispositivos y servicios → Añadir integración** (tema base predeterminado: `homekit4k`).

- Expone un `media_player` por cada cámara Vimtag con altavoz y Ring con canal de voz Opus disponible en Camera.UI.
- Admite **Texto a voz → Hablar** (`tts.speak`) y **Reproducir contenido multimedia** (`media_player.play_media`) hasta 120 s / 8 MiB por solicitud.
- En **Vimtag**, también puedes activar **Exportar solo avisos de voz** y configurar el audio personalizado (ruta absoluta o Base64 de hasta 30 s) en **Altavoz Vimtag → Cambiar audio del aviso** para dispararlo con `button.press`.
- Si Apple Casa abre el micrófono (Talkback), el altavoz da prioridad al micrófono de Casa.

---

## Desarrollo y verificación

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test:coverage
pnpm bundle:camera-ui
pnpm smoke:bundle
```

Las pruebas automatizadas (`pnpm check`, `smoke:bundle`) complementan, pero no sustituyen, la verificación de reproducción, grabación y notificaciones en Apple Casa con hardware real. Consulta las [notas de perfiles de códec](https://github.com/Chrisalvir1/homekit-4k/blob/main/docs/HKSV3_HEVC_CHANGES.md).

---

## Licencia y canal de publicación

El paquete es público en npm bajo licencia propietaria: los usuarios pueden descargar, instalar y ejecutar una copia sin modificar; no se permite modificar ni redistribuir sin autorización expresa del autor. La versión pública actual se encuentra en [Releases](../../releases/latest). Usa el instalador de plugins de Camera.UI para instalar o actualizar.
