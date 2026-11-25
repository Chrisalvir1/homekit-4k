# Actualización de dependencias y blindaje HKSV sobre v0.7.1 — HomeKit 4K

**Fecha:** 25 de noviembre de 2026  
**Base:** Tag `v0.7.1` (`19c6abf`)  
**Rama de trabajo:** `chore/deps-update-v071` → `main`  
**Estado:** Preparado para lanzamiento `v0.7.2` sobre `v0.7.1` (sin cambios de ramas beta `v0.6.64`).

---

## Resumen de cambios

Se aplicó el bloque de actualización segura manteniendo sin cambios `vendor/hap-nodejs/`, `werift` (`0.26.0`), `typescript` (`5.9.3`) y `pnpm` (`11.28.9`), y se implementó un blindaje completo para preservar identidades, `iid`s únicos y permanentes por cámara, estado `RecordingManagement` HKSV (H.264 y HEVC) sin borrar clips en iCloud, y negociación dinámica de resoluciones y framerates para cámaras HEVC (4K/2K/1080p) y H.264 (`15/20/25/30 fps`).

---

## Mejoras de blindaje HKSV, identidades, `iid`s y perfiles H.264 / HEVC

### 1. Bloqueo de cambio de controlador en cámaras emparejadas
- **Archivo:** `src/accessories/CameraAccessoryManager.ts` (`enable()`, `reconcileSourceMedia()`, `unlink()`)
- Si una cámara ya está emparejada en Apple Home (`hasPairedClients`), `enable()` **rechaza cambiar entre `CLASSIC_H264` (`CameraController`) y `HKSV3_LOCAL_HEVC` (`SecureVideoController`)** salvo desvinculación explícita (`unlink()`), evitando reemplazar la topología HAP y reiniciar el registro HKSV en iCloud.
- En reintentos automáticos (`retrying = true`), si la fuente (`sourceId`) y el modo (`videoMode`) ya coinciden con el accesorio activo, se evita desmontar y republicar innecesariamente la cámara.

### 2. Escalera dinámica HEVC (`HKSV3_LOCAL_HEVC`) sin límite fijo a 1080p
- **Archivos:** `src/accessories/HapCameraAccessory.ts` (`HEVC_LADDER`, `DYNAMIC_HOMEKIT_FPS`, `buildHevcRecordingResolutions`, `buildHevcStreamingResolutions`, `makeSecureVideoController`), `src/accessories/CameraAccessoryManager.ts`, `src/accessories/AccessoryConfigStore.ts`
- Se eliminó el límite fijo anterior de `[[1920, 1080, 30], [1280, 720, 30]]`.
- Ahora HEVC construye una escalera descendente a partir de la resolución nativa máxima de la cámara (**4K `3840×2160` → 2K `2560×1440` → `1920×1080` → `1280×720`**, sin hacer *upscaling* en cámaras 2K o 1080p) combinada con `DYNAMIC_HOMEKIT_FPS = [30, 25, 20, 15]` tanto en grabación HKSV (`buildHevcRecordingResolutions`) como en Live (`buildHevcStreamingResolutions`).
- Una vez emparejada la cámara, `config.recordingResolution` fija `[width, height, fps]` con el tope nativo medido para que `RecordingManagement.computeConfigurationHash()` en `ControllerStorage` permanezca constante ante fluctuaciones de RTSP o reinicios. Solo se limpia al ejecutar `unlink()`.

### 3. Soporte multi-FPS dinámico en H.264 (`CLASSIC_H264`)
- **Archivos:** `src/h264/H264CameraStreamDelegate.ts` (`options()`), `src/accessories/HapCameraAccessory.ts` (`buildH264RecordingResolutions`, `makeCameraController`), `src/accessories/CameraAccessoryManager.ts`, `src/accessories/AccessoryConfigStore.ts`
- En Live (`H264CameraStreamDelegate.options()`), manteniendo el plan de salida `1920×1080` (nativo si `<=1080p`, o reescalado a `1080p` si el sensor excede `1080p` vía `resolveH264VideoPlan`), la lista de negociación anuncia `[outputWidth, outputHeight]` dinámicamente en **`15, 20, 25 y 30 fps`**.
- En grabación HKSV (`buildH264RecordingResolutions`), `makeCameraController` publica los cuatro framerates `[30, 25, 20, 15]` para la resolución fija `[outputWidth, outputHeight]` guardada en `config.recordingResolution`, de modo que si el sondeo de la cámara varía entre `15`, `20`, `25` o `30 fps` tras un reinicio o reparación, el `configurationHash` de `ControllerStorage` **no cambia** y no descarta `selectedConfiguration`.
- El motor de grabación H.264 (`H264RecordingSession`) copia video en *passthrough* sin exigir un FPS rígido y usa el `resolution[2]` negociado.

