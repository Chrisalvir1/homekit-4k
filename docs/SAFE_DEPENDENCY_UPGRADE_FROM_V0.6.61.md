# Actualización gradual y no destructiva desde HOMEKIT 4K v0.6.61

## Estado

**Rama de validación; no es una release ni se debe instalar en producción sin pruebas físicas.** El tag v0.6.61 y el npm latest vigente no se alteran.

El objetivo es conservar los mismos archivos de configuración, HAP vendorizado, identidades, emparejamientos y rutas de medios que v0.6.61, mientras se adoptan las actualizaciones de dependencias de forma incremental.

## Etapa 1: dependencias nuevas sin cambiar el motor WebRTC

| Dependencia | v0.6.61 | Candidata |
|---|---|---|
| @camera.ui/sdk | 1.4.6 | 1.4.11 |
| @msgpack/msgpack | 3.1.2 | 3.1.3 |
| @camera.ui/cli | 0.1.1 | 0.1.9 |
| TypeScript de aplicación | 5.9.3 | 7.0.2 |
| TypeScript compatible con overlay HAP | 5.9.3 | 6.0.2 |
| pnpm | 11.28.9 | 11.28.12 |
| werift | **0.26.0** | **0.26.0 (sin actualizar por seguridad)** |
| @homebridge/hap-nodejs vendorizado | parche de v0.6.61 | **sin cambios** |

Cambios de lint/toolchain se mantienen como están en la rama principal; no modifican el sistema de cámaras.

Los archivos `src/**`, `vendor/hap-nodejs/**`, `contract.ts` y `cameraui.config.ts` deben ser byte por byte iguales al tag v0.6.61. El workflow `check-061-preservation.yml` bloquea cualquier diferencia.

Se añadió `tests/upgrade-v061-config-preservation.test.ts` para comprobar que los archivos de identidades, cámaras H.264/HEVC, ajustes de audio, PTZ, MQTT y feature flags siguen byte por byte iguales después de leerlos, reutilizarlos y reabrirlos.

## Etapa 2: Werift 0.27 (NO habilitada para producción)

Werift 0.27 cambia la negociación ICE, DTLS, SRTP y validación de candidatos, y tiene breaking changes documentados. No basta con que el proyecto compile; la matriz aislada existente pasó en CI pero no reproduce el fallo reportado en Apple Home real.

**No promover Werift 0.27** hasta probarlo por separado y sin regresiones físicas. Mantener 0.26 como alternativa válida si 0.27 no ofrece una mejora imprescindible.

## Criterios de publicación

1. Todas las pruebas Node/TS/lint pasan y el lockfile exacto se instala con `--frozen-lockfile`.
2. El bundle Camera.UI es instalable y supera el smoke test.
3. Audio, vídeo H.264, vídeo HEVC, HKSV, HKSV3 y fixtures reproducibles pasan en CI.
4. El almacenamiento persistente y los IDs de cámaras no se reescriben al reabrirse.
5. No hay modificación de las rutas de HAP, serial, identidad, QR, emparejamiento, fuente ni MQTT.
6. Una prueba física con Camera.UI y Apple Home comprueba repetidas aperturas/cierres de vídeo, audio, Talk, snapshots, grabación HKSV/HKSV3, recuperación de conexión, sensores y memoria/sockets.
7. Se verifica un rollback a v0.6.61 con copia de seguridad previa **sin restablecer HomeKit ni borrar el directorio de datos**.

**Limitación:** el CI no garantiza equivalencia con Apple Home/iCloud ni todas las cámaras físicas. Tampoco puede asegurar ausencia de problemas futuros; antes de cambiar el canal estable es obligatoria la prueba real indicada.
