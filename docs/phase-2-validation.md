# Fase 2 — integración nativa con Camera.UI

**Estado: COMPLETADA y fusionada a `main` en el cierre autorizado.** Este informe conserva la evidencia de Fase 2; Fase 3 continúa en una rama independiente. Revisión original: 15 de octubre de 2026, Costa Rica.
Versión 0.2.0, rama `phase/2-camera-ui-integration`. El estado aprobado de
`main` y `v0.1.0` sigue en `5216d04239b7e41557b51cd897ae229005842d39`.
Commit de referencia previo a Fase 2A: `db5cf6f6307b045e10fdab19d2a1e9dd681ae366`.

## Límites y preparación

Todo el trabajo de host descrito aquí fue en el MacBook de desarrollo, con una
instalación vacía. No se conectó ni modificó la Mac mini M4 de producción. No
se añadieron cámaras, no se iniciaron sesiones y no se publicaron accesorios.

Antes del laboratorio, se movió el árbol completo de Application Support de
Camera.UI a un respaldo privado con modo 0700, fechado
`20261016T032327Z`, bajo `~/Library/Application Support/HomeKit4K-Lab-Backups/`.
Se comprobó que conserva la base `data.mdb`; el tamaño era aproximadamente
1.1 GB. El root de datos activo se recreó vacío y privado. La configuración de
red del laboratorio quedó enlazada a loopback `127.0.0.1:3543`; se usó el
alias YAML `127.1` porque Camera.UI 2.3.0 elimina un índice de más al limpiar
configuración de host string. El alias resuelve a `127.0.0.1` y se verificó el
socket. El defecto del host no se parcheó.

La instalación auditada es `/Applications/camera.ui.app`, Camera.UI Desktop y
Server 2.3.0, arm64. SDK efectivo del host 1.4.0; SDK de desarrollo fijado
1.4.1. Electron 44.4.5 ejecuta el runtime de plugins como Node v24.21.0. El
Node de desarrollo usado para build/tests fue v24.19.0. El mínimo `>=22.18.0`
de `package.json` es requisito del paquete, no la versión usada en esta prueba.
El CLI de desarrollo es `@camera.ui/cli` 0.0.116.

Camera.UI escanea paquetes locales en
`~/Library/Application Support/camera.ui/camera.ui/plugins`; el storagePath
real del plugin está bajo `volume/plugins/storage/@chrisalvir/camera-ui-homekit-4k`.
El runtime crea un proceso Node hijo, inyecta el SDK del host y usa la carpeta
del plugin como cwd. El API de instalación 2.3.0 admite nombre y versión del
registro; no expone instalación de ZIP local. Se desplegó con el bundle oficial,
`extractBundledPlugin` y el instalador oficial de dependencias del server,
scripts desactivados. El helper valida versión/identidad, exige el destino
verificado y retiene una copia escondida del paquete de desarrollo anterior.
No se modificó el código del host ni el plugin HomeKit oficial.

El host `DeviceStorage` hace `onSet` en segundo plano, después de guardar, y
solo espera `submit.onClick`. Por ello las acciones de aplicación de modo y
exportación usan `submit`; los formularios con `onSet` no presentan su toast de
éxito hasta que termina la acción. Camera.UI espera SHUTDOWN hasta 1.5 segundos.

## Clasificación de evidencia

### COMPROBADO EN CAMERA.UI REAL

- Login local y autenticación del Admin; el usuario estableció la contraseña.
- Descubrimiento del paquete, nombre/version 0.2.0 visibles, habilitar,
  deshabilitar, reload del plugin y shutdown/reinicio del host.
- Admin con seis grupos; Overview reporta Camera.UI 2.3.0, SDK 1.4.0,
  Electron Node 24.21.0 y cero cámaras. Cameras y Sessions aparecen vacíos; no
  se inició sesión.
