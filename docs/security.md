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

Los errores de acciones Admin se envuelven en ConfigurationError con cause y
contexto; el Admin puede mostrar UNAVAILABLE cuando la configuración de flags es
corrupta sin sobrescribirla. La migración conserva el rechazo de estados futuros.
Los modos diagnósticos usan config/diagnostics.json propio, atómico y privado;
TRACE guarda un vencimiento absoluto y no se renueva al recargar.

El helper install-local-bundle exige rutas explícitas verificadas y
--development-only. Solo prepara el paquete propio usando utilidades del host,
con scripts de dependencias deshabilitados. No modifica source/config del host ni
el plugin oficial. Logs, ZIPs y almacenamiento real siguen fuera de Git.
