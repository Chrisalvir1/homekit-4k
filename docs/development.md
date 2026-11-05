# Desarrollo y dependencias

Dependencias directas de runtime:

| Dependencia | Versión | Motivo / licencia declarada |
|---|---|---|
| @camera.ui/sdk | 1.4.6 | Contrato oficial y BasePlugin / MIT |
| mqtt | 5.16.1 | Cliente MQTT saliente y discovery Home Assistant / MIT |
| qrcode | 1.5.4 | Render local de QR HomeKit / MIT |
| @homebridge/hap-nodejs | 2.3.0-homekit4k.1 | Base oficial HAP-NodeJS 2.3.0 + capa HomeKit 4K / Apache-2.0 |
| fflate | 0.8.3 | ZIP sin procesos externos / MIT |
| @noble/ciphers | 2.4.0 | HAP ChaCha20-Poly1305 portable / MIT |
| werift | 0.26.0 | WebRTC usado por las rutas seguras del plugin / MIT |

Herramientas directas: @camera.ui/cli 0.1.1 (bundle oficial), TypeScript 5.9.3,
@types/node 24.19.2, ESLint 10.14.0 y typescript-eslint 8.72.1. El gestor fijado
es pnpm 11.28.9. Versiones directas fijas, sin rangos. pnpm-lock.yaml conserva
resolución e integridad. Solo se autoriza el script de instalación de esbuild
requerido por el CLI.

Todas las dependencias directas elegidas son releases sin prerelease. El CLI
oficial arrastra ts-import 5.0.0-beta.1 transitivo: se documenta, no se sustituye
por una API propia ni se instala en producción en esta fase. node-av y demás
dependencias internas del host son responsabilidad de Camera.UI.

Se conserva TypeScript 5.9.3 por compatibilidad con SDK/CLI; no se migra a una
major nueva por ser reciente. ESLint usa una release mantenida en vez de la
9.39.2 de la referencia. No hay binarios audiovisuales ni dependencia arm64.

## Build

`pnpm build` genera metadatos desde package.json, BUILD_VERSION opcional,
GIT_COMMIT opcional/HEAD y RELEASE_CHANNEL opcional. Sin Git se registra null,
nunca un commit inventado. Por defecto buildVersion=packageVersion. Sin fecha de
build incrustada: mismo input produce el mismo dist. Los timestamps del ZIP del
CLI son otra capa; no se afirma identidad binaria de bundle.zip.

`pnpm typecheck` incluye src, tests, contract.ts y cameraui.config.ts. Los tests
se compilan a .test-dist y usan node:test; no requieren un framework o cámaras.
`pnpm test:coverage` usa cobertura V8. En un checkout limpio ejecutar build antes
de los tests para crear metadatos, o utilizar `pnpm check`.

`pnpm bundle:camera-ui` compila y usa `cui bundle` del CLI oficial. Verificar
`bundle/package.json` y los archivos contract.cjs/dist/index.js dentro de
bundle.zip mediante `pnpm smoke:bundle` (el CLI retira el staging). El SDK
externo es proporcionado por Camera.UI; el smoke inyecta el SDK instalado en un
directorio temporal y no simula que exista un host real.
Esto no sustituye una carga en una instalación real de Camera.UI.

El paquete público usa el scope `@chrisalvir1`, que coincide con la cuenta npm
del propietario. La versión publicada vigente del proyecto es 0.6.31. Esta
migración se valida manteniendo el plugin en 0.6.31; no se crea 0.6.32, tag,
release ni publicación npm hasta terminar la revisión.

El CLI requiere os/cpu explícitos. Desde 0.6.15 el paquete declara darwin,
win32 y linux en x64/arm64 para que npm no bloquee la instalación en los hosts
compatibles de Camera.UI. La ejecución real verificada sigue siendo darwin/arm64;
las otras combinaciones requieren pruebas en sus respectivos hosts. El logo
aprobado se incluye como `logo.png` en el paquete.

## Fase 3: motor nativo de video