- Los enlaces directos a `docs/*.md` daban 404 porque Camera.UI no ofrece una
  ruta estática para esos archivos. El Readme se actualizó con anclas internas y
  resúmenes permanentes; se comprobó la navegación a la sección Arquitectura
  dentro de la página real del plugin. Los documentos completos siguen en `docs/`.
- UI de diagnóstico: TRACE seleccionado, aplicado con expiración 15 minutos.
  Se conservó el vencimiento absoluto durante reload antes de expirar. Después
  del deadline (2026-10-15 21:52:09 hora local), deshabilitar/habilitar el
  plugin y abrir de nuevo el grupo mostró `Active Diagnostic Mode: NORMAL` a
  las 21:53:32. El campo visible puede quedar en caché hasta refrescar el plugin;
  el valor efectivo al consultar tras el vencimiento vuelve al modo anterior.
  El JSON conservó el registro TRACE vencido hasta la siguiente escritura;
  permisos `0600`.
- IdentityStore creó `identity/identities.json` schemaVersion 1 con un mapa vacío,
  apropiado para el laboratorio de cero cámaras; permisos `0600`.
- La acción real «Persist all experimental flags OFF» escribió y confirmó los cinco flags globales en `false`; tras disable/enable del plugin, siguieron OFF. `features.json` quedó con permisos `0600`; el mapa por cámara está vacío.
- Exportación accionada desde el Admin tras desplegar la versión final. ZIP real de 1,930 bytes: `homekit4k-diagnostic-2026-10-16T04-23-36-884Z-f3481c74.zip`; contiene los siete nombres requeridos, `unzip -t` pasó y los JSON validan. Registra Camera.UI 2.3.0/SDK 1.4.0, Electron 44.4.5/Node 24.21.0, OpenSSL 0.0.0, HAP `PORTABLE`, 0 cámaras/sesiones y el arranque real. No incluye tokens de descarga. Patrones de credenciales RTSP, bearer, PIN y llave privada no aparecieron en la revisión local. SHA-256: `9d13718a7cbdeb6151df326a314c5ae1d28a97b04ec8d9959d3842313279d1c2` (ZIP permanece en storage local privado y no se versiona).
- El error HAP histórico `HAP_IMPORT_FAILED` preservó su AssertionError original.
  Tras la solución, el core inicia con HAP disponible. Dos errores controlados
  de Admin (`Unknown camera ID`) se agruparon en `occurrences=2`, con timestamps
  first/last, visible en log estructurado y Diagnostic Bundle.
- Tras Fase 2A, el Admin real reportó `hapInspection.state=LOADED`,
  `initialized=true`, `available=true`, `cryptoProvider=PORTABLE` y HAP
  `2.2.3-homekit4k.1`. El log real de Camera.UI a las
  `2026-10-16T04:22:29.663Z` confirma startup con Electron 44.4.5, Node 24.21.0,
  `nativeChaCha20Poly1305=false`, OpenSSL `0.0.0` y proveedor `PORTABLE`; ese
  arranque no registra error HAP.
- HAP solo se importa e inicializa: no se construyen `Accessory`, `HAPServer` o
  advertiser y no se llama `publish`. Camera.UI y el Admin siguieron activos.
- El listener del host queda solo en `127.0.0.1:3543`; el plugin no abrió
  listener propio. La página principal volvió a mostrar cero cámaras.

### COMPROBADO CON SDK REAL / HARNESS

Tests adicionales usan SDK 1.4.1 o, en el smoke de host, SDK 1.4.0 cargado en
un harness. Cubren observables, evento de detección sin payload, fuentes,
sensores/capacidades y asignaciones simuladas, aislamiento, callbacks, estados
corruptos, migración y cleanup. No equivalen a cámaras/sensores registrados por
el servidor real; el laboratorio vacío no tenía eventos reales de cámara.

### COMPROBADO CON MOCK

