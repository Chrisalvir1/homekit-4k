# Fase 2 — integración nativa Camera.UI (en curso)

**Estado: NO COMPLETADA.** Fecha: 15 de octubre de 2026, Costa Rica
(16 de octubre UTC). Versión de desarrollo: 0.2.0. Rama:
`phase/2-camera-ui-integration`. No merge a main ni cambios en v0.1.0.

## Preparación y evidencia auditada

Antes de editar, árbol limpio y main=origin/main=HEAD en
`5216d04239b7e41557b51cd897ae229005842d39`. La rama de Fase 2 ya existía por
la preparación autorizada y se reutilizó. git fetch confirmó el remoto.

Se localizaron las instalaciones sin asumir rutas, mediante Spotlight y listado
local. La copia auditada fue `/Applications/camera.ui.app`; existía además una
entrada antigua bajo `~/Applications` sin ejecutable MacOS en su Contents.
No se tomó esa segunda entrada como equivalente al host auditado.

| Dato | Evidencia del entorno real auditado |
|---|---|
| Desktop | package.json e Info.plist: Camera.UI 2.3.0 |
| Server | @camera.ui/server 2.3.0 en el paquete instalado |
| Arquitectura | ejecutable Mach-O arm64 |
| Node efectivo | ejecutable Electron con ELECTRON_RUN_AS_NODE: v24.21.0 |
| Electron | process.versions.electron: 44.4.5 |
| SDK host | package.json de @camera.ui/sdk: 1.4.0 |
| SDK desarrollo | 1.4.1, fijado en pnpm-lock.yaml |
| CLI desarrollo | 0.0.116; no se identificó CLI instalado como parte del host |
| Runtime plugins | NodePluginRuntime usa fork(process.execPath), NODE_PATH del host y cwd del plugin |
| Plugins locales | Application Support/camera.ui/camera.ui/plugins, verificado por inventario y scanner |
| Almacenamiento | PLUGIN_STORAGE_PATH deriva de volume/plugins/storage/<nombre>; PluginAPI.storagePath es la autoridad |
| Lifecycle | configureCameras/configureSensors, hooks de asignación; FINISH_LAUNCHING tras configurar; SHUTDOWN aguardado hasta 1.500 ms |
| Admin | storageSchema/DeviceStorage; schemas con onGet/onSet, textarea readonly, enum, boolean y button |
| Auth | app abrió login local en 127.0.0.1:3543; sesión autenticada no obtenida |
| Cámaras locales | se observó un frame worker existente; no se tocó ni se asignó al plugin |

Se abrió explícitamente la copia auditada. El login no se completó y una
presentación devolvió Invalid username or password. No se leyeron ni guardaron
contraseñas, .camera.ui.secrets, certificados o credenciales de cámaras.

**Cambio externo del entorno:** alrededor de 03:18 UTC, el paquete auditado
`/Applications/camera.ui.app` dejó de existir y sus procesos se cerraron. No se
emitió ningún comando de eliminación del host. Se solicitó al usuario confirmar
si lo está reinstalando/moviendo. Se detuvieron las mutaciones del host.

## Mecanismo local investigado y preparación realizada

`api/schemas/plugins.schema.js` del host 2.3.0 acepta nombre calificado y versión
semver/dist-tag del registro; no una ruta, tarball o ZIP. No se encontró un upload
local de plugins en sus rutas. El scanner `plugins/index.js` descubre paquetes
calificados en PLUGINS_INSTALL_PATH, incluidos scopes, y el cargador comprueba
bundle.zip mediante `plugins/bundle.js`.

Se implementó `scripts/install-local-bundle.mjs`: recibe rutas verificadas, exige
--development-only, valida identidad/protocolo/versión, rechaza sobrescritura y
prepara un paquete atómicamente. Usa **el extractor del servidor instalado** y
**su instalador de dependencias**, scripts OFF. No copia TypeScript al runtime.
No cambia el código de Camera.UI ni el plugin HomeKit oficial.

03:13 UTC aproximadamente: se preparó un paquete 0.2.0 en el directorio local
propio. El instalador real añadió 34 paquetes/auditó 35, sin vulnerabilidades
reportadas. El paquete no llegó a ser descubierto/cargado por el host: falta el
arranque normal y la sesión autenticada. Esa preparación precede a los últimos
ajustes; deberá actualizarse de forma controlada antes de su validación final.
No se afirma instalación/carga funcional por la mera presencia del directorio.

## Cambios implementados

- Observación idempotente de cámaras por conexión y propiedades; detecciones solo
  con tipo, sin imágenes ni payload completo. Reemplazo/liberación dispone handlers.
