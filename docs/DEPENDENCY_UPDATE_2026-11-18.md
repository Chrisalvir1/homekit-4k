# Actualización de dependencias — homekit-4 k

Estado: cambios locales en chore/stable-dependencies-2026-11-18, preparados para revisión. No se crearon versiones nuevas ni se publicaron. Base: ba26444207bf5c73854e31d236186b6096b4b62f

## Cambios

SDK Camera.UI1.4.11, CLI0.1.9, msgpack3.1.3, werift0.27.0 y Oxlint1.94.0. Se retiraron ESLint10.15.0 y typescript-eslint8.73.0 porque su ruta transitiva introducía picomatch4.0.7 con GHSA-fc5q-39xc-vjpf. Oxlint conserva las reglas de lint activas del proyecto y `pnpm audit` completo ya no encuentra vulnerabilidades. Node 26.13.1, npm12.2.3. TypeScript 7.0.2 compila mediante typescript-7; el alias `typescript` apunta al paquete oficial @typescript/typescript6@6.0.2 que usa `transpileModule` para el overlay de HAP. `.pnpmfile.cjs` convierte el peer TS5 de ts-import en dependencia privada5.9.3, sin relajar el rango de compatibilidad. HAP local y overlay conservados.

## Validación

Build, typecheck, lint, cobertura:correctos;323 pruebas,315 pass8 omitidas0 fallos;12 pruebas H264 y4 HEVC con FFmpeg real;transcodificación controlada, bundle/smoke y fixtures H264/HEVC deterministas correctos. `pnpm audit` completo sin vulnerabilidades; sin conflictos peer. Instalación congelada correcta con pnpm 11.28.12.

## Manifiestos modificados

| Archivo | Grupo | Dependencia | Antes | Ahora |
|---|---|---|---|---|
| `package.json` | dependencies | @camera.ui/sdk | `1.4.6` | `1.4.11` |
| `package.json` | dependencies | @msgpack/msgpack | `3.1.2` | `3.1.3` |
| `package.json` | dependencies | werift | `0.26.0` | `0.27.0` |
| `package.json` | devDependencies | @camera.ui/cli | `0.1.1` | `0.1.9` |
| `package.json` | devDependencies | eslint | `10.14.0` | retirado; linter sustituido por Oxlint |
| `package.json` | devDependencies | typescript | `5.9.3` | `npm:@typescript/typescript6@6.0.2` |
| `package.json` | devDependencies | typescript-eslint | `8.72.1` | retirado; linter sustituido por Oxlint |
| `package.json` | devDependencies | typescript-7 | `—` | `npm:typescript@7.0.2` |
| `package.json` | devDependencies | oxlint | `—` | `1.94.0` |
| `package.json` | engines | node | `^22.18.0 || ^24 || ^26` | `>=26.13.1 <27` |
| `package.json` | toolchain | packageManager | `pnpm@11.28.9` | `pnpm@11.28.12` |

## Compatibilidad de herramientas

pnpm 12.21.0 se probó, pero en este proyecto su gestión automática del gestor reescribía el lockfile de aplicación con entradas del propio gestor. Se conservó la última estable de la rama11,11.28.12, cuya instalación congelada y peers pasan. No se dejó un lockfile que la CI no pudiera reproducir.

El advisory upstream de picomatch no tiene versión corregida publicada. Se quitó la cadena afectada al retirar typescript-eslint y se migró su conjunto de reglas activo a Oxlint. La auditoría completa (`pnpm audit`) pasó sin hallazgos; no se usó override, filtro ni excepción.

Las8 pruebas omitidas requieren el binario FFmpeg de Camera.UI o fixtures de vídeo retenidos. El harness `test:media` ya elige VideoToolbox o libx264 y pasó en Linux con libx264. `test:audio` requiere fixtures retenidos ausentes de `.lab-artifacts/audio/`, por lo que no se alteró ni regeneró el manifiesto canónico. Los16 casos de FFmpeg real H264/HEVC pasaron aparte. Sin validación física de iCloud/HomeKit.

## Alcance

No se modificaron Chrisalvir Pro, Omni Broadlink, Fan BLE Home ni brands. No se actualizó el Node del host Camera.UI ni se modificaron instalaciones de producción. Los plugins requieren que su host cumpla Node>=26.13.1<27 antes de instalar esta actualización.