Errores de cámara/sensor aislados, storage corrupto, migración, cancellation,
errores de persistencia, rates y causas se reproducen en fixtures aisladas.
Passthrough continúa `UNKNOWN_NOT_VERIFIED`.

### IMPLEMENTADO PERO NO PROBADO EN HOST REAL

- Persistencia/reload de overrides por cámara: no hay cámaras asignadas; todos los flags globales quedaron OFF y persistieron tras reload real.
- Duraciones 30/60 minutos probadas con reloj controlado; la expiración real de
  15 minutos se comprobó en el host mediante reload y lectura del modo efectivo.
- Edición de overrides por cámara y migración/corrupción real de archivos en el
  storage del host.
- Inspección de todos los formularios y validación de errores de cada grupo.

### NO IMPLEMENTADO / NO COMPROBADO

Streaming, detección propia, talkback, HKSV, medios o servicios HAP. No hay
cámara/fuente sintética registrada en Camera.UI. No se añadió un accesorio a
Apple Home. El SDK observado no expone metadata pasiva de resolución, fps,
bitrate, frecuencia de audio o canales; no se ejecutó probeStream.

## Matriz SDK y capacidades

`SUPPORTED` describe el contrato SDK; no implica que el valor se obtuviera de
una cámara. No se fabrican capacidades ausentes.

| Propiedad | Clasificación | Evidencia / límite |
|---|---|---|
| cameraId, name, connected | SUPPORTED | CameraDevice/getters/observables; sin cámaras reales en laboratorio |
| manufacturer, model | PARTIALLY_SUPPORTED | Opcionales en `CameraDevice.info` |
| streamSource, high/mid/low | SUPPORTED | Getters del SDK; solo rol y sourceId, no stream iniciado |
| codec declarado | SUPPORTED | `videoCodec`, `audioCodecs`; declaración del host, no bitstream final |
| width, height, fps, bitrate | NOT_EXPOSED pasivamente | No se invocó probeStream |
| sample rate, channels | NOT_EXPOSED pasivamente | No se midió audio |
| sensor types/capabilities/assignment/events | SUPPORTED | SDK `SensorLike`; harness, sin sensores host conectados |
| productor/origen de evento | UNKNOWN salvo pluginId expuesto | No inferido |
| battery, motion, light, siren, doorbell, charging | SUPPORTED por capability declarada; en otro caso UNKNOWN | Sin inferencia por marca o presencia de micrófono |
| host version en PluginAPI | NOT_EXPOSED | manifests locales leídos sin iniciar server |

CapabilityResolver mantiene `SUPPORTED`, `UNSUPPORTED` o `UNKNOWN`; el modelo
neutral del ServiceMapper usa true/false/null. No crea servicios HAP.

## Errores e incidencia HAP

| Cuándo | Host | Sesión | Original/derivado | Código/etapa | Causa/evidencia |
|---|---|---|---|---|---|
| Inicio 15-oct 21:37 local aprox. (histórico) | HomeKit 4K, runtime Electron | startup | AssertionError sobre cipher `chacha20-poly1305` → `HAP_IMPORT_FAILED` | HapAdapter / import | Hecho: `crypto.getCiphers()` del Electron Node no lista ese cipher. El host y el core permanecieron activos; corregido por el proveedor portable. |
| Primera acción inválida de laboratorio | Admin | applyDiagnosticMode | `Invalid diagnostic mode` → `ADMIN_ACTION_FAILED` | admin / applyDiagnosticMode | El callback recibió el payload plano del SDK. Corregida firma; la nueva prueba real de TRACE pasó. Este intento fallido quedó en log local del host. |
| 15-oct 22:13–22:14 local | Admin / Camera.UI real | applyDiagnosticMode | `Unknown camera ID` → `ADMIN_ACTION_FAILED`; repetición → `Repeated diagnostic event` (`occurrences=2`) | admin / applyDiagnosticMode; RateLimitedLogger | Error de validación provocado con un ID que no existe en el laboratorio vacío. Cause, código, etapa y primera/última ocurrencia se conservaron. No se inició sesión ni se modificó una cámara. |