- Sensores: valores permitidos, capacidades, asignación y conectividad; emisor
  solo cuando sensor.pluginId existe. Sin detección propia ni cámaras ficticias.
- Roles DEFAULT/HIGH/MEDIUM/LOW derivados de los getters del SDK, sin inferir
  calidad por códec/resolución. Campos no disponibles quedan ausentes.
- CapabilityResolver: modelo SUPPORTED/UNSUPPORTED/UNKNOWN. Ausencia de un sensor
  en la vista consumible no prueba ausencia de hardware. ServiceMapper: neutral,
  sin instanciar servicios HAP. Passthrough siempre UNKNOWN_NOT_VERIFIED.
- SHUTDOWN devuelve la promesa; start/stop idempotentes y hooks tardíos ignorados.
- Diagnósticos persistentes con vencimiento absoluto; TRACE no se extiende al
  recargar. Validación y causas de errores Admin; corrupción no sobrescrita.
- Admin indica estado vacío, metadata runtime resuelta y estado de inspección HAP.
- Versiones Node/Electron del proceso; Camera.UI/SDK mediante manifests resueltos,
  sin ejecutar el servidor y sin rutas personales incrustadas.
- HAP inspector importa símbolos únicamente, mantiene available=false y expone
  FAILED/CLOSED/etc. No accesorios, HAPStorage, servidores, advertiser ni pairing.

## Matriz del SDK

SUPPORTED significa expuesto en el contrato auditado; no equivale a medido en una
cámara física a través de HomeKit 4K.

| Propiedad/capacidad | Clasificación | Uso/evidencia |
|---|---|---|
| cameraId, name, connected | SUPPORTED | CameraDevice getters; observables/conversión probados en harness |
| manufacturer, model | SUPPORTED | CameraDevice.info opcional |
| streamSource/high/mid/low | SUPPORTED | Getters explícitos; ausencia preservada |
| sourceId, videoCodec, audioCodecs | SUPPORTED | Campos SDK; códecs declarados/probed por host, no verificados por este plugin |
| width, height, fps, bitrate | PARTIALLY_SUPPORTED | No campos pasivos CameraInput; existe probeStream pero no se invoca |
| sample rate, channels | PARTIALLY_SUPPORTED | Información de probe potencial; no expuesta pasivamente ni medida aquí |
| talkback | PARTIALLY_SUPPORTED | backchannelAudioCodec y backchannelDisabled como declaración; sin ejecución |
| sensores/capacidades/asociación | SUPPORTED | SensorLike y observables |
| productor de detección | UNKNOWN | No se infiere de camera.pluginInfo ni de nombres |
| productor de sensor | PARTIALLY_SUPPORTED | sensor.pluginId opcional |
| storage/observables | SUPPORTED | DeviceStorage, PluginAPI.storagePath, Subject/Observable |
| versión host en PluginAPI | NOT_EXPOSED | Resolución segura de manifests; null si no están accesibles |

## Pruebas y clasificación de evidencia

| Prueba | Resultado / categoría |
|---|---|
| build, typecheck, lint | PASS en desarrollo |
| Tests originales | 25/25 sin regresiones |
| Tests totales | 34/34, SDK real + harness/mocks explícitos |
| Cobertura | pendiente de anotación final tras última verificación |
| Bundle CLI, protocolo 2 | PASS |
| Bundle con SDK host 1.4.0 + Node desarrollo | PASS; SDK REAL EN HARNESS, NO HOST COMPLETO |
| Bundle con ejecutable real Electron/Node 24.21.0 | SDK carga; HAP IMPORT FALLA. HARNESS EN RUNTIME REAL, NO SMOKE DEL SERVIDOR |
| pnpm audit | 0 advisories reportados; 177 dependencias resueltas |
| Carga/enable/disable/reload en Camera.UI | NO COMPROBADO |
| Render/edición/errores en Admin autenticado | NO COMPROBADO |
| Persistencia en proceso Camera.UI | NO COMPROBADO; pruebas SDK/harness sí pasan |
| ZIP exportado por Camera.UI | NO COMPROBADO; ZIPs de tests válidos no sustituyen este criterio |
| TRACE 15/30/60 | COMPROBADO CON RELOJ CONTROLADO; tiempo real en host pendiente |
| Rate limiting/cause/aislamiento | COMPROBADO CON MOCK/SDK; runtime servidor pendiente |
| Estado cero cámaras asignadas | IMPLEMENTADO y COMPROBADO CON MOCK; host pendiente |
| Pipeline audiovisual y publicación HAP | NO IMPLEMENTADO, expresamente fuera de fase |

