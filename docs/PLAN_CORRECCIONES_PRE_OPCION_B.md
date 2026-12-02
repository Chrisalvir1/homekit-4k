# Plan de Correcciones y Auditoría de Grabación y Detección (Previo a Opción B)

**Fecha de auditoría:** 2026-11-25  
**Entorno auditado:** Mac mini `192.168.110.62` (`HOMEKIT 4K v0.7.2` sobre `camera.ui.app`) + código fuente local del plugin.

---

## 1. Preservación garantizada de grabaciones existentes en Apple HomeKit

Las actualizaciones del plugin **no borran ni reinician el historial de grabaciones HKSV en iCloud / Apple Home** siempre que se mantenga el almacenamiento persistente de `HOMEKIT 4K`:

- **Identidad HAP fija:** `IdentityStore` (`identity/identities.json`) conserva `accessoryId`, PIN y `username` MAC por cámara (`AccessoryInfo.<MAC>.json`).
- **Servicios y características reservados:** `HapCameraAccessory` llama `accessory.disableUnusedIDPurge()` para no purgar IIDs entre actualizaciones.
- **Protección de controlador emparejado (`paired`):**
  - `enable()` bloquea cambios automáticos o accidentales entre `CLASSIC_H264` y `HKSV3_LOCAL_HEVC` si la cámara ya está emparejada (`paired-controller-switch-blocked`).
  - `reconcileSourceMedia()` difiere cambios de modo en cámaras emparejadas (`paired-source-mode-change-deferred`).
  - `publish()` bloquea `recordingResolution` desde disco una vez emparejada para que no cambie el perfil HKSV negociado con Apple Home.
- **Regla operativa al actualizar:** nunca ejecutar desvincular ni borrar `volume/plugins/storage/@chrisalvir1/camera-ui-homekit-4k/{accessories,identity,hap}`.

---

## 2. Correcciones aplicadas en `HOMEKIT 4K` para la próxima actualización (antes de Opción B)

### 2.1 Arranque y reconexión tras corte de luz o reinicio

**Problema observado en el apagón del 2026-11-25 (`18:44:51`):**
- La Mac mini arrancó antes que algunas cámaras (`VIMTAG COCHERA` tardó ~44 minutos en responder por RTSP y `RING BODEGA` falló 2 veces al inicio).
- `CameraAccessoryManager.ts` sobrescribía `exportEnabled: false` en disco al fallar el probe inicial y rechazaba publicar el accesorio HAP/mDNS hasta recibir un probe `AVAILABLE` en vivo. Además `start()` arrancaba las 16 cámaras en serie.
- Si `camera.ui` se reiniciaba mientras alguna cámara seguía con `exportEnabled: false`, `cameraAvailable()` dejaba de reintentar en arranques posteriores.

**Correcciones aplicadas en código (`CameraAccessoryManager.ts`):**
1. **`start()` con concurrencia acotada (`2` workers):** evita que cámaras lentas o sin red bloqueen a las demás al inicio, respetando el límite máximo de 2 probes simultáneos de `CameraUiAdapter`.
2. **No corromper `exportEnabled: false` ante fallos transitorios:** ni `enable()` ni `reconcileSourceMedia()` apagan `exportEnabled` cuando falla el probe o la publicación de una cámara ya habilitada o emparejada (`!exportStoppedByUser`).
3. **Auto-reparación al arrancar (`cameraAvailable`):** si una cámara ya está emparejada y no fue detenida manualmente (`!exportStoppedByUser`), restaura `exportEnabled: true` e intenta publicar incluso si una versión anterior dejó `exportEnabled: false`.
4. **Publicación inmediata con perfil verificado persistido (`persistedSecureVideoProfile` / H.264):** si una cámara **ya emparejada** tiene `sourceId`, `videoMode` y `recordingResolution` verificados en disco, pero su stream RTSP aún está arrancando tras un corte de luz, publica el servidor HAP/HomeKit de inmediato y agenda `reconcileSourceMedia()` cada `30 s` (`pendingMediaConfirmation`) hasta confirmar el stream en vivo.
5. **Bloqueo estricto de `videoMode` en `publish()` para cámaras emparejadas:** si la cámara ya está emparejada en HomeKit (`currentlyPaired && config.videoMode`), `publish()` conserva intacto su `videoMode` guardado y jamás permite que una declaración `H264` del plugin origen (por ejemplo Ring) antes de completar el probe lo sobrescriba de `HKSV3_LOCAL_HEVC` a `CLASSIC_H264`.