No se cuenta cada línea del error HAP como incidente independiente. El primer ZIP histórico incluyó `HAP_IMPORT_FAILED`; el bundle actual ya registra
`PORTABLE` y el error de validación controlado agrupado. Ningún error indica
fallo de cámara: el laboratorio tenía cero cámaras.

### HAP Crypto Compatibility — Fase 2A

**HECHO COMPROBADO:** el runtime Electron 44.4.5/Node 24.21.0 informa OpenSSL `0.0.0` y `crypto.getCiphers()` no incluye `chacha20-poly1305`. HAP 2.2.3 y el fork auditado `seydx/HAP-NodeJS` commit `f844d293d62d843d7c7d5e9363bb606fd841ee00` hacen una assertion de soporte en `hapCrypto` y usan AEAD ChaCha20-Poly1305 en pair-setup/verify, DataStream y EventedHTTP. Quitar solo la assertion habría dejado las llamadas posteriores fallando. El paquete HAP oficial importaba en Node de desarrollo con cipher nativo, no en el runtime embebido.

**DECISIÓN TÉCNICA:** fork local vendorizado de HAP `2.2.3-homekit4k.1`, con licencia/copyright Apache-2.0 conservados y un cambio reproducible en `hapCrypto`. Se mantienen la API, nonce HAP corto normalizado a 12 bytes, AAD, tag de 16 bytes, framing y contador; el transporte AEAD lo ofrece una abstracción con proveedor Node nativo o `@noble/ciphers` portable. `AUTO` usa nativo si aparece en `getCiphers()`, si no usa portable; `native`/`portable` permiten diagnóstico y `off` deshabilita HAP de forma cerrada. No se parchea `node:crypto`, no se altera Electron y no se debilita la autenticación.

Se eligió fork mínimo local frente a parche postinstall de `node_modules` (frágil y no reproducible), wrapper externo (no sustituye llamadas internas de HAP) o cipher distinto (incompatible con HAP). El mismo módulo proveedor puede rebasarse sobre SecureVideo/CMAF más adelante; ese rebase no se ha realizado y no se necesita en Fase 2.

**HECHO COMPROBADO:** tests incluyen vector RFC 8439 §2.8.2, equivalencia de ciphertext/tag native y portable, decrypt cruzado, payload vacío/pequeño/1 KB/64 KB/>64 KB, AAD, nonce HAP de 8 bytes y framing fragmentado. Alterar ciphertext, AAD, tag o nonce rechaza el mensaje. El runtime Electron real cargó el fork y Admin reportó `available=true`, `initialized=true`, `PORTABLE`. No hubo pairing, accesorios, mDNS ni streaming.

`@noble/ciphers@2.4.0` se fija con licencia MIT; es ESM, requiere Node >=20.19 y no añade dependencias runtime. Tamaño instalado aproximado: 548 KB. Los resultados de rendimiento son una ejecución en esta MacBook M2:

| Runtime/provider | 64 B | 1 KB | 64 KB | 1 MB |
|---|---:|---:|---:|---:|
| Node desarrollo 24.19 / nativo | 41,912 op/s | 37,419 op/s | 5,908 op/s; 369 MiB/s | 517 op/s; 516.88 MiB/s |
| Node desarrollo 24.19 / portable | 67,760 op/s | 46,088 op/s | 1,523 op/s; 95.20 MiB/s | 104 op/s; 103.81 MiB/s |
| Electron Node 24.21 / portable | 46,649 op/s | 39,171 op/s | 1,346 op/s; 84.11 MiB/s | 87 op/s; 86.70 MiB/s |

Los valores no garantizan rendimiento en Mac mini ni bajo carga real. Noble publica auditoría independiente de una versión anterior; eso no cubre automáticamente 2.4.0 ni esta integración.

