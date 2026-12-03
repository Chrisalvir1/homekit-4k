# HOMEKIT 4K v0.8.1

## Resumen

Lanzamiento estable (`latest`) centrado exclusivamente en la actualización de dependencias y toolchain sobre `v0.8.0`, sin cambios funcionales ni regresiones en passthrough H.264/HEVC, grabación HKSV/HKSV3, Talkback HEVC (Wi-Fi y datos móviles) ni puentes MQTT.

## Actualización explícita de dependencias

| Paquete | Versión anterior (`0.8.0`) | Versión en `0.8.1` |
|---|---|---|
| `werift` | `0.29.2` | **`0.29.3`** |
| `@camera.ui/sdk` | `1.4.12` | **`1.5.2`** |
| `@camera.ui/cli` | `0.1.11` | **`0.2.3`** |
| `mqtt` | `5.16.1` | **`5.17.0`** |
| `@types/node` | `26.6.10` | **`26.6.11`** |
| `eslint` | `10.15.0` | **`10.16.0`** |
| `typescript` | `5.9.3` | **`6.0.3`** |
| `typescript-eslint` | `8.74.0` | `8.74.0` |
| `@noble/ciphers` | `2.4.0` | `2.4.0` |
| `@msgpack/msgpack` | `3.1.3` | `3.1.3` |
| `des.js` | `1.1.0` | `1.1.0` |
| `fflate` | `0.8.3` | `0.8.3` |
| `json5` | `2.2.3` | `2.2.3` |
| `qrcode` | `1.5.4` | `1.5.4` |
| `@homebridge/hap-nodejs` (vendorizado) | `2.3.0-homekit4k.1` | `2.3.0-homekit4k.1` |
| `pnpm` | `11.28.9` | `11.28.9` |

## Verificación

- `pnpm install --frozen-lockfile`
- `pnpm check` (`build`, `typecheck`, `lint`, `test`: 336 pruebas aprobadas, 0 fallos)
- `pnpm bundle:camera-ui` y `pnpm smoke:bundle`
- Validación previa en el canal `beta` (`v0.8.1-beta.1`) sin errores reportados.
