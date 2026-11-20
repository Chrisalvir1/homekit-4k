# HOMEKIT 4K — by Chrisalvir

![HOMEKIT 4K — by Chrisalvir](logo.png)

<!-- github-release-version:start -->
**Versión estable recomendada:** **v0.6.61** · [Último Release](../../releases/latest) · [Changelog](CHANGELOG.md)
<!-- github-release-version:end -->

**Versión beta para el piloto:** **v0.6.64-beta.3** · Camera.UI 2.5.1 y Node 26.13.1 LTS.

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


> v0.6.62 y v0.6.63 se retiraron de la recomendación estable tras reportes de fallos con Talk. Si necesitas audio bidireccional, usa v0.6.61.

## Actualización v0.6.62

Compila con TypeScript 7.0.2 mediante alias explícito y conserva la API oficial de compatibilidad v6 que necesita el overlay local de HAP. Actualiza SDK/CLI Camera.UI y Werift; sustituye ESLint/typescript-eslint por Oxlint 1.94.0 y conserva las reglas de lint activas. Aísla TypeScript 5 para el cargador de la CLI. La auditoría completa de dependencias pasa sin vulnerabilidades conocidas. Alinea Node con 26.13.1 LTS y conserva pnpm 11.28.12 tras comprobar la instalación congelada. El harness H.264 funciona con VideoToolbox o libx264. [Notas de versión](docs/RELEASE_NOTES_0.6.62.md).

**Compatibilidad de v0.6.63:** Camera.UI 2.3.0 o posterior con Node 24 LTS desde 24.22.2 o Node 26 LTS desde 26.13.1.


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

## TypeScript toolchain

Compilation and type checking use native TypeScript 7.0.2 (`typescript-7`).
The `typescript` name resolves to `@typescript/typescript6` 6.0.2 so ESLint and
the HAP overlay build retain the compiler API they require. Build/check scripts
invoke `node_modules/typescript-7/bin/tsc` explicitly. Camera.UI CLI's `ts-import`
keeps its own TypeScript 5.9.3 dependency through `.pnpmfile.cjs`.

## Requirements and installation

The package supports Camera.UI >=2.3.0 with Node.js ^24.22.2 or >=26.13.1 <27. Starting with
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
