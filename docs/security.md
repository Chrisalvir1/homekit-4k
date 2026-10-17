# Seguridad

Sin acceso remoto, listener HTTP, contraseñas universales, autoactualizaciones o
credenciales incorporadas. Solo los mecanismos de configuración y descarga del
host. Ningún log de producción del usuario se copia al repositorio ni al ZIP.

## Persistencia

Rutas relativas al storagePath asignado por Camera.UI:

- `identity/identities.json`: UUID del accesorio futuro, por cameraId; schema 1.
- `config/features.json`: configuración no sensible; schema 1.
- `diagnostics/*.zip`: exportaciones redactadas; como máximo tres archivos.
- `secrets/`: reservado para un futuro backend; Fase 1 no genera ni guarda claves.

Directorios escritos por cada store: 0700; temporales y archivos nuevos: 0600.
Escrituras serializadas por instancia, archivo temporal exclusivo, fsync del
archivo y rename. No se implementa locking entre procesos: el host debe mantener
un único escritor por storagePath. No se promete durabilidad ante cualquier fallo
de energía. Se rechazan archivos de estado symlink, demasiado grandes, corruptos
o con schema futuro. No se resetea identidad para ocultar errores.

La migración v0 definida por este proyecto convierte `cameras: {id: accessoryId}`
a schema 1 sin regenerar IDs. No importa identidades del plugin oficial. La
desasignación conserva identidad. La protección asume storagePath privado y no
manipulado concurrentemente por procesos no confiables del mismo usuario.

## MQTT y Home Assistant

MQTT es una conexión saliente al broker que el administrador configura; el
plugin no abre un broker, puerto ni listener de red. TLS es opcional según la
configuración del broker. El usuario y la contraseña se guardan en
`mqtt/settings.json` mediante el almacén atómico con permisos 0600 y no aparecen
en el estado público del Admin ni en mensajes de diagnóstico. Dejar vacío el
host desactiva la conexión. El plugin publica solo estados escalares admitidos
por el SDK y comandos explícitos de esas entidades; no publica imágenes,
payloads de detección, credenciales de cámara o URLs de fuentes.

## SecretRedactor

Obligatorio antes del sink y antes del ZIP. El exportador solo acepta metadatos
del modelo Admin, no configuraciones crudas de cámara. Se redactan campos de
credenciales, claves/salts, certificados, cookies, autorización, setupURI y PIN;
URLs con userinfo y parámetros sensibles; encabezados y PEM. Binarios, ciclos,
profundidad, tamaños de texto y número de entradas están acotados.

Los patrones no pueden identificar un secreto arbitrario sin contexto. No
agregar dumps de memoria, medios, SDP completos o logs externos sin un nuevo
análisis de redacción. El bundle puede contener nombres/IDs de cámaras y sistema
operativo: revisarlo antes de compartir. El token de descarga nunca se agrega al
modelo exportable ni se registra en logs; expira en diez minutos.

Los flags experimentales persistidos no ejecutan medios en esta fase. TRACE no
se persiste entre reinicios, requiere vencimiento y retorna al nivel anterior.

## Fase 2: entorno local y límites

Se reutiliza el formulario y la autenticación del host; no se incorporan puertos,
usuarios, claves universales ni endpoints externos. Los eventos de detección solo
conservan el tipo; se excluyen payloads de imágenes/objetos y URLs de fuentes.
Los valores de sensores exportados se limitan a propiedades conocidas booleanas o
numéricas. Una identidad de plugin emisor ausente permanece desconocida.

## Fase 3: video y probes

El plugin no sondea continuamente: `probeStream` solo se llama por acción
explícita del Admin, con timeout/cancelación de la espera y dos RPC locales como
máximo. El SDK no cancela el RPC remoto, por lo que el cupo sigue ocupado hasta
que ese trabajo termine. Además, el server Camera.UI 2.3.0 inspeccionado ignora
el `ProbeConfig` del SDK para la prueba fría; aunque HomeKit 4K solicita
`audio:false`, no garantiza que el host limite todo el trabajo a metadata de
video. No se invocó probe real en el laboratorio vacío.

SourceInspector conserva solo campos de metadata acotados: no retiene URL, SDP,
paquetes, frames ni muestras. `video-diagnostics.json` incluye fuentes, planes,
evidencia estructurada y errores; las cadenas de error de sesiones se redactan
antes de guardarse. La salida de medios y la verificación de passthrough aún no
están implementadas. El instalador local de desarrollo no modifica el host ni
se usó en la Mac mini M4.

## HAP y ChaCha20-Poly1305

HAP requiere ChaCha20-Poly1305 RFC 8439 con autenticación íntegra. Camera.UI
2.3.0 ejecuta plugins con Electron Node 24.21.0, cuyo `node:crypto` no anuncia
`chacha20-poly1305`; cambiar de versión de Node por sí solo no es evidencia de
que el cipher esté disponible. HomeKit 4K empaqueta un fork vendorizado y
reproducible de HAP 2.2.3 que modifica únicamente su módulo `hapCrypto`, usando
`@noble/ciphers` como proveedor portable cuando el proveedor nativo no existe.
AUTO prefiere native y cae a portable; el modo `off` deja HAP unavailable.
No hay monkeypatch de `node:crypto`, cipher alternativo, plaintext ni omisión
de verificación de tags. La integración conserva nonce de 12 bytes, AAD y tag
de 16 bytes según HAP. Los vectores/paridad y fallos por datos alterados están
en `tests/hap-crypto.test.ts`; la matriz real del host está en
`docs/phase-2-validation.md`.

`@noble/ciphers` es MIT y ESM, requiere Node >=20.19; su versión está fijada en
el lockfile. La auditoría independiente publicada para versiones anteriores de
Noble no debe interpretarse como auditoría de la versión fijada ni de este
fork/integración. Una actualización de la dependencia requiere repetir vectores,
paridad y validación en el runtime Electron de Camera.UI.

Los errores de acciones Admin se envuelven en ConfigurationError con cause y
contexto; el Admin puede mostrar UNAVAILABLE cuando la configuración de flags es
corrupta sin sobrescribirla. La migración conserva el rechazo de estados futuros.
Los modos diagnósticos usan config/diagnostics.json propio, atómico y privado;
TRACE guarda un vencimiento absoluto y no se renueva al recargar.

El helper install-local-bundle exige rutas explícitas verificadas y
--development-only. Solo prepara el paquete propio usando utilidades del host,
con scripts de dependencias deshabilitados. No modifica source/config del host ni
el plugin oficial. Logs, ZIPs y almacenamiento real siguen fuera de Git.

## Laboratorio de audio — Fase 4

No se abre el micrófono ni se captura audio físico. Solo la cámara asignada
HOMEKIT 4K LAB CAMERA puede ejecutar la captura explícita, contra fixtures
canónicos con SHA verificado. El plugin no agrega listeners de red ni publica
accesorios; FFmpeg/go2rtc del laboratorio son temporales y loopback.
La salida sintética para decodificación externa se guarda en
.lab-artifacts/audio/captures con archivos 0600 y carpeta 0700. No forma parte
del ZIP de diagnóstico ni se versiona. El almacén de evidencia usa allowlists
para excluir payloads incluso si una llamada incluye propiedades extra.
La Mac mini M4 se reserva para un Production Pilot futuro separado con una
sola cámara, retirada previa de su exportación anterior y rollback conservado.