### 2.2 Por qué "a veces sí graba y a veces no" (eventos continuos bloqueando nuevos clips HKSV)

**Problema real detectado en los logs del Mac mini (`ControllerStorage` + Frame Worker):**
- **Las 15 cámaras emparejadas tienen HKSV activo en HomeKit** (`recordingActive: true`, `recordingAudioActive: true` en todos los `ControllerStorage.*.json`).
- Sin embargo, en **10 de las 15 cámaras** (`VIMTAG GYM`, `VIMTAG RECAMARA`, `SALA-VIMTAG`, `WYZE PATIO TRASERO`, `Tapo C120`, `EZVIZ PATIO TRASERO`, `Nooie IPC100D`, `Tapo C402`, `JARDIN-VIMTAG`, `VIMTAG COCHERA`), `Camera.UI` mantiene **un solo evento abierto durante horas** (`starts=1`, `segs=6281..10400`) porque `detectionSettings.object.suppressStatic` está en `false`.
- Al eliminarse el límite de episodio en `0b448ba`, `HOMEKIT 4K` dejaba `MotionDetected = true` **congelado de forma permanente** (`motion-state=0` en todo el log de `VIMTAG RECAMARA`, `SALA-VIMTAG`, `WYZE PATIO TRASERO`, `Tapo C120`).
- Cuando un clip HKSV alcanza el límite de Apple (~3 minutos), Apple Home **no inicia otro clip** mientras `MotionDetected` no haga una transición limpia `false -> true`.

**Corrección aplicada en código (`CameraAccessoryManager.ts`):**
- **`motionRefreshTimer` (185 s) + `motionRearmTimer` (1.5 s):** si `MotionDetected` permanece activo de forma continua más de `185 s` (3 min 5 s), el plugin emite un pulso breve `MotionDetected = false` de `1.5 s` y vuelve automáticamente a `true` mientras siga existiendo actividad en `activeMotionEvents` o el sensor de movimiento siga activo, **sin descartar IDs de `Camera.UI` ni cortar eventos cortos** (`16 s` / `90 s`).

---

## 3. Auditoría en vivo de las 15 cámaras (Mac mini `192.168.110.62`) — Grabación y Detección Día/Noche

### 3.1 Estado de `HOMEKIT 4K` y `ControllerStorage`
- Todas las **15 cámaras activas** están emparejadas (`paired: true`), resuelven en mDNS `_hap._tcp` y tienen `recordingActive: true` y `recordingAudioActive: true` en `ControllerStorage`.
- *(Nota: `5199854c` `TAPO C402 - HomeKit 4K F3A2` es un registro huérfano sin emparejar y sin cámara activa en `camera.ui`; la cámara Tapo C402 real y emparejada es `5b61c0dc` `A13A`.)*
- *(Nota: `COCINA RING - HomeKit 4K 4B71 (2)` tiene el sufijo `(2)` por colisión mDNS residual en el puerto antiguo `51474` vs el activo `51576`, pero sus HomePods están conectados correctamente en `51576`.)*

