# MQTT y Home Assistant

## Estado

La integración MQTT está implementada en esta rama y cubierta con pruebas
unitarias y un broker simulado. No se ha conectado a un broker/Home Assistant
real ni se ha ensayado con una cámara PTZ física. No presentar esos tests como
validación real ni como evidencia de compatibilidad para todas las cámaras.

## Entidades de Camera.UI

Al configurar el broker y el prefijo de discovery, HomeKit 4K publica
descubrimiento MQTT retained para propiedades que el SDK de Camera.UI declara.
Las propiedades booleanas escalares se presentan como `binary_sensor`; los
valores numéricos y enumeraciones compatibles como `sensor`; los tipos Camera.UI
`light`, `siren` y `switch` se exponen con sus dominios correspondientes.
Luces y sirenas admiten comandos solo para propiedades que el sensor/capacidad
real expone. Otros valores se leen, pero no se vuelven escribibles por inferencia.

Se omiten objetos y payloads de detección crudos. Los sensores PTZ tampoco se
exportan como un conjunto de entidades genéricas; el control de patrullaje se
presenta una sola vez por cámara. Si un sensor no está asociado a una cámara,
puede aparecer como dispositivo independiente del sensor.

## Un switch PTZ por cámara

El switch de Home Assistant se llama `PTZ Patrol — <nombre de cámara>` y controla
el estado persistente `patrolEnabled`. Los temas son
`<baseTopic>/<cameraId>/patrol/state` y `<baseTopic>/<cameraId>/patrol/set`, con
payload `ON` o `OFF`. Solo se descubre cuando Camera.UI declara
`absolutePosition` y `velocityControl`, hay dos o más posiciones guardadas e
incluidas en la patrulla, y una posición predeterminada sigue guardada.

- **Encender:** mueve primero a la primera posición habilitada y luego visita,
  en orden de espacio, solo las posiciones guardadas por HomeKit 4K cuyo
  `includeInPatrol` está activado. Los presets nativos de Camera.UI no se usan
  para el recorrido. El intervalo predeterminado es 15 segundos (5–300).
- **Apagar:** cancela el temporizador, espera la orden de posición en curso,
  envía velocidad cero como STOP y ordena volver a la posición predeterminada.
  Si falta el destino o una capacidad necesaria, deja `patrolEnabled` en OFF e
  informa configuración incompleta; no inventa un destino.
- **Estado compartido:** Camera.UI Admin y MQTT leen/escriben el mismo valor
  persistido. Hay cinco espacios como máximo, con nombre editable e inclusión
  individual en patrulla. Borrar la posición predeterminada deja el retorno sin
  configurar.

La orden de posición confirma que se envió a Camera.UI; el SDK no confirma que
el movimiento físico terminó ni mide la posición final.

## Vista en vivo para definir posiciones PTZ

El usuario requiere ver el video en vivo mientras mueve el joystick y guarda
hasta cinco posiciones y el retorno predeterminado. El Admin actual no cumple
esa parte y no debe considerarse terminado para uso PTZ.

En el contrato instalado Camera.UI SDK 1.4.1, `CameraSource.snapshot()` entrega
un JPEG individual; `CameraDeviceSource` también permite crear una sesión
FMP4. El `JsonSchema` de plugins solo define campos de formulario y formatos
como `image`, pero no un control de video/MSE ni componentes HTML arbitrarios.
Un JPEG actualizado por acción sería una captura, no una vista en vivo. La API
de FMP4 por sí sola no proporciona un lugar para renderizarlo dentro del Admin.

Antes de ofrecer joystick con confirmación visual hay que verificar un
mecanismo de interfaz oficialmente soportado por Camera.UI para mostrar la
vista de la cámara seleccionada junto a los controles. No se abrirá un servidor
o puerto propio ni se modificará Camera.UI para simular soporte. Si el host no
ofrece ese mecanismo, las opciones son una vista Camera.UI nativa en paralelo
con el Admin PTZ, o esperar soporte de UI embebida del host. Hasta resolverlo,
guardar una posición sin preview no satisface el requisito de operación real.
El estado queda registrado como `BLOCKED_BY_CAMERA_UI_ADMIN_SDK`.

## Configuración y temas

El host, puerto, TLS, usuario, contraseña, tema base y prefijo discovery se
configuran en **MQTT / HOME ASSISTANT** dentro del Admin. El prefijo por defecto
es `homeassistant`; el tema base es `homekit4k`. Un host vacío desactiva MQTT.
HomeKit 4K se conecta como cliente a un broker ya existente y no abre ningún
puerto ni instala un broker.

Por entidad, los estados y disponibilidad usan temas bajo
`<baseTopic>/entities/<id>/...`; el switch PTZ de cada cámara usa
`<baseTopic>/<id>/patrol/{state,set}`. Los mensajes de configuración de
Home Assistant son retained. Los comandos retained se ignoran para evitar que
un valor viejo en el broker vuelva a accionar una entidad después de reconectar.
Al desaparecer una entidad registrada, la reconciliación borra su configuración
retained anterior.

La contraseña del broker se guarda en el almacenamiento privado del plugin con
permisos 0600 y no se devuelve al estado público ni se registra. Usa TLS cuando
el broker existente lo requiera y restringe el usuario MQTT a los temas que
HomeKit 4K necesita.

## Verificación pendiente

Antes de dar por terminada la integración se debe probar, en un entorno de
desarrollo autorizado, el descubrimiento y eliminación de entidades en Home
Assistant real, cambios de estado y comandos de luz/sirena, desconexión y
reconexión del broker, disponibilidad y limpieza de retained discovery. Para
PTZ hace falta un dispositivo de laboratorio compatible: comprobar ON, avance
entre posiciones guardadas, STOP, OFF, retorno al predeterminado, error de
configuración incompleta, reload/cleanup y que Home Assistant muestre
exactamente un switch PTZ. No usar la Mac mini M4 ni cámaras de producción para
esas pruebas sin autorización separada.