### 4. Unicidad y permanencia de `iid` por cámara (`IdentifierCache` + `IdentityStore`)
- **Archivos evaluados y cubiertos por pruebas:** `src/identity/IdentityStore.ts`, `src/accessories/CameraAccessoryManager.ts`, `vendor/hap-nodejs-overlay/src/lib/Accessory.ts`
- Cada cámara conserva un `accessoryId` UUID único e independiente en `identity/identities.json`, una MAC HAP derivada únicamente de ese UUID y un `IdentifierCache.<MAC>.json` propio con `accessory.disableUnusedIDPurge?.()`.
- Ante reinicios, reparaciones de cámara o ausencia temporal de un servicio/sensor secundario (p. ej. sensor de movimiento que tarda en aparecer), todos los `iid`s originales, claves `signPk`/`pairedClients` (`AccessoryInfo`) y el estado `RecordingManagement` (`recordingActive` y `selectedConfiguration`) permanecen intactos. Los `iid`s solo cambian si se elimina la cámara y se vuelve a crear desde cero (nuevo `cameraId`) o tras `unlink()`.

### 5. Cobertura de pruebas añadida / ampliada
- `tests/hap-recording-identity-preservation.test.ts`: prueba con runtime real de HAP (`hap.Accessory`, `CameraController`, `SecureVideoController`, `IdentifierCache`, `AccessoryInfo`, `RecordingManagement`) que valida permanencia de `iid`s y estado HKSV ante reinicios H.264 (incluso con servicio opcional ausente temporalmente), reinicios HEVC 2K (`2560×1440`), unicidad al recrear cámara y bloqueo de `recordingResolution` / cambio de controlador en `CameraAccessoryManager`.
- `tests/h264-hap-negotiation.test.ts`: verifica presets `[1920, 1080]` en `15, 20, 25 y 30 fps` en Live H.264 y las escaleras `buildH264RecordingResolutions`, `buildHevcRecordingResolutions` (`4K → 2K → 1080p → 720p`) y `buildHevcStreamingResolutions` sin *upscaling*.
- `tests/accessories.test.ts`: valida que una cámara emparejada bloquea cambios `CLASSIC_H264 <-> HKSV3_LOCAL_HEVC` en `enable()` y mantiene su `recordingResolution` bloqueada ante variaciones de FPS.

---

## Reglas prácticas operativas para no perder clips en iCloud

1. Actualizar siempre encima del mismo plugin/instancia en Camera.UI sin borrar ni mover `storagePath` (`hap/` e `identity/`).
2. No eliminar la cámara de la app Casa ni pulsar «Restablecer vínculo y generar QR» salvo que se quiera reiniciar la cámara desde cero.
3. Si se repara una cámara física (IP, credenciales, RTSP), editarla en Camera.UI sin borrarla ni recrearla con otro `cameraId` ni alternar su modo de controlador (`H.264` vs `HEVC`) mientras esté emparejada.
4. Antes de cualquier mantenimiento o actualización en producción, respaldar las carpetas `hap/` e `identity/identities.json` con Camera.UI detenido.

---

## Actualización de dependencias

### Manifiesto (`package.json`)

