# HOMEKIT 4K — by Chrisalvir

Plugin independiente previsto: `@chrisalvir/camera-ui-homekit-4k`.
Repositorio previsto: `homekit-4k`.

**En desarrollo: Fase 1, fundación.** No publica accesorios, no reproduce video
en Apple Home y no inicia streams. No se afirma 4K HKSV, passthrough verificado,
audio corregido ni compatibilidad universal. No instalar en producción todavía.

## Desarrollo

Node >=22.18.0 (preferido Node 24 LTS) y pnpm 11.25.0:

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
OVERVIEW, CAMERAS, SESSIONS, DIAGNOSTICS, VERSIONS y FEATURE FLAGS. Son campos
de solo lectura y acciones soportadas por el SDK, no una página web arbitraria.
Refrescar el formulario actualiza los datos. TRACE requiere expiración y puede
limitarse por cámara. La exportación genera un ZIP redactado y una URL temporal
del servicio de descargas del host. No hay servidor propio, contraseña maestra,
túnel, soporte remoto ni autoactualizaciones.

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
