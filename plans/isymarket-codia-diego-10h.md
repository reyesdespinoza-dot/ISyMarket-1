# Plan — ISyMarket, integración web de Diego y CoDiA desde una IA externa

## Estado

READY — 7 milestones (M0–M6). Presupuesto máximo de 9 h y 30 min, incluida una reserva de 70 min. El tiempo es un límite, no una estimación de trabajo ya ejecutado.

## Objetivo

Integrar el PR 3 de Diego en el main local y en nodannybaanks/ISyMarket, preservar la presentación y demostrar que una IA con permiso de consulta ve el negocio correcto, puede consultar existencias y deja de tener acceso cuando se revoca su permiso. Probar una compra de producto y la navegación a servicios desde el mismo panel. Mantener separados el pedido, el acuerdo, la entrega y el pago.

## Evidencia inspeccionada

- `main@053c8cf` incluye los arreglos de Pey 4008ba0 y 053c8cf sobre `nodannybaanks/main@b82a348`. La rama móvil `feat/caja-movil@016dca5` los incluye y añade la app. No hay que publicar esa rama para integrar la web.
- [PR 3](https://github.com/nodannybaanks/ISyMarket/pull/3) de reyesdespinoza-dot, cabeza 2527cde. GitHub informó conflictos y una aserción fallida de categoría en `tests/comprar_browser.test.ts:101`. La simulación local de integración arrojó siete conflictos. El manifiesto está en `data/caja-movil/sprint15/manifest-diego.md`.
- `src/api/server.ts:152–157,692–693` ofrece usuarios, tokens y dos rutas MCP. `src/core/auth.ts:16,120` distingue lectura de escritura. `src/mcp/commerce.ts:138,179` lista herramientas y exige escritura. `src/agents/workbench.ts:772–784` vuelve a exigirla antes de verificar al proveedor.
- `tests/framework_e2e.test.ts:548`, `tests/inventory_approval.test.ts:23` y `tests/workbench.test.ts:308` ya cubren MCP de comercio. `docs/MCP.md` aporta evidencia histórica de Claude Code. No se ha demostrado aquí el flujo OAuth de alta con clientes externos.
- `movil/centro.js:56–96` conserva el perfil local. `movil/ios/App/Permanente.swift:182` firma solicitudes a la tienda de práctica. Su bandeja es independiente de los datos del servidor web.

## Alcance

- Integrar y revisar la compra unificada, el editor y CoDiA de Diego, sin sustituir los arreglos de pagos y canales de la entrega.
- En la rama de trabajo móvil, habilitar consultas MCP con autorización mínima, acciones limitadas por proveedor y revocación. Probarlo con el SDK y datos ficticios reproducibles.
- Preparar un recorrido del jurado con las capacidades comprobadas y distinguir lo local de lo conectado. El cliente elige su modelo.

## No objetivos

- Cambiar los cobros reales, conectar tarjetas o NFC, manejar dinero, exponer sesiones personales ni publicar el servidor de desarrollo.
- Prometer compatibilidad universal. OAuth, identidad web y móvil compartida, aprobación remota por notificación, explorador nativo multiusuario, rentas con calendario, trueques, favores y aventones quedan como línea posterior a la demostración. El alcance se revisa tras la primera prueba conjunta.
- Fusionar la app móvil en main, tocar el wizard en ejecución, cambiar el remoto DannyBaanks o eliminar ramas y worktrees.

## Milestones

### M0 — Congelar la referencia de la demo · 20 min

- **Objetivo:** identificar el origen autorizado, historial y pruebas de partida.
- **Rutas previstas:** `AGENTS.md`, `.github/workflows/ci.yml`, `data/caja-movil/sprint15/`.
- **Pasos:** comparar referencias, conservar la salida de las pruebas y verificar el plan.
- **Aceptación:** referencias identificadas, cambios ajenos separados y fallas de base registradas.
- **Prueba:** `git rev-list --left-right --count main...nodannybaanks/main` y `bun --no-env-file test tests/mcp.test.ts tests/workbench.test.ts tests/inventory_approval.test.ts`.
- **Rollback:** conservar la evidencia en el directorio ignorado y seguir con el main de partida.

### M1 — Reconciliar las ramas · 100 min

- **Objetivo:** resolver el PR sobre 053c8cf en una copia aislada.
- **Rutas previstas:** `bun.lock`, `src/api/{main,server}.ts`, `src/commerce/{orders,sites}.ts`, `src/web/{app,tienda}.js`.
- **Pasos:** inspeccionar ambas variantes, incorporar la dependencia ONNX y preservar la ruta de recibo, edición, CoDiA y controles de pago. Conservar breath.wav y excluir la utilidad diagnóstica del PR.
- **Aceptación:** cero rutas en conflicto o borradas y árbol instalable.
- **Prueba:** `bun --no-env-file install --frozen-lockfile --ignore-scripts`, `bunx tsc --noEmit` y `git diff --cached --diff-filter=D --name-only`.
- **Rollback:** dejar la rama de prueba aislada, sin mover main.

### M2 — Resolver la compra y comprobar la entrega · 90 min

- **Objetivo:** reproducir la falla del filtro Imprenta y corregir su causa.
- **Rutas previstas:** `tests/comprar_browser.test.ts`, `src/web/app.js`, `tests/negotiation_browser.test.ts` y controles de interfaz de CI.
- **Pasos:** repetir en Chrome con viewport móvil, revisar los paneles de tienda y servicios, correr las pruebas completas y contrastar con GitHub.
- **Aceptación:** filtros estables, sin reducir aserciones, alta y pedido de práctica funcionales, pruebas y tipos limpios.
- **Prueba:** `CHROME=/usr/bin/google-chrome bun --no-env-file test tests/comprar_browser.test.ts tests/negotiation_browser.test.ts` y `CHROME=/usr/bin/google-chrome bun --no-env-file test`.
- **Rollback:** conservar los dos padres y detener la publicación si falla la compra o el aislamiento.

### M3 — Publicar la integración aprobada · 30 min

- **Objetivo:** traer el PR a los dos main solicitados y verificar la ascendencia.
- **Rutas previstas:** worktree `integrar-diego-3-20261215` y referencia `nodannybaanks/main`.
- **Pasos:** verificar que no cambió la cabeza, crear una unión de ambos historiales, avanzar sin forzar y observar CI. Verificar el resultado del PR.
- **Aceptación:** mismo SHA en ambos destinos, con 2527cde y 053c8cf en el historial. Sin commits de la app ni datos locales publicados.
- **Prueba:** `git merge-base --is-ancestor 2527cde main && git merge-base --is-ancestor 053c8cf main && git ls-remote nodannybaanks refs/heads/main`.
- **Rollback:** mantener operativa la demo existente. Si surge una regresión publicada preparar una reversión del merge sobre rama aparte, con revisión y aprobación antes de publicarla.

### M4 — Permisos de consulta para CoDiA · 95 min

- **Objetivo:** permitir consultar catálogo, stock bajo y resumen contable sin habilitar acciones de escritura.
- **Rutas previstas:** `src/mcp/commerce.ts`, `src/agents/workbench.ts`, `src/core/auth.ts`, `tests/workbench.test.ts`.
- **Pasos:** auditar las operaciones de dominio, usar lista explícita para descubrir y ejecutar, normalizar nombres y comprobar la identidad en cada llamada. Conservar el comportamiento del editor.
- **Aceptación:** proveedor propio visible, otro proveedor aislado, cambios y herramientas de costo prohibidos, revocación efectiva.
- **Prueba:** `bun --no-env-file test tests/workbench.test.ts tests/inventory_approval.test.ts tests/framework_e2e.test.ts`.
- **Rollback:** mantener este cambio en la rama de desarrollo sin afectar el main de presentación.

### M5 — Ensayo de una IA externa · 65 min

- **Objetivo:** recorrer desde un cliente MCP real hasta la información de un negocio de prueba, sin necesidad de gastar cuota de inferencia.
- **Rutas previstas:** `tests/mcp.test.ts`, `src/api/server.ts`, `docs/MCP.md`, `GUIA.md`.
- **Pasos:** usar el SDK del repositorio, dos proveedores y una credencial temporal solo en memoria. Verificar lecturas, aislamiento, denegación y revocación.
- **Aceptación:** una sola tienda visible para su proveedor, herramientas accesibles según permiso, sesión revocada rechazada.
- **Prueba:** `bun --no-env-file test tests/mcp.test.ts` y `bunx tsc --noEmit`.
- **Rollback:** cerrar el servidor de prueba y volver al recorrido local documentado.

### M6 — Verificación y reserva de presentación · 100 min

- **Objetivo:** dejar los resultados reproducibles y reservar 70 minutos para contingencias.
- **Rutas previstas:** `GUIA.md`, `docs/MCP.md`, `data/caja-movil/sprint15/`.
- **Pasos:** correr pruebas finales, sellar registros con SHA-256 y comprobar referencias. Ensayar una consulta con una cuenta de prueba y mostrar el rechazo de un cambio.
- **Aceptación:** registros sin secretos, commits identificables y estado de CI comunicado por separado. Ningún pago de prueba presentado como venta real.
- **Prueba:** `bun --no-env-file test`, `bunx tsc --noEmit` y `git status --short`.
- **Rollback:** usar el video terminado y el wizard original si falla un servicio externo.

## Dependencias

M0 → M1 → M2 → M3. M0 → M4 → M5. M3 y M5 → M6. Bun, Chrome, GitHub CLI y los dos worktrees locales constituyen el entorno. Las rutas citadas son relativas a cada copia de ISyMarket.

## Riesgos

- **Riesgo:** mezcla del código de la app con el PR. **Mitigación:** integración aislada y comparación de padres, diferencias y archivos antes de publicar.
- **Riesgo:** pérdida del filtro por renders asíncronos. **Mitigación:** comprobar el estado observable desde la navegación real y repetir las transiciones.
- **Riesgo:** otorgar edición o información cruzada al asistente. **Mitigación:** permisos del servidor, pruebas negativas entre tiendas y revocación inmediata.
- **Riesgo:** que el plazo se consuma en integraciones externas. **Mitigación:** entregar primero la web y ensayar MCP sin cuentas externas.

## Rollback global

Conservar los padres Git, la app instalada y el wizard. Para la web ya publicada preparar una reversión revisada del merge sobre el primer padre. No reescribir historia remota. Para el laboratorio MCP basta volver a usar el main integrado en su propia copia.

## Próximo paso

- **Primer paso:** medir la divergencia y correr M0 en la rama móvil con registros aislados.
- **Comando inicial:** `git rev-list --left-right --count main...nodannybaanks/main`.