| Grupo | Paquete | Antes (`v0.7.1`) | Ahora | Nota |
|---|---|---:|---:|---|
| `dependencies` | `@camera.ui/sdk` | `1.4.6` | **`1.4.12`** | Tipos y campos nuevos del SDK 2.5.x; mantiene `engines.camera.ui >= 2.3.0` |
| `dependencies` | `@msgpack/msgpack` | `3.1.2` | **`3.1.3`** | Parche interno en `encode`; el plugin solo usa `decode` en `src/vimtag/VimtagStorage.ts` |
| `dependencies` | `werift` | `0.26.0` | **`0.26.0`** | **Sin cambios** de forma intencional para proteger HKSV3 y Talk |
| `devDependencies` | `@camera.ui/cli` | `0.1.1` | **`0.1.11`** | Herramienta de empaquetado (`cui bundle`) |
| `devDependencies` | `@types/node` | `26.6.6` | **`26.6.10`** | Definiciones de tipos para Node |
| `devDependencies` | `eslint` | `10.14.0` | **`10.15.0`** | Linter del proyecto |
| `devDependencies` | `typescript-eslint` | `8.72.1` | **`8.74.0`** | Plugin ESLint para TypeScript |
| `devDependencies` | `typescript` | `5.9.3` | **`5.9.3`** | Conservado por compatibilidad con `scripts/build-vendored-hap.mjs`, `typescript-eslint` y `ts-import` |
| `packageManager` | `pnpm` | `11.28.9` | **`11.28.9`** | Conservado para mantener alineación con CI y `docs/DEPENDENCY_AUDIT_2026-11-05.md` |

### Otros archivos de empaquetado actualizados

- `pnpm-lock.yaml`: regenerado con `pnpm@11.28.9` tras las nuevas versiones.
- `pnpm-workspace.yaml`: añadido `@types/node@26.6.10` en `minimumReleaseAgeExclude` por la política de antigüedad mínima de `pnpm`.

### Paquetes que ya estaban en su última versión

- `@noble/ciphers` (`2.4.0`), `des.js` (`1.1.0`), `fflate` (`0.8.3`), `json5` (`2.2.3`), `mqtt` (`5.16.1`), `qrcode` (`1.5.4`), `@types/qrcode` (`1.5.6`).
- `@homebridge/hap-nodejs` vendorizado (`file:vendor/hap-nodejs`, `2.3.0-homekit4k.1` basado en upstream `2.3.0`, última versión vigente).

### Pendientes dejados fuera de esta fase

1. **`werift` (`0.26.0` → `0.28.0`):** pospuesto. Aunque la adaptación de API y opciones de compatibilidad (`certificateScope`, `transceiverPairing`, `keyFrameRequestRouting`, `bundleCandidates`, `mLineReuse`) es viable en código, los cambios internos de DTLS, ICE, validación de padding RTP y manejo de SSRCs no declarados en SDP en relés de Apple requieren pruebas físicas reales en Apple Home (live + Talk HKSV3) antes de promoverlo.
2. **`typescript` (`5.9.3` → `7.0.2`):** pospuesto. `typescript@7.0.2` retira `ts.transpileModule` de su entrada principal, lo que exige adaptar `scripts/build-vendored-hap.mjs` (o usar compilador dual v6/v7) y cambiar de linter (`typescript-eslint` exige `<6.1.0`).

---

## Validación realizada

Entorno local: **Node `v24.22.3`**, **`pnpm@11.28.9`**, binario FFmpeg incluido en Camera.UI (`/Applications/camera.ui.app/Contents/Resources/app/node_modules/node-av/binary/ffmpeg`, **FFmpeg `8.1-Jellyfin`** con `libfdk_aac`, `libopus`, `libx264`, `libx265` y VideoToolbox).

| Comprobación | Resultado | Detalle |
|---|---|---|
| `pnpm install --frozen-lockfile --offline` | **PASS** | 215 paquetes instalados limpios desde el store local |
| `pnpm peers check` | **PASS** | `No peer dependency issues found` |
| `pnpm audit --audit-level low` | **PASS** | `No known vulnerabilities found` |
| `pnpm check` (sin variables FFmpeg en `PATH`) | **PASS** | 334 pruebas: **325 aprobadas**, 0 fallidas, 9 omitidas por requerir `HK4K_FFMPEG` / `HOMEKIT4K_H264_FFMPEG` / `HK4K_RECORDING_FIXTURE` |
| Suite completa con FFmpeg de Camera.UI (`HK4K_FFMPEG`, `HOMEKIT4K_H264_FFMPEG`, fixture HEVC 2K temporal en `HK4K_RECORDING_FIXTURE`) | **PASS** | **342/342 pruebas aprobadas**, **0 fallidas**, **0 omitidas** (incluyendo las 9 antes omitidas: AAC-ELD `libfdk_aac`, normalización H.264 1080p y 7 códecs de audio, grabación/CMAF HEVC 2K con `AudioOnlyFmp4Session` y transcodificador Opus) |
| `HK4K_FFMPEG=... pnpm test:fixture-determinism` | **PASS** | `bitstreamDeterministic: true` para `h264-720p` (`h264_videotoolbox`) y `hevc-1080p` (`hevc_videotoolbox`) |
| `pnpm bundle:camera-ui` | **PASS** | Generado `bundle/` (`3.62 MB`) |
| `pnpm smoke:bundle` | **PASS** | `protocol 2 ; SDK injection fixture only, no real host/media. HAP: 2.3.0-homekit4k.1 NATIVE` |

