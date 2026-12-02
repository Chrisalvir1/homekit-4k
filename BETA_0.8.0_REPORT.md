# HomeKit 4K 0.8.0-beta.1

**Fecha** 2 de diciembre de 2026, Costa Rica. Preparada para el canal beta. Validación física pendiente. Rama `feat/v0.8.0-beta.1` en `/tmp/homekit-beta-080`. Se verificó que GitHub `main` y `v0.7.2` apuntan a `a89848e5537a0437613af9a44ae3d16ffbbefa3c`. Se copiaron las mejoras de Antigravity a un commit de base local separado, `792280d`, sin modificar el checkout de origen. El commit de código y paquete de la beta es `a21eb39`.

## Cambios frente a v0.7.2

- `src/accessories/CameraAccessoryManager.ts`, `src/mqtt/MqttPtzBridge.ts`, `src/vimtag/VimtagLights.ts` incorporan descubrimiento de luces, sincronización de comandos y reintentos Vimtag. Las luces se publican aunque se limite MQTT a alertas de altavoz.
- `src/recording/CameraUiHdsRecordingDelegate.ts` reintenta recuperar audio real tras el respaldo silencioso, respetando instalaciones con un envío HKSV activo. `src/hksv3/LocalRtpDelegate.ts` recupera audio mediante la entrada principal cuando falla la secundaria, y separa fallos de audio y vídeo.
- `src/h264/LiveRtpSession.ts`, `src/h264/H264CameraStreamDelegate.ts`, `src/hksv3/LocalRtpDelegate.ts` y `src/hksv3/WebRtcSecureVideoSession.ts` heredan Talk Vimtag bajo demanda de la base local. Se acompaña de pruebas de accesorios, HDS, RTP y MQTT y del filtro de activos de empaquetado en `scripts/build-vendored-hap.mjs`.
- `package.json` y `pnpm-lock.yaml` fijan Werift 0.29.2. El diff del lockfile de esta migración solo cambia la versión e integridad de Werift. MQTT, SDK, CLI, DES y demás dependencias conservan sus versiones de base. La corrección transitiva de `mqtt → ws` sigue siendo un cambio separado.
- `src/hksv3/WebRtcSecureVideoSession.ts:125`, `src/hksv3/HapWebRtcDelegate.ts:31,45` y `src/accessories/CameraAccessoryManager.ts:1126` habilitan preferencia por 1.3 solo si `HOMEKIT4K_DTLS13_CAMERA_ID` coincide con el ID Camera.UI de la cámara de laboratorio. Sin esa variable se ofrece 1.2. Con ella, se ofrecen 1.3 y 1.2 en ese orden. El ajuste vive en el entorno del proceso. SPED y WARP siguen desactivados.
- `tests/hksv3-webrtc.test.ts:80` realiza tres negociaciones reales entre peers Werift, instala una clave de recepción SFrame y comprueba la entrega del RTP descifrado a `sendAudioPacket` de un backchannel Camera.UI simulado. Comprueba arranque y cierre de la fuente una vez por sesión. La prueba no emula el relé Apple con SSRC/PT fuera del SDP ni el altavoz físico Vimtag.

Para obtener el diff completo, usar `git diff a89848e..a21eb39`. Para separar exclusivamente la migración, usar `git diff 792280d..a21eb39`.

## Werift, RTP y DTLS temprano

En 0.26.0, `peerConnection.js` llama a `routeRtp(rtp)`. En 0.29.2 pasa también el transporte DTLS y el enrutador usa ese contexto para aprender o descartar SSRC. El plugin conserva su suscripción a `onTrack`, SFrame, PT negociados y códecs. El loopback demuestra RTP con el SSRC/PT negociado y deja pendiente el caso real de Apple y el reingreso tras una interrupción ICE.

