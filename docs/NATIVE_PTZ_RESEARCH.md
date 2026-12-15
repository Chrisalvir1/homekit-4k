# CameraControl en HOMEKIT 4K v0.8.4-beta.12

**Estado experimental.** El grafo y los handlers se probaron en un accesorio de laboratorio con el runtime HAP real y un sensor simulado. Queda pendiente la primera prueba con un controlador autorizado. Evitar cualquier afirmación de compatibilidad con Casa antes de demostrar los niveles 3, 4 y 5.

Base verificada el 15 de diciembre de 2026. El tag v0.8.4-beta.11 y la rama feat/v0.8.4-beta.1 apuntaban a 8a84b84bc04c036d2a0477deaab4f7592e547052. La candidata mantiene el runtime 2.3.1-homekit4k.1 sin parches.

## Qué se pudo comprobar

Apple documenta [HMServiceTypeCameraControl](https://developer.apple.com/documentation/homekit/hmservicetypecameracontrol), [HMCameraSettingsControl](https://developer.apple.com/documentation/homekit/hmcamerasettingscontrol) y [targetHorizontalTilt](https://developer.apple.com/documentation/homekit/hmcamerasettingscontrol/targethorizontaltilt). Son interfaces disponibles desde iOS 10. La existencia de estas API no garantiza que Casa dibuje controles. La [referencia histórica de NRCHKB](https://nrchkb.github.io/wiki/service/camera-control/) identifica el servicio 00000111-0000-1000-8000-0026BB765291 con On obligatorio y ángulos y zoom opcionales. No se encontró una clase CameraControl en el runtime ni la entrada 111 en los metadatos actuales. El UUID del servicio procede de la referencia histórica.

En macOS 27.3, compilación 26C62, se leyó el archivo siguiente sin alterar SIP. Los campos ShortUUID, Format, Properties, Units y límites se contrastaron con vendor/hap-nodejs/dist/lib/definitions/CharacteristicDefinitions.js.

```sh
plutil -p /System/Library/PrivateFrameworks/HomeKitDaemon.framework/Resources/plain-metadata.config | grep -A12 -Ei 'horizontal-tilt|vertical-tilt|optical-zoom|digital-zoom|camera-capabilities|camera-global-operating-mode|privacy|00000111|"on" =>'
```

El identificador corto se completa a ocho dígitos hexadecimales y se añade `-0000-1000-8000-0026BB765291`. R y W indican lectura y escritura emparejadas, E indica notificaciones.

| Característica | Hex | Formato | Permisos | Dominio |
|---|---|---|---|---|
| On | 25 | bool | R W E | estado de activación |
| CurrentHorizontalTiltAngle | 6C | int | R E | −90 a 90°, paso 1 |
| TargetHorizontalTiltAngle | 7B | int | R W E | −90 a 90°, paso 1 |
| CurrentVerticalTiltAngle | 6E | int | R E | −90 a 90°, paso 1 |
| TargetVerticalTiltAngle | 7D | int | R W E | −90 a 90°, paso 1 |
| OpticalZoom | 11C | float | R W E | paso 0,1 sin límites globales publicados |
| DigitalZoom | 11D | float | R W E | paso 0,1, omitido |
| Camera Capabilities | 8011 | TLV8 | R | servicio 8010 con Version |

La [presentación de Apple y LG](https://www.apple.com/newsroom/2026/10/introducing-apple-home-collection-a-new-lineup-of-smart-home-accessories/) describe inclinación física ligada a privacidad y consulta de la cámara. Una acción de subir o esconder el objetivo también podría depender del modo de operación. Falta evidencia de la escritura concreta, los requisitos de reconocimiento y la equivalencia con un ángulo arbitrario. No hubo una LG autorizada disponible.

La [guía de compatibilidad HKSV](https://developer-mdn.apple.com/download/files/HomeKit-Secure-Video-Open-Source-Compatibility-Guide.pdf), secciones 3.1, 3.2 y 4.5, y el archivo local identifican 8010/8011 y CameraGlobalOperatingMode 8032. El servicio 8032 exige indicador, HomeKit Camera Active y Streaming Enabled. Night Vision y Manually Disabled figuran como opcionales. Camera Privacy Zones 8020 gestiona zonas. No se identificó Privacy Tilt ni un bit público para habilitarlo. Se dejan intactos TLV, modos y grabación. Para comparar una LG, usar exclusivamente un controlador ya autorizado, registrar UUID, permisos y transiciones en reposo, consulta en directo, botón físico y cierre, y comparar con la prueba de ángulos. Omitir identificadores, tokens y material de emparejamiento.

## Cambios de beta.13

Los pasos de JSON de beta.12 documentan el formato interno. La interfaz nueva recibe cada par por separado, por ejemplo `-30,60` para una inclinación medida con esos extremos. El SDK proporciona coordenadas normalizadas, sin equivalencia física universal. Verifica el movimiento real antes de confirmar. El formulario asocia la calibración al sensor seleccionado y conserva los ajustes anteriores si se cancela. Consulta Diagnóstico PTZ y el registro PTZ_DISCOVERY antes de intentar activar CameraControl.

## Integración y límites del proveedor

Revisar [PTZ de Camera.UI](https://docs.cameraui.com/sensors/ptz) y la [integración de Home Assistant](https://docs.cameraui.com/home-assistant/integration). El contrato local de @camera.ui/sdk 1.5.5 declara SensorType.PTZ, valor ptz, proveedor único en assignments.ptz con id y sensorId opcional. CameraUiAdapter entrega los sensores de la cámara y reconcilia asignaciones, conexión y capacidades. Se rechazan coincidencias ambiguas. El SDK inicia position en cero y puede reflejar un destino mediante setPosition. Antes de habilitar, comprobar que el proveedor informa telemetría física independiente y moving. La marca feedback es una declaración del operador. El plugin no puede autenticar físicamente esa telemetría.

CameraAccessoryManager conserva findPtz, requirePtz, ptzInfo, setPtzEnabled y setPtzPatrolEnabled. Comparte sendPosition con moveToSavedPosition. movePtzRelative, jogPtz y stopPtz siguen disponibles por sus rutas existentes. MQTT conserva el patrullaje. El overlay nunca inicia velocidad continua. Las órdenes de velocidad existentes tienen un límite de espera y una parada a cero. Sin conexión física no se puede garantizar que llegue una parada.

La opción se guarda por cámara en AccessoryConfigStore junto a PTZ. FeatureFlagStore permite herencia global y rechaza claves desconocidas en beta.11, por lo que no se añade una clave global. El módulo NativePtzService agrega un único servicio con subtype hk4k-native-ptz. On refleja la inversa de CameraDevice.disabled. Las escrituras que lo cambiarían se rechazan porque el SDK expone ese estado para lectura. Esta restricción podría afectar al reconocimiento del servicio. No se usa On para iniciar o detener grabaciones.

1. En Camera.UI comprueba el proveedor y habilita «Habilitar comandos PTZ» en la administración del plugin. Desactiva el patrullaje y el seguimiento automático para la prueba. Mantén el área de movimiento despejada.
2. Usa primero Camera.UI para medir extremos y punto medio y verificar que el motor publica su posición cuando se mueve por otra vía. Si carece de telemetría fiable, deja la opción apagada. Los proveedores relativos o de velocidad solos no generan controles absolutos.
3. En la cámara, copia el identificador mostrado en Calibración PTZ. Guarda un JSON como el siguiente sustituyendo cada dato por mediciones reales. Guardar la calibración desactiva el servicio. Activa después **Native Apple Home PTZ (Experimental)**.

```json
{"sensorId":"ID_REAL","feedback":true,"tilt":[-30,60]}
```

4. Para añadir pan usa por ejemplo `"pan":[-80,80]`. Para una óptica real con relación lineal comprobada se puede añadir `"zoom":[1,4],"optical":true`. Cada par representa los extremos normalizados −1 y +1 de ángulos o 0 y 1 de zoom. Se admite inversión. La interpolación es lineal. No uses rangos recortados para un motor que excede ±90° ni ajustes lineales si el centro físico no coincide. Los ejes omitidos se conservan desde el último valor leído.
5. Enviar cambios pequeños separados y una ráfaga. La ventana de combinación es de 150 ms y el plazo del lote de 3,5 s. Se exige observar movimiento, evento de posición, parada y valor objetivo con la precisión HAP. Un eco aislado no confirma. Tras un fallo se exige nueva telemetría en reposo. Un motor lento puede agotar el plazo. La desconexión transitoria conserva el accesorio y las lecturas fallan mientras falta el proveedor.
6. Para revertir, apaga la opción, comprueba el servicio retirado y restaura, si hace falta, el paquete beta.11 conservando el mismo almacenamiento. No desvincules ni regeneres el QR. El runtime procesa addService y removeService mediante enqueueConfigurationUpdate, IdentifierCache y el número de configuración habitual.

## Evidencia reproducible

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test:coverage
pnpm bundle:camera-ui
pnpm smoke:bundle
```

Para activar las pruebas multimedia usa HK4K_FFMPEG y HOMEKIT4K_H264_FFMPEG con la ruta al binario y HK4K_RECORDING_FIXTURE con un MP4 HEVC/AAC de prueba. También se ejecutaron scripts/media-lab/test-fixture-determinism.mjs y test-controlled-transcode.mjs con FFmpeg real. El último es un control de laboratorio independiente.

| Nivel | Evidencia y comprobación pendiente |
|---|---|
| 1 | Grafo local, IID y lectura HAP comprobados en laboratorio. Confirmar anuncio en red en una cámara real. |
| 2 | Pendiente. Enumerar 111 y leer 6E con un controlador HomeKit autorizado que ya pertenezca a la casa. |
| 3 | Pendiente. Abrir directo y ajustes en iOS y macOS 27.3 con central tvOS 27.3. Documentar si aparece control, plataforma y versión. |
| 4 | Pendiente. Correlacionar un gesto en Casa con HAP_PTZ_WRITE, eje e IID. Aislar otros controladores. |
| 5 | Pendiente. Verificar visualmente el desplazamiento y comparar el ángulo medido con la posición informada. |
| 6 | Parcial. Pruebas automatizadas de perfiles H.264 y HEVC y simulación de actualización, reinicio, desactivación y rollback con persistencia HAP real aislada. Pendientes hardware, audio bidireccional, reproducción HKSV y rollback de paquetes instalados. |

Seguir PTZ_PROVIDER_DETECTED, HAP_PTZ_SERVICE_PUBLISHED con IID, HAP_PTZ_READ, HAP_PTZ_WRITE, PTZ_COMMAND_DISPATCHED y PTZ_POSITION_CONFIRMED. Registrar PTZ_COMMAND_FAILED y latencia. APPLE_HOME_NATIVE_UI_UNVERIFIED recuerda que un servicio visible por HAP no prueba presencia en Casa. Si se ignora 111, conservar el resultado por versión y comparar la LG autorizada antes de ensayar otro mecanismo.

Para la prueba nocturna, repetir el mismo recorrido con luz e infrarrojo, guardar registros justo después de cada serie y comparar segmentos del detector, movimiento, HDS, fragmentos, decisión del hub y clip reproducible. clip-uploaded se aplica a CMAF. La rotación de logs impidió comparar HDS nocturno completo. Los registros de origen mostraron variación entre cámaras y cortes periódicos también diurnos. Se mantienen las rutas de video de beta.11.
