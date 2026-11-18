# HOMEKIT 4K v0.6.62

- Compila con TypeScript 7.0.2 mediante alias explícito y conserva la API oficial de compatibilidad v6 que necesita el overlay local de HAP.
- Actualiza SDK/CLI Camera.UI, Werift y dependencias estables. Sustituye ESLint/typescript-eslint por Oxlint 1.94.0, conservando las reglas de lint activas y quitando la ruta de desarrollo vulnerable de picomatch.
- Aísla TypeScript 5 para el cargador de la CLI.
- Alinea Node con 26.13.1 LTS. Conserva pnpm 11.28.12 tras comprobar la instalación congelada. El harness H.264 elige VideoToolbox o libx264 según el FFmpeg disponible.

## Verificación

315 pruebas correctas y 8 omitidas; build, typecheck, lint, cobertura, bundle/smoke, peers, auditoría completa, transcodificación controlada y fixtures H.264/HEVC deterministas correctos. Además, 12 pruebas H.264 y 4 HEVC con FFmpeg real correctas.

Esta actualización requiere Node >=26.13.1 y <27 en el host Camera.UI. Actualizar el plugin no cambia la versión de Node del host.

La auditoría completa no reporta vulnerabilidades conocidas. No se deshabilitó ni filtró el control de auditoría; se eliminó la dependencia de desarrollo que introducía picomatch.

Las pruebas locales no sustituyen la validación de dispositivos físicos, audio/iCloud ni una instalación de producción. Ocho casos de integración real quedaron omitidos porque requieren el FFmpeg de Camera.UI o fixtures de vídeo retenidos. El harness de audio completo requiere además sus fixtures retenidos en `.lab-artifacts/audio/`; no se regeneraron ni se modificó su manifiesto.