La rama `phase/3-native-video-engine` sube la versión de desarrollo a 0.3.0.
La matriz de `tests/video-engine.test.ts` cubre H.264 720p/1080p/1440p y HEVC
1080p/1440p/2160p mediante SDP sintético. Se ejecutan parser, selector y policy;
no son archivos de video y no prueban paquetes comprimidos ni decodificación.
No se instaló una dependencia externa para generar fixtures. Camera.UI incluye
su propio FFmpeg (8.1-Jellyfin en la instalación auditada), que se selecciona
explícitamente mediante `HK4K_FFMPEG` para el harness de transcodificación.
Ese binario del host no forma parte de HomeKit 4K ni se copia al repositorio.
`pnpm test:media` genera H.264 1080p sintético, lo reencodifica a 720p, compara
hashes de paquetes y comprueba que el verificador devuelve `VIDEO_TRANSCODING`;
es una prueba de harness y no instrumenta sesiones Camera.UI. Los archivos
temporales viven bajo `.lab-artifacts/` y se eliminan al concluir.

El SDK público entrega `probeStream(config, refresh)`, pero el proxy del host
Camera.UI 2.3.0 no recibe el argumento `probeConfig` en su implementación
`CameraController.probeStream`; usa `PRELOAD_KINDS` para la prueba fría. El
adaptador solicita video y desactiva audio/micrófono según el contrato SDK, pero
no puede hacer cumplir esa selección dentro del servidor actual. Nunca se invocó
en el host real porque no hay cámaras asignadas. El wrapper puede cancelar la
espera local; el SDK no acepta AbortSignal y el RPC permanece contando contra el
límite local hasta resolverse.

No se expone metadata pasiva de dimensiones, fps, bitrate o perfil en
`CameraDeviceSource`. `probeStream` puede aportar códec/perfil/nivel y SDP; el
parser limita el tamaño, inspecciona solo la primera sección de video y descarta
el SDP completo. El SDK no expone SPS/PPS/VPS crudos, pixel format ni GOP como
metadata de `probeStream`, así que esas propiedades no se simulan.

## Pendientes posteriores

Validación posterior controlada: eventos, capacidades y cambios dinámicos
producidos por cámaras/sensores reales; el laboratorio de Fase 2 tenía cero
cámaras. Fases 3–5: procesamiento audiovisual y pruebas reales por ruta.
Fase 6: HAP/pairing real y QR vinculado al accesorio publicado.
Antes de distribución: decidir licencia del código nuevo y auditar dependencias,
binarios y licencias finales del backend elegido. Sin publicación automática.

## Fase 2: laboratorio Camera.UI

El `package.json` declara Node `^22.18.0 || ^24 || ^26`, evitando líneas impares/no soportadas. La matriz automatizada
cubre Node 22, 24 y 26; la migración de HAP-NodeJS 2.3.0 se construyó y
validó específicamente con Node 26.13.0 LTS. Camera.UI 2.3.0 puede ejecutar el
plugin con el Node incluido por su Electron; la validación automatizada no
sustituye la prueba física dentro del host real.

Se empaqueta un runtime local `@homebridge/hap-nodejs@2.3.0-homekit4k.1`
(Apache-2.0), construido a partir del paquete oficial HAP-NodeJS 2.3.0 ESM y una
capa de compatibilidad HomeKit 4K. Esa capa conserva SecureVideoController,
WebRTC/Multi-Tier RTP, la ruta RTP clásica usada por v0.6.31, CMAF/HDS y los
parches de persistencia/crypto que siguen siendo necesarios. No se reemplaza
2.3.0 por el fork antiguo: las extensiones se recompilan encima de 2.3.0.

Se conserva versionada la distribución runtime `vendor/hap-nodejs/dist/`
(necesaria para el paquete local y el bundle). `pnpm build` prepara de forma
reproducible el runtime y el staging limpio del bundle. `@noble/ciphers`
suministra ChaCha20-Poly1305 IETF cuando el entorno no lo ofrece mediante
`node:crypto`. `pnpm bundle:camera-ui` empaqueta HAP con su licencia; fflate
va integrado y el SDK sigue proporcionado por el host. No se duplica node-av,
go2rtc, FFmpeg ni pipelines de detección.

`HOMEKIT4K_HAP_CRYPTO_PROVIDER` acepta `auto` (por defecto), `native`,
`portable` y `off`, principalmente para diagnóstico. `off` falla cerrado y
deja HAP unavailable. No se reemplaza globalmente `node:crypto`. Antes de actualizar el runtime/proveedor, ejecutar `pnpm check`,
`pnpm test:coverage`, `pnpm bundle:camera-ui`, `pnpm smoke:bundle` y repetir
el smoke en Camera.UI real. Para la migración 2.3.0, el workflow específico
completó 286 pruebas con 278 PASS, 0 FAIL y 8 SKIP dependientes de host/media;
también pasó el bundle smoke y los invariantes del runtime en Node 26.13.0 LTS.