---

## Auditoría de audio, Ring (Opus), passthrough y compatibilidad frente a `v0.7.1`

### 1. Audio en stream, grabación y talkback (sin cambios frente a `v0.7.1`)
- Ninguno de los archivos de audio, *transcoding* de micrófono/altavoz o captura RTSP fue modificado (`src/h264/AudioRuntime.ts`, `src/h264/LiveRtpSession.ts`, `src/h264/H264RecordingSession.ts`, `src/recording/AudioOnlyFmp4Session.ts`, `src/hksv3/LocalRtpDelegate.ts`, `src/hksv3/OpusRtpTranscoder.ts`, `src/audio/` permanecen idénticos a `v0.7.1`).
- **H.264:** Live negocia `OPUS` (`[8, 16, 24] kHz`) primero y `AAC-eld` (`24 kHz`) si `libfdk_aac` está verificado; grabación HKSV exige `AAC-LC` mono `48 kHz`; talkback mantiene rutas `libopus`/`libfdk_aac`/RTSP dedicado/Vimtag/Nooie/Ring.
- **HEVC (`HKSV3_LOCAL_HEVC`):** Live/WebRTC mantiene `OPUS` (`48 kHz`, `payloadType: 111`) y `AAC-eld` (`16/24 kHz`); grabación HDS mantiene `AAC-LC` mono `48 kHz` (`AudioOnlyFmp4Session`); talkback mantiene `secureBackchannel`, `vimtagTalkUrlProvider` y `ringSpeaker`.

### 2. Regla de Ring y Opus (intacta)
- En `H264CameraStreamDelegate.options()`, `OPUS` sigue siendo el primer códec de audio negociado, y `LiveRtpSession` solicita `audio: { codec: 'opus' }` al stream nativo de Camera.UI.
- En `CameraAccessoryManager.ts`, `RingMediaSpeaker` (`src/audio/RingMediaSpeaker.ts`) sigue activándose únicamente cuando `isRing && backchannel.supported && !backchannel.disabled && backchannel.codec?.toLowerCase() === 'opus'`, negociando exclusivamente el track `opus` a `48_000 Hz` y sin habilitar descubrimiento genérico de altavoz RTSP para Ring.
- En grabación HKSV de Ring, mantiene `[1920, 1080]` como perfil inicial (ahora con `15/20/25/30 fps` dinámicos) y normalización automática cuando Ring cambia de resolución en mitad de stream (p. ej. `640×360` en Cocina/Lavandería).

### 3. Matriz de Passthrough de video (`-c:v copy` vs transcodificación)

| Caso | Live | Grabación HKSV | Comportamiento verificado |
|---|---|---|---|
| **HEVC (`HKSV3_LOCAL_HEVC`)** (4K, 2K, 1080p) | **Passthrough puro** | **Passthrough puro** (`-c:v copy -tag:v hvc1`) | Sin recodificación de video; solo audio |
| **H.264 `<= 1920×1080`** (sin cambio midstream) | **Passthrough puro** (`-c:v copy`) | **Passthrough puro** (`-c:v copy`) | `resolveH264VideoPlan` devuelve `mode: 'passthrough'` |
| **H.264 `> 1920×1080`** (2K/4K en H.264) | Reescalado a `1080p` | Reescalado a `1080p` | `mode: 'transcode-1080p'` (`h264_videotoolbox` / `libx264`) |
| **Ring H.264** cuando la entrada difiere de `recordingResolution` | **Passthrough** (si `<=1080p`) | Normaliza a `1080p` | Activa `resolutionRecovery.normalize` en `H264RecordingSession` para proteger clips contra cambios midstream |

