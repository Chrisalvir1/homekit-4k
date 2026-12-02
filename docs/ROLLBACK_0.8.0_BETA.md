# Reversión de HomeKit 4K 0.8.0-beta.1

La candidata debe probarse primero en una sola cámara de laboratorio. El host y el runtime de producción requieren autorización separada.

1. Registrar la versión instalada, el hash del paquete y las huellas de las identidades y emparejamientos en el host autorizado. Confirmar en Casa que un clip anterior se reproduce.
2. Con el plugin detenido, guardar una copia protegida y verificable del paquete instalado y de su estado. El estado reside en `volume/plugins/storage/@chrisalvir1/camera-ui-homekit-4k`. Mantener esa ruta activa intacta al actualizar. No registrar claves ni tokens en los informes.
3. Si falla la beta, detener el plugin y reinstalar el paquete anterior desde la copia verificada. Mantener el mismo identificador de plugin y la misma carpeta persistente. Retirar `HOMEKIT4K_DTLS13_CAMERA_ID` del entorno del proceso si se usó para la prueba.
4. Arrancar el plugin y comparar UUID, AID, IID, identificadores HAP y huellas de emparejamiento. Verificar directo, audio, Talk y un clip previo en Casa. Investigar diferencias antes de restaurar el estado. Nunca eliminar y volver a añadir el accesorio como parte del rollback.
5. Restaurar la copia persistente solo si se comprueba corrupción y hay autorización. La copia local corresponde al estado del plugin. La disponibilidad del historial de iCloud se verifica por reproducción en Casa.

No hay migración de esquema nueva en la fase Werift. La compatibilidad física de lectura y escritura hacia atrás sigue pendiente de la prueba autorizada.
