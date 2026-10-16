# Entrega de Fase 1 — 15 de octubre de 2026

Fase 0 aprobada por el usuario. Implementación independiente en workspace vacío.
**Se detiene al terminar Fase 1.** Sin instalación en producción ni Fase 2.

## Evidencia de desarrollo

| Comprobación | Resultado |
|---|---|
| Runtime utilizado | Node v24.19.0; desarrollo en macOS arm64 |
| Build TypeScript | PASS |
| Typecheck src/tests/contrato/config CLI | PASS |
| ESLint | PASS, sin errores ni warnings |
| node:test | 25 PASS; 0 fallos, omitidos o pendientes |
| Cobertura V8 | 98,01 % líneas; 87,95 % ramas; 88,02 % funciones |
| Bundle CLI oficial | PASS; protocolo 2; ZIP local |
| Smoke de bundle extraído | PASS, SDK real inyectado y host simulado |
| pnpm audit | 0 vulnerabilidades conocidas reportadas; no es garantía de ausencia |
| Reproducibilidad | 68 archivos de dist idénticos por SHA-256 en builds consecutivos |
| Git / commits | No había repositorio Git; no se inicializó ni se crearon commits |
| Producción | No accedida ni modificada |

La cobertura corresponde a módulos compilados cargados por las pruebas, no al
SDK/CLI ni a capacidades audiovisuales inexistentes. El bundle se prueba como
CommonJS extraído, con SDK proporcionado por el entorno, tal como prevé el CLI.
La presentación visual en una instalación real de Camera.UI no se ha probado.
No hay evidencia de funcionamiento audiovisual ni de cámaras físicas.

SHA-256 del mapa ordenado de hashes de dist:
`6afa8568295016ca0e716c19aa633b28f381f9cdb5a4a128cccc55ce66ea14e0`.

Único aviso del empaquetado: logo.png opcional no proporcionado. No se inventó
una identidad gráfica para silenciar el aviso. El CLI elimina `private` de su
manifiesto generado como parte de su flujo normal; el proyecto raíz sigue siendo
privado y el guard de prepublishOnly impide publicación con ese script.

## Criterios de aceptación

| # | Criterio | Estado/evidencia |
|---|---|---|
| 1 | Proyecto independiente | Cumplido; no se clonó ni renombró el oficial |
| 2 | Compilación | Cumplido; pnpm build |
| 3 | Pruebas funcionales | Cumplido; 25 tests sin cámaras |
| 4 | Adaptador Camera.UI | Cumplido; camera-ui/ y entrypoint SDK mínimo |
| 5 | Adaptador HAP | Cumplido como puerto, backend no disponible |
| 6 | Políticas separadas | Cumplido; AudioPolicy y VideoPolicy |
| 7 | Verificador conservador | Cumplido; siempre UNKNOWN_NOT_VERIFIED |
| 8 | IDs de sesión | Cumplido; UUID y generación, contexto propio |
| 9 | Logging estructurado | Cumplido; saneado antes del sink |
| 10 | Rate limiting | Cumplido; agregación, contadores y límites |
| 11 | cause original | Cumplido; errores propios y AggregateError saneado |
| 12 | FeatureFlagStore | Cumplido; global/cámara, persistente, OFF inicial |
| 13 | VersionManager | Cumplido; metadatos de build y stable/beta |
| 14 | Admin | Cumplido como modelo/esquemas SDK; UX real pendiente |
| 15 | Bundle diagnóstico | Cumplido; ZIP real con siete archivos |
| 16 | SecretRedactor probado | Cumplido; URLs, claves, PEM, errores y ZIP |
| 17 | Sin backdoor | Cumplido; sin servidor, acceso remoto ni password propia |
| 18 | Camera.UI intacto | Cumplido; solo workspace de desarrollo |
| 19 | Plugin oficial intacto | Cumplido; usado solo como referencia |
| 20 | Producción intacta | Cumplido; sin cámaras/servicios emparejados |

## Archivos clave

- `src/index.ts`: composición y lifecycle.
- `src/camera-ui/`: borde SDK y formulario Admin soportado.
- `src/persistence/AtomicJsonStore.ts`: almacenamiento propio serializado.
- `src/identity/IdentityStore.ts`: identidad estable y migraciones.
- `src/diagnostics/`: logging, redacción, límites, modos y exportación.
- `src/sessions/`: IDs, cancelación y limpieza por recurso.
- `src/media/`: contratos conservadores independientes.
- `contract.ts`, `cameraui.config.ts`: empaquetado Camera.UI.
- `pnpm-lock.yaml`: dependencias resueltas.

Inventario completo: [file-tree.txt](file-tree.txt). Incluye archivos propios y
dist/bundle generados. node_modules y .test-dist se excluyen por ser instalación
de terceros y compilados temporales de pruebas, respectivamente.

## Ejemplos ejecutados

[examples/phase1-output.json](../examples/phase1-output.json) se generó llamando al
núcleo compilado, no escribiendo telemetría simulada como si fuera producción.
Incluye SessionContext con UUID generado, log/error correlacionado y cause,
flag OFF por cámara, manifest de ZIP realmente creado en un directorio temporal
y metadatos de versión. Marcado DEVELOPMENT_FIXTURE_NOT_PRODUCTION.

VersionManager: packageVersion=0.1.0, buildVersion=0.1.0, gitCommit=null,
releaseChannel=stable, updateStatus=NOT_CONFIGURED. stable es canal de distribución
previsto, no certificación de estabilidad audiovisual. Las fechas JSON son UTC.

## Decisiones y riesgos pendientes

1. SDK 1.4.1 y CLI 0.0.116 fijos; CLI tiene ts-import beta transitivo documentado.
2. Sin dependencia HAP hasta decidir backend; ninguna API HAP utilizada ahora.
3. Sin duplicar node-av/go2rtc/FFmpeg ni cambiar versiones del host.
4. Identidades no contienen PIN, claves HAP ni pairing del plugin oficial.
5. Admin limitado al formulario SDK; host version desconocida se representa null.
6. Estados de video/audio iniciales desconocidos, sin falsas verificaciones.
7. Persistencia asume un escritor por storagePath; sin lock multiproceso.
8. Redacción por patrones y allowlist no detecta secretos arbitrarios sin contexto.
9. Limpieza acotada/cooperativa: no puede matar callbacks JavaScript no cooperativos.
10. Nuevos esquemas o inputs diagnósticos requieren revisar límites/redacción.
11. Licencia original UNLICENSED pendiente de decisión del autor antes de publicar.
12. No hay logo final, publicación, actualización automática o acceso remoto.

TODOs posteriores: comprobar Admin y lifecycle en host de desarrollo real;
integrar eventos/sensores sin duplicación; elegir backend HAP; implementar y medir
cada ruta audiovisual, pairing real y pruebas de concurrencia. Todo ello sujeto
a autorización de las fases correspondientes.