### 4. Nota de migración desde `v0.7.1` para cámaras ya emparejadas
- **Identidades, emparejamiento e historial en iCloud:** se conservan intactos (`AccessoryInfo`, claves de emparejamiento, `IdentifierCache` con `iid`s permanentes y `recordingActive`).
- **Primer arranque tras actualizar:** al ampliarse la lista de resoluciones/FPS anunciadas (`H.264` pasa de 1 tupla de FPS a 4 `[30, 25, 20, 15]` y `HEVC` pasa de `[1920×1080, 1280×720]` a la escalera nativa `4K→2K→1080p→720p`), `RecordingManagement` recalcula `configurationHash` **una sola vez** al actualizar para que Apple Home Hub renegocie el perfil ampliado sin desvincular ni cambiar `iid`s; en todos los reinicios y reparaciones posteriores queda bloqueado mediante `config.recordingResolution`.

---

## Borrador de Changelog para la siguiente versión

```markdown
## [0.7.2] — Continuidad HKSV, escalera HEVC 4K/2K y FPS dinámicos

> **IMPORTANTE — ARQUITECTURA DE PASSTHROUGH EN HOMEKIT 4K:**
> En **HomeKit 4K no existe transcodificación de video innecesaria: TODO trabaja en *passthrough* puro (`-c:v copy` / reenvío RTP directo)**, **EXCEPTO** cuando una cámara en **H.264** envía resolución **2K o 4K** (`> 1920×1080`), o cuando una cámara Ring cambia de tamaño a mitad de grabación.
>
> **¿Por qué?** Apple HomeKit **solo admite resoluciones 4K y 2K mediante el códec HEVC / H.265** en su controlador Secure Video (`HKSV3`). El controlador clásico **H.264** de HomeKit está limitado como máximo a **1080p (`1920×1080`)**. Por eso, si tu cámara entrega **2K o 4K en H.264**, **SE DEBE transcodificar a 1080p** (lo cual HomeKit 4K hace automáticamente con `h264_videotoolbox` / `libx264`), **o bien bajar la resolución del stream a 1080p directamente desde la app de la cámara** para conservar **100 % *passthrough*** sin carga de CPU/GPU ni latencia adicional.

- **Preservación de grabaciones e `iid`s permanentes**: bloquea cambios automáticos o manuales entre controlador H.264 y HEVC en cámaras ya emparejadas, evita desmontar cámaras en reintentos coincidentes y fija `recordingResolution` por cámara para proteger `RecordingManagement` y `IdentifierCache` ante reinicios o reparaciones.
- **Escalera HEVC / H.265 4K → 2K → 1080p → 720p sin tope fijo a 1080p**: `SecureVideoController` publica en streaming y grabación las resoluciones descendentes reales desde la resolución nativa de cada cámara (4K, 2K o 1080p) en *passthrough* puro, con soporte dinámico de 15, 20, 25 y 30 fps y sin *upscaling*.
- **H.264 multi-FPS dinámico (`15/20/25/30 fps`)**: conserva *passthrough* puro en `<= 1920×1080` (y transcodifica a `1080p` solo si la fuente H.264 supera `1080p`), anunciando dinámicamente 15, 20, 25 y 30 fps tanto en directo como en grabación HKSV sin alterar el hash de configuración cuando fluctúa el framerate RTSP.
- **Audio, Talkback, Ring (Opus) y Passthrough intactos**: conserva sin cambios el audio Opus/AAC-ELD en vivo, AAC-LC en grabación, la ruta Opus de altavoz/grabación Ring (con normalización solo cuando Ring cambia de resolución en grabación) y el *passthrough* `-c:v copy` en HEVC y H.264 `<=1080p`.
- **Actualización segura de dependencias**: actualiza `@camera.ui/sdk` (`1.4.12`), `@msgpack/msgpack` (`3.1.3`), `@camera.ui/cli` (`0.1.11`), `@types/node` (`26.6.10`), `eslint` (`10.15.0`) y `typescript-eslint` (`8.74.0`), manteniendo `werift` en `0.26.0`, `typescript` en `5.9.3` y `pnpm` en `11.28.9`.
```

