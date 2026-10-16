# HOMEKIT 4K — by Chrisalvir

Plugin independiente previsto: `@chrisalvir/camera-ui-homekit-4k`.
Repositorio previsto: `homekit-4k`.

**En desarrollo: Fase 2, integración Camera.UI — versión 0.2.0.** No publica accesorios, no reproduce video
en Apple Home y no inicia streams. No se afirma 4K HKSV, passthrough verificado,
audio corregido ni compatibilidad universal. No instalar en producción todavía.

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

Camera.UI sigue siendo la fuente de verdad. Solo se retienen referencias
efímeras a cámaras/sensores asignados; no se guarda otro catálogo.

## Documentación

- [Arquitectura](docs/architecture.md)
- [Seguridad y persistencia](docs/security.md)
- [Diagnósticos](docs/diagnostics.md)
- [Desarrollo y dependencias](docs/development.md)
- [Aceptación de Fase 1](docs/phase-1-validation.md)

La licencia del código nuevo queda `UNLICENSED` hasta una decisión expresa de su
autor. Los paquetes de terceros conservan sus propias licencias. Publicación
bloqueada en esta fase (`private: true`, guard de `prepublishOnly`).

## Validación de Fase 2

[Informe de evidencia y pendientes](docs/phase-2-validation.md). La aceptación de
Fase 2 requiere el host real y su Admin autenticado; un harness no la sustituye.

El adaptador consume observables del SDK, mantiene roles DEFAULT/HIGH/MEDIUM/LOW
según las selecciones del host y genera un modelo neutral de capacidades. La
inspección de HAP solo importa símbolos: no instancia accesorios ni servidores.
TRACE conserva su fecha de expiración al recargar. Los experimentales permanecen
OFF en el laboratorio.

La API de instalación del host 2.3.0 admite paquetes del registro, no ZIP local.
El procedimiento local usa el bundle oficial, el extractor y el instalador de
Camera.UI, en su directorio de plugins verificado. Ver docs/development.md.
