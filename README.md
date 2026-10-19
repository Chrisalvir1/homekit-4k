# HOMEKIT 4K — by Chrisalvir

![HOMEKIT 4K — by Chrisalvir](logo.png)

Plugin independiente previsto: `@chrisalvir/camera-ui-homekit-4k`.
Repositorio previsto: `homekit-4k`.

**Fase 4 en desarrollo — versión 0.4.0.** Esta rama publica una cámara
seleccionada de Camera.UI como accesorio HomeKit independiente con video H.264.
Para Live anuncia Opus mono (16/24 kHz negociados) y AAC-ELD mono a 24 kHz;
transcodifica solo el audio desde la entrada PCMA mono/8 kHz y protege la salida
con SRTP. Las rutas sintéticas locales de ambos codecs pasan verificación de
perfil, RTP y duración; falta probar qué selecciona y reproduce Apple Home tras
SRTP, y si la señal de audio de la fuente real es inteligible. La grabación H.264
HKSV con audio no está implementada. El HAP incluido solo soporta H.264 en su
controlador RTP, así que HEVC 4K aún no está disponible para Apple Home. El plugin
no se considera listo para otros usuarios ni para distribución. Estado y evidencia:
[docs/phase-4-validation.md](docs/phase-4-validation.md).

Fase 3 quedó cerrada mediante PR #2 y tag `v0.3.0`, con 12/12 rutas de video
como `REMUX_REPACKETIZATION`; passthrough interno sigue sin verificarse. Se
conservan [los 14 intentos nuevos](docs/phase-3-evidence.json) y el inventario
histórico por separado.

## Home Assistant y PTZ

La rama incluye una integración MQTT en desarrollo para descubrir en Home
Assistant las entidades de sensores que Camera.UI declara y un único switch
PTZ por cámara. Ese switch controla `patrolEnabled` y recorre solo posiciones
guardadas por HomeKit 4K y habilitadas para patrulla; al apagarlo manda STOP y
regresa a la posición predeterminada guardada. Los presets nativos de
Camera.UI no se usan para patrullar. El broker MQTT/Home Assistant real y una
cámara PTZ física todavía no se han validado; consulta
[la nota de integración](docs/home-assistant-mqtt.md). La vista en vivo junto
al joystick está bloqueada como `BLOCKED_BY_CAMERA_UI_ADMIN_SDK`; PTZ no está
completo para operar hasta resolverlo.

## Desarrollo

