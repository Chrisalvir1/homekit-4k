# HOMEKIT 4K v0.6.33

La grabación de cámaras H.264 y H.265/HEVC ahora vuelve a intentarse tras fallos de inicio y sesiones detenidas. Los reintentos usan una espera progresiva de hasta 60 segundos, y las sesiones que dejan de entregar fragmentos durante 30 segundos se cierran antes de reconstruirse.

Camera.UI vuelve a proporcionar sus fuentes actuales y el plugin renueva las direcciones de grabación. Los fallos solicitan un nuevo sondeo de códec y resolución; las consultas incompletas o fallidas ya no detienen la recuperación. Una entrada RTSP inválida se trata como fallo de entrada, sin ocultarlo automáticamente con audio silencioso.

Las peticiones de HomeKit quedan aisladas: cerrar una petición antigua no libera el identificador de una nueva, y un cliente lento no provoca por sí solo reiniciar un grabador funcional. La recuperación respeta la desactivación del usuario, conserva identidad/PIN/emparejamiento y continúa con las demás cámaras si alguna falla al arrancar.

## Verificación y límites

Build, TypeScript y lint verificados localmente. Suite de 310 pruebas en Node 22.23.5, 24.19.0 y 26.13.1: 301 aprobadas, 9 opcionales omitidas y 0 fallos en cada versión. Pasaron además 12 pruebas H.264 y 6 HEVC con FFmpeg real; el análisis de dependencias no detectó vulnerabilidades conocidas. Las pruebas incluyen fallos consecutivos, ausencia de fragmentos, cancelación durante el inicio, reutilización de identificadores HDS, fallos de almacenamiento, cambio de resolución con conservación del emparejamiento y recuperación de HEVC con FFmpeg real.

Las pruebas de medios usan vídeo sintético. No confirman un apagón con las cámaras del usuario ni que Apple guarde el clip en iCloud. AAC-ELD requiere el FFmpeg real de Camera.UI: el ejecutable de Linux usado en esta comprobación no ofrece las mismas opciones nativas.

No es necesario borrar los emparejamientos ni volver a agregar las cámaras para actualizar.