### 3.2 Fallos intermitentes observados en cámaras Ring (P2P) y en `VIMTAG OFICINA`
1. **`VIMTAG OFICINA` (`c0abed4c`) — CRÍTICO (0 detecciones de objeto):**
   - Tenía `starts=3171, segs=0` y **0 eventos `visual-event`**.
   - Motivo verificado en `database/data.mdb`: en `assignments`, `object` y `face` están asignados a **`@camera.ui/camera-ui-onvif`** en vez de **`@camera.ui/camera-ui-coreml`**, y además tiene `frameWorkerSettings.mainStreamAnalysis: false`.
   - **Acción:** cambiar `assignments.object` (y `face` si se usa) a **`@camera.ui/camera-ui-coreml`** y activar `mainStreamAnalysis: true`.
2. **Cámaras Ring (`RING LAVANDERIA` `5019a1a4`, `COCINA RING` `f9922b88`, `RING BODEGA` `b78626ee`):**
   - Sufren cortes frecuentes de sesión P2P (`Buffered source disconnected`), provocando fallos HKSV cuando el stream se duerme o tarda en entregar el primer segmento (`H264 HKSV produced no media for 30 seconds` en `5019a1a4` y `f9922b88`; `fragment-timeout` 45 s / `Init segment timeout` en `b78626ee`).
   - En la madrugada (`00:00–06:00`), la mayoría de eventos Ring quedaron con `segments=0` (solo `motion`, sin clasificación `CoreML` en la noche).
   - **Acción pendiente para Ring P2P:** evaluar reducir el watchdog de stream sin salida cuando `emittedFragments === 0` o reintentar conexión directa con menor espera en `CameraUiHdsRecordingDelegate` / `H264RecordingSession` para recuperar clips cortos tras cortes P2P.

### 3.3 Por qué de noche detecta menos (y cómo dejar súper sensible `person`, `animal`, `vehicle`)

En `Camera.UI` (`data.mdb` + `camera-ui-opencv/store.cui` + `camera-ui-coreml/store.cui`), el pipeline funciona en **cascada (`cascadeDetection: true`)**: primero **OpenCV Motion** debe detectar píxeles en movimiento para despertar a **CoreML Object**.

**Lo observado actualmente en el Mac mini:**
1. **`OpenCV@1.2.8` (`store.cui`):**
   - Solo **2 cámaras** (`JARDIN-VIMTAG` `ec59e0f9` y `VIMTAG COCHERA` `c5a7c546`) tienen sensibilidad alta nocturna:
     `background_substraction_area: 10`, `background_substraction_var_threshold: 4`, `background_substraction_learning_rate: 0.9`.
   - Las **otras 13 cámaras** están en valores duros de fábrica:
     `background_substraction_area: 350`, `background_substraction_var_threshold: 18`.
   - Con visión nocturna infrarroja (blanco y negro, bajo contraste), una persona o animal a media distancia no alcanza `area: 350` con `var_threshold: 18` → OpenCV no dispara → `CoreML` **no analiza el cuadro** de noche.
2. **Zonas de movimiento (`zones.motion`) vacías en 4 cámaras:**
   - `Tapo C402` (`5b61c0dc`), `RING BODEGA` (`b78626ee`), `EZVIZ VISITA` (`c39aa73d`) y `Nooie IPC100D` (`ee06ecea`) tienen `zones.motion: []` (mientras las demás tienen `"Full Screen"`).
3. **`mainStreamAnalysis: false` en 3 cámaras:**
   - `VIMTAG GYM` (`25237d2a`), `RING BODEGA` (`b78626ee`) y `VIMTAG OFICINA` (`c0abed4c`) analizan solo el substream `640x360`, que de noche con ruido IR degrada muchísimo la detección de personas/animales.
4. **Umbrales de confianza en `CoreML` (`detectionSettings.object.confidences`):**
   - Actualmente todas tienen `person: 0.3, vehicle: 0.3, animal: 0.3` con modelo `default` (`yolo-v9-t-320-seg` Tiny). En IR nocturno, detecciones válidas suelen caer entre `0.18` y `0.28` (como refleja la hora `25.11.2026 01h` con `starts=81, segs_with_det=0`).

