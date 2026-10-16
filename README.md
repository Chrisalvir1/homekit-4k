# HOMEKIT 4K — by Chrisalvir

Plugin independiente previsto: `@chrisalvir/camera-ui-homekit-4k`.
Repositorio previsto: `homekit-4k`.

**Fase 3 reabierta por auditoría de trazabilidad — versión 0.3.0.** Las 30
capturas anteriores se conservan como evidencia histórica, pero no cierran la
fase porque los fixtures exactos no pueden vincularse a cada sesión. El informe
actualizado y el inventario histórico están en
[`docs/phase-3-validation.md`](docs/phase-3-validation.md) y
[`docs/phase-3-evidence-history.json`](docs/phase-3-evidence-history.json).
La matriz nueva requiere hash de MP4, manifiesto canónico, digest de origen,
commit, `runId`, `attemptId` y `sessionId` por captura. No publica accesorios,
no afirma passthrough y no inicia Fase 4.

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

**Fase 3 está reabierta por auditoría de trazabilidad.** La matriz capturada en
Camera.UI 2.3.0 es histórica: los digests de origen de las 12 capturas finales
no coinciden con el manifiesto versionado y los MP4 temporales ya no están
disponibles para reconstruir su procedencia. Esos resultados no cuentan para el
cierre. Se están endureciendo los ensambladores RTP y la captura, y la nueva
matriz requerirá procedencia verificable por sesión. No se infiere compatibilidad
HomeKit. Método y estado: `docs/phase-3-validation.md`.

Los requisitos del usuario para una fase futura de pairing quedan registrados
como pendientes; en esta fase no hay accesorios, QR, códigos de instalación ni
enlaces Apple Home.