### Incompatibilidad HAP reproducida

03:17:08 UTC: importando @homebridge/hap-nodejs 2.2.3 con el ejecutable auditado,
la causa original fue:

> The cipher 'chacha20-poly1305' is not supported with your current running nodejs version vv24.21.0.

Con Node desarrollo v24.19.0 sí importa. La ausencia del cifrado en el runtime
Electron, no la comparación numérica de versiones, explica la diferencia de
importación observada. No se implementó ningún reemplazo criptográfico ni se
modificó Electron. El error se preserva como HAP_IMPORT_FAILED con cause y el
núcleo permanece utilizable. **No satisface el criterio de import HAP exitoso.**
El fork de la auditoría Fase 0 conserva decisiones pendientes: este inspector no
prueba compatibilidad de SecureVideo/CMAF ni decide sustituirlo por upstream.

## Criterios de aceptación (25)

| # | Criterio | Estado actual |
|---|---|---|
| 1 | Carga host real | PENDIENTE: instalación auditada desapareció |
| 2 | Admin real | PENDIENTE: autenticación/carga |
| 3 | Cero cámaras | SDK/harness PASS; host pendiente |
| 4 | Config persistente | SDK/harness PASS; host pendiente |
| 5 | IdentityStore persistente | Tests PASS, host pendiente |
| 6 | FeatureFlags persistentes | Tests PASS, host pendiente; no se activaron experimentales en host |
| 7 | TRACE temporal | Reloj controlado PASS; host pendiente |
| 8 | Bundle real | PENDIENTE |
| 9 | SecretRedactor | PASS, casos adicionales realistas sintéticos |
| 10 | CameraUiAdapter | SDK/harness PASS; servidor pendiente |
| 11 | CapabilityResolver conservador | PASS en tests |
| 12 | ServiceMapper neutral | PASS en tests |
| 13 | Logging host | PENDIENTE |
| 14 | Rate limiting host | PENDIENTE; tests PASS |
| 15 | Aislamiento | SDK/harness PASS; host pendiente |
| 16 | Cause original | PASS, también observado fallo import en runtime Electron aislado |
| 17 | HAP carga sin publicación | BLOQUEADO por import en Electron; Node desarrollo PASS |
| 18 | Cleanup | Tests PASS; servidor pendiente |
| 19 | Build | PASS |
| 20 | Typecheck | PASS |
| 21 | Lint | PASS |
| 22 | Tests | PASS |
| 23 | Sin regresiones Fase 1 | 25 originales PASS |
| 24 | Producción intacta | Sin conexión a Mac mini M4 ni uso de sus credenciales |
| 25 | Sin nuevo accesorio Apple Home | Ninguna ruta propia construye/publica accesorios; Apple Home no inspeccionado |

## Pendientes para cerrar Fase 2

1. Confirmar nueva ubicación/instalación local y repetir auditoría del runtime.
2. Completar login local sin compartir secretos, actualizar el paquete propio y
   probar discovery/startup/enable/disable/reload/shutdown con timestamps.
3. Validar las seis secciones Admin y su autenticación, persistencia/configuración,
   estado vacío, errores controlados y exportación/descarga real del ZIP.
4. Confirmar imports HAP en runtime compatible o resolver explícitamente la
   incompatibilidad de backend; no ocultarla con el éxito del Node de desarrollo.
5. Verificar recursos/listeners de proceso real y ausencia de servicios nuevos.
6. Si no existe fuente sintética oficialmente soportada, mantener sensores/cámaras
   en harness; no registrar fixtures como cámaras reales ni tocar cámaras físicas.

## Riesgos y TODOs posteriores

El host ofrece 1.500 ms para SHUTDOWN; futuros recursos deben ajustarse al plazo,
no aprovechar los 2 s por recurso del gestor genérico. La metadata declarada no
es evidencia de stream final. Los tests con sensores SDK usan registro interno
solo en el harness; el producto consume SensorLike del host. Cualquier fixture
sigue rotulado como desarrollo y queda fuera del catálogo Camera.UI.

Fase 3 solo tras aprobación de Fase 2: mediciones de passthrough y rutas de medios
por separado, respetando la auditoría de audio y las extensiones del fork HAP.
No se implementó streaming, 2K/4K, HKSV, QR, mDNS, pairing, SRTP, Opus/AAC,
WebRTC/SFrame/Multi-Tier/CMAF ni aceleración. No npm, release, PR o merge a main.
