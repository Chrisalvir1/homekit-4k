# HomeKit 4K v0.7.1

Registro de la sesión del 24 de noviembre de 2026. Horas de Costa Rica.

## Base y parches

- **v0.7.0** (`8cbc64b`). Publicada como `latest`. Incluye ajustes de geometría H.264 para Ring, marcas de tiempo por clip, reapertura de fuentes tras fallos de entrada o sondeo, respaldo de entrada HEVC administrada y correcciones en la ruta de audio de Vimtag Jardín.
- **Entrada de medios** (`9e9c851`). Vimtag Jardín pasó a usar una sola entrada para vídeo y audio de grabación. La espera de RTSP H.264 pasó de 10 a 20 segundos.
- **Duración de eventos** (`5eef5a2`, `d2bcaea`, `0b448ba`). Primero se filtraron reactivaciones de eventos caducados y se reajustó el plazo para detecciones tardías. El cambio vigente quitó el límite de 45 segundos y su pausa. El plugin mantiene el evento mientras haya un sensor de movimiento activo o una detección visual activa. Al terminar, añade cuatro segundos de margen y cancela el cierre si vuelve el movimiento a tiempo.
- **Vídeo previo** (`77f4cdb`). El búfer conserva los fragmentos por antigüedad real dentro de la ventana negociada, incluso cuando llegan fragmentos más cortos de lo previsto. Conserva el tope de 64 MiB.
- **Confirmación de HomeKit** (`e90c311`, `82fe59b`). El plugin acepta la confirmación de la misma sesión tras enviar el final. Admite que la central omita `endOfStream` y sigue descartando una confirmación prematura o con el campo explícitamente falso.
- **Identidad** (`20b16ee`). El plugin reserva los identificadores HAP de servicios y características y difiere el cambio automático de controlador H.264/HEVC en accesorios emparejados.

- **Passthrough de Ring H.264** (`c314b70`). Si la fuente coincide con los 1920×1080 negociados para grabación, el plugin copia el vídeo. Si las dimensiones difieren, conserva la normalización existente para mantener las capacidades publicadas. La decisión se limita al vídeo de grabación H.264.

Los parches posteriores a v0.7.0 se trabajaron en `fix/hksv-recovery-v061` y se aplicaron al Mac mini sin una nueva publicación en npm. [Historial de la rama](https://github.com/Chrisalvir1/homekit-4k/commits/fix/hksv-recovery-v061/)

## Ajustes en Camera.UI

- **15 cámaras.** Verificados el análisis de movimiento en resolución alta, el umbral de 30 % para personas, vehículos y animales y la supresión estática desactivada. Se conservaron los ajustes de grabación existentes.
- **Tapo C402.** Verificados el análisis desde la fuente principal y el encuadre completo sin exclusiones configuradas. En el sensor OpenCV, con sustracción de fondo, el área mínima bajó de 350 a 10 píxeles y el umbral de 18 a 4. Solo se modificó este sensor. El cambio permite considerar movimientos más pequeños y puede incluir más sombras o vegetación. El respaldo previo quedó en `/tmp/hk-c402-opencv-before.json`.

- **Vimtag Jardín y Cochera.** Verificados los mismos mínimos de OpenCV en sustracción de fondo, área de 10 píxeles y umbral de 4. Se confirmó el análisis de movimiento alto, el 30 % para personas, vehículos y animales y la supresión estática desactivada. El timeout de movimiento sigue en 30 segundos en ambas.

## Motion Timeout de la Tapo C402

Con el valor **30**, Camera.UI mantiene activo el evento de movimiento hasta que pasen **30 segundos desde el último disparo**. Cada detección nueva reinicia la espera. Si el último disparo ocurre a las 11:45:00 y no hay otro, el evento de movimiento puede cerrarse a las 11:45:30. La interfaz admite un mínimo de **10 segundos**.

Este ajuste controla cuánto tarda en finalizar el movimiento de Camera.UI. El plugin añade su margen de cuatro segundos cuando ya cesaron las señales de movimiento y los eventos visuales. La central de Casa decide qué parte queda en el clip. Subir este valor prolonga la espera tras el último disparo; el alcance se ajusta con los parámetros del detector. El usuario subió el valor de 30 a 60 segundos. Camera.UI confirmó el valor de 60 segundos.

## Verificación y pendientes

- En Casa se reprodujo el clip de la Tapo C402 de las **11:11:27 a. m.** y se vieron clips de antes y después del ajuste. Un vencimiento del temporizador de confirmación del plugin puede coexistir con un clip guardado.
- Tras el cambio de duración, se verificaron los **15 emparejamientos** mediante huellas y la C402 volvió a enviar vídeo. Pasaron **322 pruebas**, con nueve omitidas. La prueba de estado de movimiento superó 90 segundos.
- Queda por verificar en Casa un evento prolongado real y el alcance de la C402 con pasos a distancia conocida. En Ring Lavandería se registraron pausas de 30 segundos sin vídeo e intentos fallidos de reabrir la entrada. La precisión de clasificación y la reproducción se verifican con eventos reales por cámara.


## Auditoría de Ring y Go2RTC

| Cámara | Salida de Go2RTC comprobada |
|---|---|
| Ring Cocina y Ring Lavandería | H.264 a 640×360 en muestras repetidas |
| EZVIZ Patio Trasero, EZVIZ Visita y Wyze Patio Trasero | H.264 a 1920×1080 |
| Ring Bodega | Resolución variable entre muestras. La última fue HEVC a 1920×1080 |

En Cocina y Lavandería, el productor de vídeo es Ring WebRTC. El proceso FFmpeg auxiliar convierte audio PCMA, Opus y AAC. El cliente Ring de Go2RTC no expone un selector de resolución. Sigue pendiente comparar con el directo oficial de Ring para identificar por qué esas sesiones entregan 360p. La mejora de passthrough no recupera detalle de 1080p en esas dos fuentes.

## Verificación nocturna

Antes del ajuste final de sensibilidad, la C402 registró personas y vehículos de madrugada y Vimtag Cochera registró personas. En los registros nocturnos disponibles de Jardín no aparecieron inicios de detección. Queda pendiente verificar por cámara la detección nocturna a distancias conocidas y la reproducción del evento correspondiente en Casa.

## Preparación de la publicación

- Base publicada: `8cbc64b` (v0.7.0). Última revisión de la rama de trabajo al preparar este documento: `c314b70`. El rango incluye nueve commits posteriores a v0.7.0.
- Construir el paquete completo desde una sola revisión de la rama. Debe incluir tanto el código de HomeKit 4K como el runtime HAP con los cambios de confirmación HDS. En el Mac mini se aplicaron en etapas.
- Mantener los ajustes de sensibilidad y timeout como configuración local de Camera.UI. La publicación del plugin por sí sola no aplica esos valores a otras instalaciones.
- El último paquete de prueba aprobó la verificación de arranque y 322 pruebas, con nueve omitidas. Antes de publicar, repetir las pruebas sobre el artefacto que se vaya a distribuir. Verificar directo, audio y talk, clips nuevos y anteriores, y comparar los emparejamientos antes y después de instalarlo.
- En el despliegue de `c314b70` se verificaron los 15 emparejamientos y se confirmó que Casa seguía mostrando clips de Ring Cocina anteriores al reinicio. Quedan pendientes las verificaciones de clips por cámara, alcance nocturno y Ring 1080p nativo en Cocina y Lavandería. La ruta HEVC queda fuera de los cambios de calidad.
- La automatización de GitHub publica el tag, el Release y el paquete npm de v0.7.1.
