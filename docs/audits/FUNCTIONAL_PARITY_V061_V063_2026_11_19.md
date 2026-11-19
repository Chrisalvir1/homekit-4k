# Auditoría diferencial funcional: v0.6.61 vs v0.6.63 (2026-11-19)

## Veredicto

**Sin divergencias observadas en escenarios automatizados reproducibles. No se puede declarar equivalencia funcional total en Apple Home/iCloud sin pruebas físicas.**

Se compararon los **dos tags publicados**, no dos dependencias dentro del mismo proyecto: v0.6.61 y v0.6.63. Cada checkout se instaló desde su propio lockfile con pnpm `--frozen-lockfile`, se compiló con su compilador original y ejecutó el **mismo** archivo `tests/functional-parity-snapshot.ts`, copiado byte por byte desde la rama de auditoría.

Ejecución: https://github.com/Chrisalvir1/homekit-4k/actions/runs/44621776150

Resultado de la comparación recursiva: `DIFFERENCES: 0`, `OBSERVABLE_TEST_FIXTURES_IDENTICAL=true`.

### 12 secciones de resultados comparadas

1. `identity`: ID preexistente de accesorio y fecha.
2. `camera`: opciones guardadas de H.264, audio, PTZ, fuente y tracking.
3. `feature`: flags persistidas.
4. `mqtt`: valores persistidos, incluidos IDs de discovery.
5. `fileHashes`: hashes de entradas sintéticas idénticas.
6. `afterHashes`: hashes de configuraciones tras abrir/consultar.
7. `unchanged`: no hay escritura o modificación de bytes en los archivos de prueba.
8. `msgpack`: codificación y decodificación de datos y lectura/guardado simulado de un contenedor Vimtag `CUI1`.
9. `srtp`: cifrado determinista, integridad y recuperación del contenido.
10. `webrtc`: atributos relevantes de oferta SDP H.265/Opus, disposición de medios, tipo de candidatos y material SFrame (solo propiedades; se normalizan secretos aleatorios).
11. `h264`: opciones HAP anunciadas con Talk disponible/no disponible y respuesta JPEG a una solicitud de snapshot simulada.
12. `rtpFragments`: fragmentación SFrame RTP, marcadores, carga útil, reconstrucción, reloj, SSRC y continuidad relativa de secuencias.

**Este resultado valida los escenarios concretos indicados, no todos los estados o ejecuciones reales.** No se exige igualdad de claves criptográficas aleatorias, puertos efímeros ni fingerprints generados en sesiones distintas.

### Diferencias reales confirmadas que pueden importar

- **Werift 0.26 → 0.27**: cambia validación RFC8839 de ICE candidates (un candidato malformado que antes podía entrar se rechaza), manejo de ICE/DTLS, retransmisiones SRTP y reportes RTCP/TWCC. Las notas oficiales del proveedor documentan explícitamente cambios de comportamiento: https://github.com/shinyoshiaki/werift-webrtc/blob/v0.27.0/changelog.md
- **Node engines**: v0.6.61 admite Node `^22.18.0 || ^24 || ^26`; v0.6.63 restringe a `^24.22.2 || >=26.13.1 <27`. Un host en Node 22 o un Node 24 anterior a 24.22.2 pierde compatibilidad de instalación, aunque compile la fuente.
- **@camera.ui/sdk 1.4.6 → 1.4.11, @msgpack/msgpack 3.1.2 → 3.1.3**: pruebas unitarias y diferenciales correctas. msgpack se utiliza directamente en `src/vimtag/VimtagStorage.ts` y la importación probada conserva bytes y valores.
- **Toolchain/CLI**: la auditoría precedente confirmó builds byte por byte idénticos de `dist/index.js` cuando las dependencias runtime originales se preservan; CLI 0.1.1 → 0.1.9 y TS7/TS6, por sí solos, no introdujeron diferencias en el ejecutable de la prueba.
- **No hubo cambios en `src/**` ni HAP vendorizado** entre los tags. Los cambios se concentran en versiones de paquetes, requerimientos Node, scripts y pruebas.

### Pruebas ya realizadas

- Matriz de dependencias runtime aisladas 5/5: éxito.
- Matriz oficial Node 24/26 de PR #17: éxito.
- Preservación de configuración de PR #17: éxito.
- Negociación local ICE/DTLS con Werift 0.26 y 0.27 de PR #18: éxito.
- H.264/HEVC sintético y empaquetado Camera.UI de PR #18: éxito.
- Auditoría diferencial con 12 secciones y cero diferencias: éxito.

### Lo que aún NO está verificado

1. Handshake real con Apple Home (incluidos ICE candidates específicos de iOS/tvOS y cambios de red Wi-Fi/celular), no solo dos peers Werift.
2. Talk H.264: micrófono, AAC-ELD, Opus y backchannel contra Camera.UI/FFmpeg real y cámara real.
3. Grabación HKSV en iCloud, eventos, snapshots reales, audio, fragmentos fMP4 y continuidad bajo red variable.
4. HEVC/HKSV3 en Apple Home real: SFrame, RTP/RTCP/SRTP, renegociación, pérdida/retransmisión, bitrate y cierre repetido.
5. Dispositivos Nooie/Vimtag específicos, altavoz y media_player vía MQTT con firmware real.
6. Identidad y emparejamiento HAP guardado en el directorio *real* del host con iCloud, sin reinstalar ni borrar accesorios.
7. Compatibilidad con FFmpeg incrustado en Camera.UI y configuraciones del host (Apple Silicon, Node en uso).
8. Pruebas prolongadas de latencia, CPU, memoria, 18 cámaras simultáneas y reconexión tras fallos.
9. Las 9 pruebas existentes que requieren FFmpeg/fixtures de integración y se omitieron en CI.

### Decisión de seguridad

**Mantener v0.6.61 como latest estable.** El PR #17 conserva Werift 0.26 y el PR #18 agrega Werift 0.27 de forma aislada. La auditoría no publica ni toca producción. Antes de fusionar una release nueva: ejecutar pruebas reales en host de ensayo con respaldo verificable de datos, comprobar funciones críticas y rollback, y confirmar los mismos resultados de usuario con ambas versiones.

**No prometer ausencia absoluta de futuras regresiones.** La equivalencia se prueba sobre entradas, equipos y condiciones definidos; si el usuario detectó un fallo concreto, se necesita su secuencia reproducible o logs del host para convertirlo en una prueba que impida su retorno.
