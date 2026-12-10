# HOMEKIT 4K — by Chrisalvir

![HOMEKIT 4K — by Chrisalvir](logo.png)

<!-- github-release-version:start -->
**Versión actual:** **v0.8.3-beta.4** · [Último Release](../../releases/latest) · [Changelog](CHANGELOG.md)
<!-- github-release-version:end -->

**Novedades de v0.8.3-beta.1 (canal `beta`).** Basada exclusivamente en `v0.8.1` (`caf2fd7`), habilita la arquitectura nativa HKSV3 + CMAF para todas las cámaras HEVC compatibles (con override individual por cámara en `config/features.json`), migra el runtime vendorizado `@homebridge/hap-nodejs` a **`2.3.1-homekit4k.1`** conservando emparejamientos e IIDs, porta `CMAFTracks.ts`, `CMAFEncryption.ts` y `CMAFIngest.ts` (`User-Agent: HKSV/3.0`, pistas separadas `high`/`audio1`, `AES-256-GCM`, `cmafSessionNumber` persistente y `prft` v1 flags=0), y actualiza dependencias compatibles manteniendo TypeScript `6.0.3` y las rutas H.264 intactas. Consulta el [Changelog](CHANGELOG.md) y el [documento de validación](docs/V083_CMAF_VALIDATION.md).

**Novedades de v0.8.1.** Actualización de dependencias (`werift 0.29.3`, `@camera.ui/sdk 1.5.2`, `@camera.ui/cli 0.2.3`, `mqtt 5.17.0`, `@types/node 26.6.11`, `eslint 10.16.0` y `typescript 6.0.3`) manteniendo intactas todas las rutas de streaming, grabación HKSV, Talkback HEVC y MQTT de `v0.8.0`. Consulta el [Changelog](CHANGELOG.md) y las [notas de v0.8.1](docs/RELEASE_NOTES_0.8.1.md).

**Novedades de v0.8.0.** Talkback HEVC por datos móviles (WebRTC vía Home Hub con `werift 0.29.2`, `sendrecv` persistente y Payload Types dinámicos `96–127`, incl. `PT 97`), corrección de carrera en Talk Vimtag bajo demanda (`lazyStarting`), recuperación de audio HEVC silencioso, luces blancas MQTT en todas las cámaras (`speakerAlertsOnly`) y actualización explícita de dependencias. Consulta el [Changelog](CHANGELOG.md) y las [notas de v0.8.0](docs/RELEASE_NOTES_0.8.0.md).

**Novedades de v0.7.2.** Blindaje de historial HKSV e `iid`s permanentes, escalera HEVC 4K → 2K → 1080p → 720p y FPS dinámicos (`15/20/25/30 fps`) en H.264/HEVC, manteniendo passthrough puro (`-c:v copy`) salvo H.264 >1080p. Consulta el [Changelog](CHANGELOG.md) y el [resumen técnico](docs/DEPENDENCY_UPDATE_2026-11-25.md).

**Novedades de v0.7.1.** Grabación basada en la detección activa, protección de los emparejamientos y passthrough H.264 de Ring al coincidir con 1080p. Consulta las [notas de v0.7.1](docs/RELEASE_NOTES_0.7.1.md).

**Novedades de v0.6.34:** recuperación de fuentes RTSP, conservación del estado de audio al reemplazar accesorios, sondeo de códec confirmado y resondeo en segundo plano. Consulta las [notas de versión](docs/RELEASE_NOTES_0.6.34.md) y el [alcance de validación](docs/audits/REPAIR_AFTER_0.6.33.md).

HomeKit 4K exports cameras assigned to the plugin in Camera.UI as separate
Apple Home accessories. Camera.UI remains the source of camera streams,
capabilities, sensors, and detector configuration.

When Camera.UI assigns a camera to this plugin, the plugin probes its available
source and publishes it automatically once it can confirm H.264 or HEVC. A user
can stop a camera's export in that camera's settings; this choice persists and
prevents automatic republication. An unavailable/unknown source is retried with increasing waits while export remains enabled. Selecting a different source also retries publication.

**En v0.6.33:** se añadieron reintentos de grabación y recuperación de sesiones. La v0.6.34 corrige problemas detectados en esa recuperación; consulta el [changelog](CHANGELOG.md).

La validación incluye pruebas de recuperación, FFmpeg real con vídeo sintético y el paquete instalable de Camera.UI. El apagón con cámaras físicas, el guardado final en iCloud y AAC-ELD con el binario real de Camera.UI siguen pendientes de comprobación.


## Current behavior