**Ajustes recomendados en `Camera.UI` (para aplicar sin borrar HomeKit):**
- **En todas las 15 cámaras — `OpenCV Motion`:** bajar a `background_substraction_area: 10–25` y `background_substraction_var_threshold: 4–8` (igualando la sensibilidad probada de `JARDIN-VIMTAG` y `VIMTAG COCHERA`), y asegurar `zones.motion = Full Screen` en las 4 cámaras con zona vacía.
- **En `Frame Worker`:** activar `mainStreamAnalysis: true` en `VIMTAG GYM`, `RING BODEGA` y `VIMTAG OFICINA` (tras reasignar `VIMTAG OFICINA` a `CoreML`).
- **En `CoreML Object`:** bajar `confidences` a `{"person": 0.20, "vehicle": 0.22, "animal": 0.18}` y probar `yolo-v9-s-320` en cámaras exteriores nocturnas clave (`VIMTAG COCHERA`, `JARDIN-VIMTAG`, `RING BODEGA`, `EZVIZ VISITA`, `EZVIZ PATIO TRASERO`, `WYZE PATIO TRASERO`).
- **Mantener `suppressStatic: false`** solo si ya incluye el pulso de refresco `motionRefreshTimer` (`HOMEKIT 4K` v0.7.3+) para que el objeto estático no congele HomeKit; o activar `suppressStatic: true` en cámaras con carro estacionado fijo si se quiere evitar ruido continuo cuando no hay movimiento real.

---

## 4. Ajustes aplicados en vivo en el Mac mini (`192.168.110.62`) y orden antes de Opción B

**Aplicado en el Mac mini (2026-11-25, con respaldo previo en `~/hk4k_backup_20261125` y manteniendo intactos `hap/`, `identity/` y `accessories/`):**
1. **`HOMEKIT 4K` actualizado localmente en el Mac mini** con el build verificado de las correcciones post-apagón + `motionRefreshTimer` (`185 s` / `1.5 s`).
2. **Reasignación de `VIMTAG OFICINA` (`c0abed4c`):** `assignments.object` y `assignments.face` cambiados de ONVIF a **`@camera.ui/camera-ui-coreml`**, más `mainStreamAnalysis: true` y decodificación `videotoolbox`.
3. **Sensibilidad OpenCV día/noche uniforme (`camera-ui-opencv/volume/store.cui`):** los 17 sensores quedaron con `motion_detector: "Background Substraction"`, `background_substraction_area: 10`, `background_substraction_var_threshold: 4`, `background_substraction_learning_rate: 0.9`, `default_area: 20`, `default_threshold: 18`, `default_blur: 5`.
4. **Cobertura completa en `Camera.UI` (`database/data.mdb`):**
   - `frameWorkerSettings.mainStreamAnalysis: true` en las 15 cámaras activas (incluyendo `VIMTAG GYM`, `RING BODEGA` y `VIMTAG OFICINA`).
   - `zones.motion` en `Full Screen` en las 15 cámaras (rellenando las 4 que estaban vacías: `Tapo C402`, `RING BODEGA`, `EZVIZ VISITA`, `Nooie IPC100D`).
   - `detectionSettings.object.confidences` ajustado a `{"person": 0.18, "vehicle": 0.20, "animal": 0.18}` en las 15 cámaras activas.

**Cuando indiques lanzar la próxima actualización:**
1. Se incluirá todo el código verificado de `HOMEKIT 4K` (reconexión post-apagón + refresco de episodios continuos en `MotionDetected` + documentación/changelog) junto con **Opción B** (`scripts/build-vendored-hap.mjs`, bundle de `1.80 MB`).
2. Las configuraciones locales en `Camera.UI` / `OpenCV` / `CoreML` y los emparejamientos/grabaciones de HomeKit permanecerán intactos en el Mac mini al actualizar.