Comprobar el bundle con el SDK instalado auditado:

```sh
pnpm bundle:camera-ui
CAMERA_UI_SDK_ROOT="<raíz SDK verificada del host>" pnpm smoke:bundle
```

Ese comando prueba el paquete real con SDK real en un harness, no el servidor.
El helper local se ejecuta con el Node/Electron verificado del host:

```sh
node scripts/install-local-bundle.mjs "<raíz @camera.ui/server verificada>" "<directorio de plugins verificado>" --development-only
```

Para Electron usar ELECTRON_RUN_AS_NODE=1 y su ejecutable en lugar de node.
No hay rutas personales incrustadas. El helper rechaza destinos existentes;
extrae mediante plugins/bundle.js e instala dependencias mediante utils/npm con
scripts OFF. Camera.UI descubre el paquete en su arranque normal. Esto se utiliza
porque la API installPluginSchema 2.3.0 solo acepta nombre y versión de registro;
no se encontró upload de bundles locales. No se publica npm para sortearlo.

El historial de esta sección describe el trabajo de Fase 2. La rama activa del
proyecto evolucionó a `phase/4-audio-engine`; `main` y `v0.1.0` pertenecen al
respaldo de Fase 1.

## MQTT y PTZ

Las pruebas `tests/mqtt-ptz.test.ts` usan un broker simulado para verificar
discovery, comandos de luz/sirena, entidades escalares y un único switch PTZ
por cámara. `tests/accessories.test.ts` verifica el recorrido de posiciones
HomeKit 4K guardadas, el STOP y el regreso al default. Son pruebas del plugin,
no una integración probada con Home Assistant o hardware PTZ. Consulta
[la guía y sus límites](home-assistant-mqtt.md) antes de considerar la función
lista para uso real.

## Audio sintético — Fase 4

pnpm test:audio compila el harness histórico PCMA/PCMU→Opus,
PCMA/PCMU→AAC-FMP4, Opus copiado por RTP y el control de reloj erróneo. Ese
caso AAC-FMP4 no es la salida de HomeKit 4K: la salida objetivo para audio
HKSV3 live local usa un pipeline del runtime: el SDK entrega PCMA a 8 kHz,
HomeKit 4K lo decodifica y usa el FFmpeg incluido en Camera.UI para producir
RTP/Opus mono a 48 kHz, 20 ms y 24 kbit/s. Live H.264 ofrece Opus y AAC-ELD
mono/24 kHz. `AacEldRtpTranscoder` usa `libfdk_aac`, `frame_length=480`,
`+global_header` y `max_delay=0` para producir una unidad AAC-ELD por paquete RTP
de 20 ms. Las pruebas de integración sintéticas verifican AAC-ELD objeto 39 en
FMP4, AudioSpecificConfig, muestras y duración; además verifican RTP, PT/SSRC,
continuidad de secuencia y 480 ticks por unidad. No validan SRTP en un receptor
Apple ni audio de micrófono real. El path del FFmpeg se resuelve desde
`process.resourcesPath` o la ubicación del ejecutable del host; no se codifica
una ruta de usuario ni se lanza un RTSP con credenciales en argv. El harness
mantiene `HK4K_FFMPEG` para seleccionar un binario verificado en pruebas.
La grabación HKSV H.264 y HKSV3 sigue pendiente de implementación y validación real.
Los fixtures combinan tonos, sweep y marcadores; docs/audio-fixtures-manifest.json
vincula los bytes exactos al digest PCM decodificado y versión del generador.
Si ya existe el manifiesto, el script verifica y reutiliza esos mismos archivos;
no regenera silenciosamente. El historial de harness se agrega por runId, no
se sustituye por el último resultado positivo. No se versionan audios/videos.
La integración real solicita PCMA al SDK para transcodificar el audio en el
plugin, y mantiene el video codec compatible sin parámetros de escalado ni
reencode. La ruta live local aún requiere verificación dentro de Camera.UI y en
Apple Home. La matriz de audio no repite toda la Fase 3: añade comparación de
regresión en las capturas combinadas.