- H.264 sources at or below 1920×1080 are sent without video transcoding;
  measured larger H.264 sources use a 1920×1080 output path. Audio is handled
  separately according to HomeKit negotiation.
- HEVC/H.265 uses its separate live and HKSV3 paths. HEVC recording and live
  implementations are isolated from the H.264 resolution policy.
- Camera.UI motion and visual detection events feed HomeKit's motion trigger for
  both H.264/HKSV and HEVC/HKSV3 accessories. The bridge forwards observations;
  it does not force-enable CoreML/OpenCV, bypass their zones or thresholds, or
  dictate Apple's final People/Animals/Vehicles classification.
- HomeKit recording choices and clip classification are controlled by the
  paired Home Hub and the settings in Apple Home. A plugin event or HDS media
  request alone does not prove that Apple saved a clip. In the latest real
  validation, a Tapo vehicle event reached the bridge and caused a Home Hub
  media request; saved vehicle/animal clips were not yet confirmed.
- Pairing identities and per-camera persistent settings are stored by the
  Camera.UI plugin runtime. Do not delete them when updating the package.

## Requirements and installation

The package declares Camera.UI >=2.3.0 and Node.js on the supported LTS lines ^22.18.0, ^24 or ^26. Starting with
0.6.15, npm allows installation on macOS, Windows, and Linux on x64 or ARM64.
The runtime has only been exercised on macOS ARM64; Windows, Linux, and macOS
Intel still need real-host validation before they can be called verified.
In Camera.UI's plugin store, search for the shorter text `camera-ui-homekit-4k`
and select the scoped package `@chrisalvir1/camera-ui-homekit-4k`.

## Reproducir TTS y archivos de Home Assistant

Con HOMEKIT 4K 0.6.57 o posterior y MQTT conectado, copia la carpeta
`custom_components/homekit4k_media` de este repositorio a `/config/custom_components/`
en Home Assistant. Reinicia Home Assistant y añade **HOMEKIT 4K · Altavoces**
en **Ajustes → Dispositivos y servicios → Añadir integración**. Usa el tema base
`homekit4k` si conservas el valor predeterminado.

Aparecerá un `media_player` por Vimtag con altavoz y por Ring con canal de voz
Opus disponible en Camera.UI. En una automatización, elige **Texto a voz →
Hablar** (`tts.speak`) o **Reproducir contenido multimedia**
(`media_player.play_media`). Selecciona un altavoz y, para un archivo, elige
el MP3, WAV, M4A u otro audio desde **Multimedia → Mis archivos multimedia**.

Home Assistant envía el audio seleccionado por MQTT. Se reproducen hasta 120
segundos por solicitud, con un máximo de 8 MiB por archivo. El audio de esas
solicitudes se procesa de forma temporal. Si Casa ocupa el canal de voz, el
altavoz da prioridad al micrófono de Casa.

## Avisos de voz en Vimtag desde Home Assistant

En los ajustes globales de HOMEKIT 4K, configura el broker en **Home Assistant · MQTT**.
Activa **Exportar solo avisos de voz** si Camera.UI ya publica las demás entidades.
Con MQTT Discovery habilitado, busca **Reproducir aviso de movimiento** en el
dispositivo de cada Vimtag con talkback. Usa ese botón como destino de la acción
`button.press` y elige el disparador en Home Assistant.

En los ajustes de cada cámara en Camera.UI, abre **Altavoz Vimtag → Cambiar
audio del aviso**. Copia la grabación al servidor de Camera.UI, pega su ruta
absoluta y pulsa **Importar audio**. También puedes pegar Base64 de un archivo de hasta unos
630 KB. Se admiten formatos que lea el FFmpeg integrado, como MP3, WAV, M4A y OGG.
El plugin convierte y guarda los primeros 30 segundos. Puedes reemplazarlos o
restaurar la frase «Alerta. Se ha detectado movimiento» sin cambiar la entidad.

El aviso tiene un intervalo mínimo de 30 segundos por cámara. Una sesión de
talkback abierta en Casa tiene prioridad.

## Development

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test:coverage
pnpm bundle:camera-ui
pnpm smoke:bundle
```

Automated checks and real-host evidence are different: test results do not
replace playback, recording, or detection confirmation in Apple Home. See the
[public codec-profile notes](https://github.com/Chrisalvir1/homekit-4k/blob/main/docs/HKSV3_HEVC_CHANGES.md).

## Public release status

The package is public on npm under a proprietary license: users may download,
install, and run an unmodified copy; modifying or redistributing it is not
permitted without the author's written permission. The current GitHub version is
listed under [Releases](../../releases/latest).
Use Camera.UI's supported plugin installer to install the latest public release.
