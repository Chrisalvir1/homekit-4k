# Regresión reportada tras v0.6.33 — restauración de medios

El usuario informa que tras actualizar desaparece audio/detección/grabación de cámaras H264 y fallan las cámaras HEVC/HKSV3 que funcionaban en0.6.32. Los logs disponibles anteriores corresponden a0.6.32; todavía no se dispone del log de arranque/error0.6.33 para atribuir la causa exacta. Las pruebas sintéticas publicadas anteriormente no demostraron compatibilidad con Camera.UI real y no deben presentarse como tal.

## Contención local

Se retiran de los recorridos de medios los cambios de0.6.33: delegadoHDS nuevo, watchdog compartido y cambios de cancelación/ACK, proveedores/validaciones nuevas de fuentes, retirada del fallbackHEVC y sondeos disparados por los fallos de grabación. Se restablecen las funciones publish, scheduleSourceReconcile y reconcileSourceMedia del administrador al contenido exacto0.6.32. Se conservan las mejoras de publicación/reintentos de aprovisionamiento y persistencia de órdenes que no alteran el grafo de medios de una cámara publicada.

Se verificó igualdad byte a byte con v0.6.32 de H264CameraStreamDelegate, LiveRtpSession, AudioRuntime, H264RecordingSession, AudioOnlyFmp4Session, CameraUiHdsRecordingDelegate, LocalRtpDelegate, HapCameraAccessory y DetectionMotion. La función publish que construye fuentes/controladores/accesorio también coincide exactamente.

Esto conserva el anuncio de AAC-ELD cuando el runtime real confirma su codificador, el audioAAC-LC de grabación H264 y los recorridos HEVC originales. La política de negociación H264 no había cambiado directamente en0.6.33: las interrupciones notificadas no se pueden atribuir a un cambio directo de códec sin nueva evidencia.

Los tests exclusivos de las funcionalidades de recuperación retiradas se retiran con ellas; se conservan las pruebas originales de medios y se agrega una comprobación explícita de la oferta AAC-ELD cuando el runtime declara soporte. Se limpió .test-dist antes de repetir la suite porque tsc conservaba artefactos compilados de tests retirados.

La corrección derivada de esta auditoría se prepara como v0.6.34 en docs/audits/REPAIR_AFTER_0.6.33.md y docs/RELEASE_NOTES_0.6.34.md. La confirmación física con Camera.UI e iCloud permanece pendiente. Para restablecer el servicio en una instalación afectada, la referencia es el paquete publicado0.6.32 conservando almacenamiento/emparejamientos. La corrección local aún necesita comprobarse con Camera.UI y con logs posteriores a la actualización.
