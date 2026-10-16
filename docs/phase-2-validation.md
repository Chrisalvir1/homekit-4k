# Fase 2 — integración nativa con Camera.UI

**Estado: NO COMPLETADA.** Revisión: 15 de octubre de 2026, Costa Rica.
Versión 0.2.0, rama `phase/2-camera-ui-integration`. El estado aprobado de
`main` y `v0.1.0` sigue en `5216d04239b7e41557b51cd897ae229005842d39`.
Commit local de Fase 2: `393e9ad9714f9dba9918eb1fb7748014dd7de78d`.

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
- El panel Readme se renderiza, pero Camera.UI resuelve sus enlaces relativos
  `docs/...` bajo `/plugins/@chrisalvir/docs/...`; esas rutas de documentación
  no se validaron como páginas servidas por el host y deben corregirse antes de
  considerar el acceso a documentación del Admin terminado.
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
- Los cinco experimental flags se muestran apagados, global y por cámara vacíos.
- Exportación accionada desde el Admin. ZIP final real de 2,386 bytes bajo el
  storage privado del plugin; los siete nombres requeridos existen, `unzip -t`
  pasó y todos los JSON parsean. El ZIP coincide con el commit arriba, registra
  Camera.UI 2.3.0/Node 24.21.0, 0 cámaras/sesiones y el error HAP. Patrones de
  credenciales RTSP, bearer, PIN y llave privada no aparecieron.
- Logs estructurados aparecen en el host con error original `HAP_IMPORT_FAILED`
  y causa. El core registra startup completo aunque el inspector HAP falla.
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

- Persistencia/reload de FeatureFlagStore: pruebas automatizadas pasan; en host
  solo se comprobó que defaults y todos los switches visibles están OFF. No se
  cambió ni habilitó un flag experimental.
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
| Inicio 15-oct 21:37 local aprox. | HomeKit 4K, runtime Electron | startup | AssertionError sobre cipher `chacha20-poly1305` → `HAP_IMPORT_FAILED` | HapAdapter / import | Hecho: `crypto.getCiphers()` del Electron Node no lista ese cipher. El host y el core permanecen activos. |
| Primera acción inválida de laboratorio | Admin | applyDiagnosticMode | `Invalid diagnostic mode` → `ADMIN_ACTION_FAILED` | admin / applyDiagnosticMode | El callback recibió el payload plano del SDK. Corregida firma; la nueva prueba real de TRACE pasó. Este intento fallido quedó en log local del host. |

No se cuenta cada línea del error HAP como incidente independiente. El ZIP real
incluye error HAP como causa preservada. Ningún error indica fallo de una cámara:
el laboratorio tenía cero cámaras.

### Bloqueo HAP reproducible

`@homebridge/hap-nodejs` 2.2.3 falla al importarse dentro del runtime Electron
de Camera.UI porque `chacha20-poly1305` no está disponible en ese Node compilado.
El mismo import pasa con Node de desarrollo 24.19.0. El inspector registra
`HAP_IMPORT_FAILED`, conserva la causa y deja `available=false`. No se añadió
shim criptográfico, no se modificó Electron y no se probó un fork compatible.
El criterio de inicialización HAP **no está satisfecho**.

## Validación automatizada

| Comando/medición | Resultado |
|---|---|
| `pnpm build` | PASS |
| `pnpm typecheck` | PASS |
| `pnpm lint` | PASS |
| `pnpm test` | 34/34 PASS; los 25 tests previos se conservan |
| Cobertura V8 | 98.17% líneas, 89.30% ramas, 90.65% funciones |
| CLI bundle / protocolo 2 | PASS; 0.04 MB |
| Instalador real del server | 34 paquetes; 0 vulnerabilidades reportadas |
| Smoke host SDK 1.4.0 en harness | PASS para composición SDK; import HAP falla en runtime Electron |

## Criterios de aceptación (25)

| # | Criterio | Estado |
|---|---|---|
| 1 | Carga Camera.UI real | COMPROBADO |
| 2 | Admin real | COMPROBADO: render y grupos; no cada validación/error |
| 3 | Cero cámaras | COMPROBADO |
| 4 | Configuración persiste | TRACE guardado; configuración general del host no modificada |
| 5 | IdentityStore persiste | Archivo real schema 1 vacío; reload de cámara no aplica sin cámaras |
| 6 | FeatureFlags persisten | Solo pruebas; host mostró OFF |
| 7 | TRACE 15/30/60 | 15 min aplicado, conservado al reload y expirado en host; 30/60 en reloj controlado |
| 8 | Bundle diagnóstico real | COMPROBADO, abierto y JSON válido |
| 9 | SecretRedactor | Tests realistas sintéticos PASS; ZIP vacío/no sensible validado |
| 10 | CameraUiAdapter | SDK/harness PASS; sin cámaras reales para eventos |
| 11 | Resolver conservador | Tests PASS; defaults UNKNOWN |
| 12 | ServiceMapper neutral | Tests PASS |
| 13 | Logs en host | COMPROBADO |
| 14 | Rate limiting en host | Pendiente; tests PASS |
| 15 | Aislamiento de error | Core sigue activo ante HAP; otras cámaras no disponibles para probar |
| 16 | Cause preservada | COMPROBADO en error HAP real y fixtures |
| 17 | HAP carga sin publicar | BLOQUEADO: import no soportado en runtime Electron |
| 18 | Cleanup | enable/disable y shutdown observados; inspección completa de cada recurso pendiente |
| 19–22 | Build/typecheck/lint/tests | PASS |
| 23 | Regresión Fase 1 | 25 tests originales PASS |
| 24 | Producción intacta | COMPROBADO: Mac mini no usada |
| 25 | Ningún accesorio nuevo | El plugin no construye/publica accesorios; Apple Home no inspeccionado |

## Próximos pasos dentro de Fase 2

1. Resolver compatibilidad de import HAP con runtime Camera.UI 2.3.0, sin
   ocultar la causa ni comenzar streaming/publicación.
2. Probar persistencia real de flags manteniéndolos OFF; estudiar expiración real
   cuando el plazo de TRACE se cumpla.
3. Revisar errores y cleanup real con acciones locales seguras. Para sensores y
   cámaras, usar harness si el SDK/host no ofrece fixture sintético oficial.
4. Actualizar este informe con cada resultado y volver a ejecutar checks.

Fase 2 queda abierta. La rama se respaldó con push al remoto privado; no se hizo
merge, PR, npm publication o release, y no se modificó `main` ni `v0.1.0`. No
iniciar Fase 3 hasta aprobación del usuario.