Node >=22.18.0 (mínimo del paquete), pnpm 11.25.0. En esta validación se
usó Node 24.19.0 para desarrollo; el proceso real de Camera.UI ejecuta plugins
con Electron Node 24.21.0:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm check
pnpm test:coverage
pnpm bundle:camera-ui
```

El último comando solo crea un bundle local mediante el CLI oficial; no instala
ni publica. Los tests utilizan directorios temporales, fixtures y el SDK real,
sin cámaras. El bundle se valida además con `pnpm smoke:bundle`.

## Admin

`HOMEKIT 4K ADMIN` se representa en el formulario de configuración de Camera.UI:
OVERVIEW, CAMERAS, SESSIONS, DIAGNOSTICS, VERSIONS y FEATURE FLAGS. Las acciones
de diagnóstico usan el submit asíncrono del SDK para esperar la persistencia;
TRACE tiene expiración y puede limitarse por cámara. La exportación genera un
ZIP redactado y una URL temporal del servicio de descargas del host. No hay
servidor propio, contraseña maestra, túnel, soporte remoto ni autoactualizaciones.
El Admin ofrece una acción para persistir todos los flags experimentales en OFF
en el alcance seleccionado.

Camera.UI sigue siendo la fuente de verdad. Solo se retienen referencias
efímeras a cámaras/sensores asignados; no se guarda otro catálogo.

## Documentación

- [Arquitectura](#arquitectura)
- [Seguridad y persistencia](#seguridad-y-persistencia)
- [Diagnósticos](#diagnosticos)
- [Desarrollo y dependencias](#desarrollo-y-dependencias)
- [Aceptación de Fase 1](#fase-1)
- [Validación de Fase 3](#fase-3)

La licencia del código nuevo queda `UNLICENSED` hasta una decisión expresa de su
autor. Los paquetes de terceros conservan sus propias licencias. Publicación
bloqueada en esta fase (`private: true`, guard de `prepublishOnly`).

## Validación de Fase 2

[Informe completo de evidencia y pendientes](#fase-2). El host real y su Admin
autenticado son evidencia aparte del harness.

El adaptador consume observables del SDK, mantiene roles DEFAULT/HIGH/MEDIUM/LOW
según las selecciones del host y genera un modelo neutral de capacidades. HAP se
importa e inicializa con ChaCha20-Poly1305 nativo o portable; esto no instancia
accesorios ni servidores. TRACE conserva su fecha de expiración al recargar. Los
experimentales permanecen OFF en el laboratorio.

La API de instalación del host 2.3.0 admite paquetes del registro, no ZIP local.
El procedimiento local usa el bundle oficial, el extractor y el instalador de
Camera.UI, en su directorio de plugins verificado. No se asume una ruta fija.

### Arquitectura

`src/index.ts` compone CameraUiAdapter, stores, diagnósticos, sesiones y HAP.
Camera.UI sigue siendo la fuente de verdad; capacidades desconocidas se quedan
UNKNOWN. En Fase 2 HAP puede inicializarse, pero no se construyen ni publican
accesorios, servicios, servidores o anuncios de red.

### Seguridad y persistencia

Los datos persistentes se guardan bajo el storagePath privado del plugin,
mediante escritura atómica y permisos restrictivos. Los logs y ZIPs pasan por
SecretRedactor; las URL de stream y las credenciales no se exportan. HAP usa
ChaCha20-Poly1305 nativo cuando está disponible y `@noble/ciphers` portable en
el runtime Electron probado. No hay parche global de `node:crypto`.

### Diagnósticos

El Admin conserva errores con su causa, limita grupos repetidos y exporta un ZIP
con entorno, cámaras, sesiones, errores, log y resumen. TRACE expira tras 15, 30
o 60 minutos. El detalle de esquemas y las restricciones de exportación están
en `docs/diagnostics.md` del repositorio.

### Desarrollo y dependencias

Requisitos y bundle reproducible están en `docs/development.md` del repositorio.
Los comandos principales son `pnpm check`, `pnpm test:coverage`,
`pnpm bundle:camera-ui` y `pnpm smoke:bundle`. El smoke de bundle no reemplaza
la validación en Camera.UI real.

### Fase 1

La aceptación histórica de la fundación 0.1.0 está en
`docs/phase-1-validation.md` del repositorio. `main` y `v0.1.0` se conservan.

### Fase 2

Fase 2A resolvió el bloqueo de import HAP en Camera.UI 2.3.0: Electron 44.4.5 /
Node 24.21.0 no ofrece ChaCha20-Poly1305 nativo, y el Admin reporta HAP
`available=true`, `cryptoProvider=PORTABLE`. El ZIP de diagnóstico real se
validó en el MacBook con Camera.UI 2.3.0, SDK 1.4.0 y cero cámaras/sesiones.
Los eventos y capacidades que requieren cámaras/sensores quedan bloqueados por
el laboratorio vacío. Evidencia, riesgos y límites: `docs/phase-2-validation.md`
en el repositorio.

### Fase 3

`NativeVideoEngine` inspecciona fuentes Camera.UI sin retener URLs ni SDP,
selecciona el rol solicitado y registra alternativas. `probeStream` se invoca
solo por acción explícita y la espera local tiene timeout/cancelación; el SDK
no permite cancelar el RPC remoto. El motor crea planes video-only, pero no abre
sesiones de medios ni construye servicios HAP. `VERIFIED_PASSTHROUGH` exige una
traza de host correlacionada con la sesión y comparación de unidades comprimidas
normalizadas; compatibilidad de códec sola sigue `UNKNOWN_NOT_VERIFIED`.

**Fase 3 se completó en el laboratorio local** con una matriz nueva de 12/12
rutas verificadas por procedencia. Los 30 intentos históricos siguen separados
de esta matriz. El inventario completo de intentos y sus límites están en
`docs/phase-3-evidence.json` y `docs/phase-3-validation.md`.

Los requisitos del usuario para una fase futura de pairing quedan registrados
como pendientes; en esta fase no hay accesorios, QR, códigos de instalación ni
enlaces Apple Home.