## Validación automatizada

| Comando/medición | Resultado |
|---|---|
| `pnpm build` | PASS |
| `pnpm typecheck` | PASS |
| `pnpm lint` | PASS |
| `pnpm test` | 41/41 PASS; incluye los 25 tests originales |
| Cobertura V8 | 97.77% líneas, 88.49% ramas, 90.78% funciones |
| CLI bundle / protocolo 2 | PASS; incluye HAP vendorizado y crypto portable |
| Instalador real del server | 35 paquetes; 0 vulnerabilidades reportadas |
| Smoke host SDK 1.4.0 en harness | PASS para composición SDK; no equivale a la prueba host |
| Camera.UI real, Electron Node 24.21 | PASS: HAP `LOADED`, `available=true`, `PORTABLE`; cero cámaras y sin accesorios |

## Criterios de aceptación (25)

| # | Criterio | Estado |
|---|---|---|
| 1 | Carga Camera.UI real | COMPROBADO |
| 2 | Admin real | COMPROBADO: render y grupos; no cada validación/error |
| 3 | Cero cámaras | COMPROBADO |
| 4 | Configuración persiste | TRACE guardado; configuración general del host no modificada |
| 5 | IdentityStore persiste | Archivo real schema 1 vacío; reload de cámara no aplica sin cámaras |
| 6 | FeatureFlags persisten | COMPROBADO: acción segura guardó los cinco valores globales `false`; tras disable/enable siguieron OFF; `features.json` modo 0600 |
| 7 | TRACE 15/30/60 | 15 min aplicado, conservado al reload y expirado en host; 30/60 en reloj controlado |
| 8 | Bundle diagnóstico real | COMPROBADO, abierto y JSON válido |
| 9 | SecretRedactor | Tests realistas sintéticos PASS; ZIP vacío/no sensible validado |
| 10 | CameraUiAdapter | SDK/harness PASS; sin cámaras reales para eventos |
| 11 | Resolver conservador | Tests PASS; defaults UNKNOWN |
| 12 | ServiceMapper neutral | Tests PASS |
| 13 | Logs en host | COMPROBADO |
| 14 | Rate limiting en host | COMPROBADO: 2 errores idénticos se resumieron como `occurrences=2`, con `first` y `last` |
| 15 | Aislamiento de error | Core sigue activo ante HAP; otras cámaras no disponibles para probar |
| 16 | Cause preservada | COMPROBADO en error HAP real y fixtures |
| 17 | HAP carga sin publicar | COMPROBADO: HAP disponible con PORTABLE; sin pairing/accesorios |
| 18 | Cleanup | COMPROBADO: disable del host produjo `HOMEKIT 4K cleanup complete`; se volvió a habilitar y se recargó exitosamente |
| 19–22 | Build/typecheck/lint/tests | PASS |
| 23 | Regresión Fase 1 | 25 tests originales PASS |
| 24 | Producción intacta | COMPROBADO: Mac mini no usada |
| 25 | Ningún accesorio nuevo | No se construye/publica, no hay HAPServer/advertiser ni listener extra; el laboratorio no se emparejó con Apple Home |

## Pendientes finales de Fase 2 / límites del laboratorio

La ausencia de cámaras/sensores reales deja eventos, fuentes dinámicas y
capacidades por cámara como **BLOCKED BY LAB ENVIRONMENT**; no se inventaron
pruebas. Persistencia global de FeatureFlags OFF y reload sí se verificaron en el
host; overrides por cámara, migración/corrupción en storage real siguen sin probarse.

Al cierre original de Fase 2, la rama era `phase/2-camera-ui-integration` y la
fase 2A quedó completada. Posteriormente se integró a `main` como
`de94e5652cb4f7666399d531a3ec9fb376e41426`; Fase 3 parte de esa base en una rama
separada. Este párrafo conserva el estado de Fase 2 a su cierre.