Se retiró el hook local `replayEarlyDtls` al migrar. El hook antiguo guardaba únicamente buffers y los reinyectaba llamando al socket interno sin dirección ni generación. `lib/webrtc/src/transport/dtls-ice-transport.js` de 0.29.2 comprueba el par ICE autenticado y entrega `onData(bytes, source, { rxGeneration })`. `lib/dtls/src/socket.js` descarta generaciones ausentes u obsoletas cuando existe proveedor de generación. La ruta nativa conserva ese contexto. Su cola de medios tempranos y su tratamiento DTLS son distintos. La negociación local funciona con la ruta nativa. Una prueba dedicada con pérdida, reordenamiento y un ClientHello adelantado sigue pendiente.

La política de cierre ante `disconnected`, `failed` y `closed` conserva el comportamiento anterior. La campaña valida cierre normal, incluido el de las tres sesiones añadidas. No se midieron fugas bajo carga prolongada ni reconexión ICE transitoria con Casa. [Fuentes de Werift](https://github.com/shinyoshiaki/werift-webrtc/tree/7556adc12bd859cdeed38cad63e53e06a6642b00)

## Identidad y reversión

La migración no modifica el vendor HAP, `RecordingManagement`, `IdentityStore`, `AccessoryConfigStore`, modos de vídeo ni resolución base. La base heredada incorpora recuperación usando el perfil persistido de cámaras emparejadas. Falta comprobar la persistencia y lectura/escritura de ida y vuelta con datos reales autorizados. [Procedimiento de rollback](docs/ROLLBACK_0.8.0_BETA.md)

## Validación física antes de distribuir

Usar una cámara independiente ya emparejada en un host de laboratorio autorizado. Registrar huellas de emparejamiento, UUID/AID/IID, resolución de grabación y un clip previo reproducible.

- Instalar la beta con DTLS 1.2 y verificar directo local y remoto desde iPhone en 4G/5G, clip nuevo con audio, reproducción del clip previo y Talk local y remoto.
- Repetir con la preferencia por DTLS 1.3 habilitada solo para esa cámara. Confirmar el resultado de negociación en el Home Hub y repetir las comprobaciones después de reiniciar.
- En la cámara aplicable, verificar altavoz MQTT, flash y sincronización de luz desde Home Assistant y Casa. Repetir tras una pérdida de red controlada en laboratorio.
- Repetir la comparación de identidades y clips, y ensayar la reversión al paquete anterior. Documentar reproducción, señal audible y resultado por ruta antes de ampliar el despliegue.

**Estado** validación física pendiente. La campaña no accedió al Mac mini de producción ni a iCloud.

## Resultados ejecutados

| Etapa | Runtime | Werift | npm run check | Media | Determinismo | Bundle | Smoke |
|---|---|---|---|---|---|---|---|
| Base local heredada | Node 24.22.3 | 0.26.0 | 347 aprobadas, 3 omitidas | 0 | 0 | 0 | 0 |
| Runtime aislado | Node 26.14.0 LTS | 0.26.0 | 347 aprobadas, 3 omitidas | 0 | 0 | 0 | 0 |
| Cambio de dependencia | Node 26.14.0 LTS | 0.29.2 | 347 aprobadas, 3 omitidas | 0 | 0 | 0 | 0 |
| Beta final | Node 26.14.0 LTS | 0.29.2 | **353 aprobadas, 0 fallidas, 0 omitidas** | 0 | 0 | 0 | 0 |

0 indica salida exitosa. La base y la beta se ejecutaron con FFmpeg real de Camera.UI. La fase beta añadió tres pruebas de WebRTC completo con retorno de audio y se ejecutó con el MP4 sintético HEVC/AAC para habilitar las tres pruebas de grabación omitidas en las corridas anteriores. El loopback pasó con 1.2, con preferencia 1.3 y peer solo 1.2, y con preferencia 1.3 y peer solo 1.3. El smoke comprueba carga del paquete con un SDK simulado y no sustituye una prueba de Casa.

Artefacto local: `bundle/bundle.zip`. SHA-256 `511eaa68877f8758327c50dc47f39450af24b2aefe02d3ef350ab4e92e70fd98`. Evidencia de comandos en `/tmp/hk080-evidence`. El runtime de Node 26.14.0 se obtuvo de nodejs.org y se verificó con el manifiesto SHA-256 oficial, sin cambiar Node en el host principal.
