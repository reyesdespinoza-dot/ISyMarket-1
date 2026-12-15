# Modelo de amenazas — ISyMarket v0.1

> El comprador describe el trabajo. El operador humano del agente autoriza la ejecución. El servidor y el entorno de ejecución aplican los permisos.

## Fronteras de confianza

| Origen | Confianza | Tratamiento |
|---|---|---|
| Descripción de encargos, mensajes, ofertas, entregables, salidas de modelos, resultados de herramientas | **No confiable** | Se guarda como texto, se muestra como texto (`textContent`, CSP `default-src 'self'`), nunca se ejecuta ni se interpola en políticas |
| Token humano | Autenticado | Autoridad contractual de *su* usuario |
| Token de agente | Autenticado, restringido | Sólo su proveedor; sin scopes `HUMAN_ONLY` |
| Webhook de pey | No confiable hasta verificar | Firma Standard Webhooks + `GET /transaction` |
| Afirmaciones de pago de cualquier parte | **Nunca** confiables | Ignoradas |
| Texto de comerciantes (sitio, productos) y visitantes de tiendas | **No confiable** | Validado (`validateSpec`), escapado al materializar; el sitio servido corre en origen opaco (CSP `sandbox`) |
| Materializador webbench (Python) | Aislado | `bwrap` local o constructor sidecar sin red ni secretos (ADR-0003) |

## Niveles de evidencia
HYPOTHESIS (sin prueba) · OBSERVED (visto a mano) · VERIFIED (prueba automatizada pasa) · DEMONSTRATED (demo reproducible extremo a extremo con evidencia guardada).
Ninguna propiedad se marca DEMONSTRATED sólo porque existe el código.

## Amenazas y estado (2026-12-02, actualizado tras fase 4)

Matriz S01–S15 con evidencia: `evidence/security/2026-12-02/MATRIX.md`. Fase 4 (S16–S19, Docker con constructor): `evidence/security/2026-12-02-phase4/MATRIX.md`.


| # | Amenaza | Control | Evidencia |
|---|---|---|---|
| T1 | Acceso cruzado entre usuarios a contratos/entregas | `partyRole` en cada lectura/escritura; 404 sin filtrar existencia | VERIFIED `security.test.ts › isolation` |
| T2 | Suplantación de proveedor (ofertar/entregar por otro) | `actsForProvider`; tokens de agente ligados a un único proveedor | VERIFIED `› impersonation`, `› agent tokens` |
| T3 | Modificación unilateral del contrato | versiones inmutables (trigger), firma por hash, activación sólo con ambas firmas | VERIFIED `› contract tamper` |
| T4 | Alteración de importe o beneficiario | beneficiario/partes no enmendables; importe sólo vía nueva versión firmada por ambos | VERIFIED `› contract tamper` |
| T5 | Doble adjudicación por carrera | `UPDATE … WHERE status='OPEN'` en transacción IMMEDIATE | VERIFIED `› race`; multi-proceso DEMONSTRATED (`scripts/race_multiprocess.ts`, 12 procesos) |
| T6 | Encargos duplicados por reintento | `Idempotency-Key` por usuario con hash de petición, **reservada antes de ejecutar** (F04) | VERIFIED `› duplicate task`, `security_lab › S08`, multi-proceso |
| T7 | Agente firma, acepta o adjudica | `HUMAN_ONLY` al emitir y al usar | VERIFIED `› agent tokens` |
| T8 | Proveedor aprueba su propio trabajo | sólo BUYER decide; DETERMINISTIC lo decide el servidor | VERIFIED `slice.test.ts › DETERMINISTIC` |
| T9 | Proveedor cambia las pruebas de aceptación | validadores dentro de los términos firmados | VERIFIED (por construcción + `› contract tamper`) |
| T10 | Comprador oferta en su propio encargo | comprobación operador ≠ comprador | VERIFIED `› self-dealing` |
| T11 | Entregable malicioso (XSS, path traversal, prompt injection) | contenido inerte, nombre sin separadores, UI con `textContent` | VERIFIED `› deliverables are inert`; XSS en UI: OBSERVED (Chrome headless) |
| T12 | Manipulación del registro de auditoría | triggers + cadena de hashes | VERIFIED `› audit chain` |
| T13 | Tokens robados/revocados | sólo hash en base; todo token caduca (humano/agente 30 d, delegado 7 d; sin caducidad = rechazo); revocación por HTTP que corta MCP y SSE en curso | VERIFIED `auth_tokens.test.ts`, `mcp.test.ts › revocation`, `work.test.ts › SSE` |
| T14 | Webhook falso o alterado | Standard Webhooks, tolerancia 5 min, comparación en tiempo constante | VERIFIED `webhooks.test.ts` (vector de la spec) |
| T15 | Repetición de webhooks | dedupe por `webhook-id` + PK de `transaction_id` (el mismo evento con otro `webhook-id` tampoco cuenta doble) | VERIFIED `payments.test.ts › webhook replay` |
| T16 | Confirmación de pago falsa (cliente/agente dice "ya pagué") | sólo webhook firmado + `GET /transaction` PAID + transacción listada bajo nuestro QR; ninguna ruta acepta estados del cliente | VERIFIED `› forged…`, `› correctly signed webhook still cannot…`, `› no route lets a party…` (con pey fixture; contra pey real: NOT_DEMONSTRATED) |
| T17 | Prompt injection (agentes MCP; evaluador IA en fase 4) | ninguna herramienta MCP firma/acepta/adjudica/cobra; texto de terceros en `untrusted_content`; grants sólo humanos | VERIFIED `mcp.test.ts`; cliente real con inyección: OBSERVED (`evidence/mcp/claude-code/`). Evaluador IA: HYPOTHESIS (fase 4) |
| T18 | Ejecución sin consentimiento / escape del worker | grants humanos ligados a `contract_id`+`terms_hash`, expiración, revocación; operaciones fijas; bwrap (sin red, pid ns, raíz RO, clearenv) + seccomp (sin namespaces nuevos, mount, ptrace, keyrings, bpf, perf, userfaultfd, io_uring, módulos, kexec; x32/arquitectura ajena ⇒ kill) + prlimit (AS, FSIZE, NOFILE, NPROC=1; dentro de cgroup NPROC=8) + cgroup por run cuando hay systemd --user (MemoryMax, MemorySwapMax=0, TasksMax=8, CPUQuota=50%) | VERIFIED `worker.test.ts` (canarios, red, fork bomb, memoria, tiempo, salida, cancelación) y `worker_seccomp_cgroup.test.ts` (syscalls hostiles con control negativo, scope y CPU con control). PARTIAL: seccomp sólo x86_64 (otras arquitecturas fallan cerrado); cgroup depende de systemd --user (`ISYMARKET_WORKER_CGROUP=required` para exigirlo; el recibo dice si se aplicó); sin bwrap en la imagen Docker (falla cerrado); bugs del kernel en syscalls permitidas |
| T19 | Doble liberación de escrow simulado | idempotencia + invariante contable | HYPOTHESIS (fase 4) |
| T20a | Mezcla de registros de pago reales y fixture | base fijada a un modo (`settings.payments_mode`), columna `live`, banner por modo | VERIFIED `› real and fixture records cannot share a database` |
| T20 | Mezcla de fondos reales y simulados (escrow) | base de datos separada, ids `sim_`, sin rutas compartidas | HYPOTHESIS (fase 4) |
| T24 | Cobro a favor de terceros (prohibido por pey §3.3) / cuenta concentradora | `payoutRoute`: sólo titular de la cuenta o modelo §5.4 autorizado con cuenta propia ACTIVE | VERIFIED `› payment gates` |
| T25 | Segundo QR por reintento tras respuesta perdida (doble cobro) | estado `UNKNOWN` bloquea otro QR hasta expirar; adopción por metadata | VERIFIED `› pey failures` |
| T26 | Pago doble o de importe distinto al mismo QR | `EXTRA` + `payment_anomalies`, una sola `SETTLEMENT` por solicitud (índice único) | VERIFIED `› webhook replay…`, `› wrong amount` |
| T27 | Retención de datos bancarios del pagador | sólo hash del cuerpo del webhook | VERIFIED `› webhook stores only a hash` |
| T21 | Identidad falsa (no hay KYC) | fuera del MVP; sign-up sólo con `ISYMARKET_DEV_SIGNUP=1` (**no funcionaba hasta `39e9e47`, F01**) | RIESGO ABIERTO (KYC); gate de registro VERIFIED |
| T22 | Abuso, fuerza bruta, spam | límites en memoria por IP/usuario (`src/core/ratelimit.ts`) | PARTIAL: un solo proceso; detrás de un proxy requiere `ISYMARKET_TRUST_PROXY=1` (IP = salto más a la derecha de `X-Forwarded-For`) |
| T23 | Secretos de pey filtrados | sólo variables de entorno; `pey_live_check` no imprime la key; la imagen Docker no los incluye | VERIFIED `scripts/secret_scan.ts` (HEAD, historial, imagen); PARTIAL: formato de la key de pey desconocido |
| T28 | Fuga de eventos entre usuarios (SSE/MCP) | visibilidad decidida en SQL por principal | VERIFIED `work.test.ts › events`, `security_lab › S01` |
| T29 | DNS rebinding / CSRF contra `/mcp` | Bearer obligatorio; `Origin` ajeno → 403 | VERIFIED `mcp.test.ts › guards` |
| T30 | Truncado de la cola de auditoría | F07: recibos Ed25519 de la cabeza (`seq`, `hash`) que guardan terceros, y bitácora de anclas fuera de la base, escrita cada 60 s y al apagar; `verify`, `receipts/verify` y `scripts/audit_anchor_check.ts` lo detectan | MITIGADO (F07). Límites: los eventos posteriores al último ancla o recibo no quedan cubiertos (hasta 60 s ante SIGKILL); quien tenga la base **y** la clave puede firmar recibos nuevos, pero no hacer coincidir los que ya guardan terceros |
| T31 | Ransomware sobre la base | backup en caliente `VACUUM INTO` + restauración verificada por cadena | PARTIAL `scripts/backup_restore_check.ts`: sin calendario ni copia fuera del host |
| T32 | Script del sitio del comerciante lee sesión/almacenamiento del mercado | CSP `sandbox` sin `allow-same-origin` en `/s/…` ⇒ origen opaco; `connect-src 'none'` | DEMONSTRATED (Chrome) S16 `ui_store_check` |
| T33 | Inyección HTML/JS por texto del comerciante (incl. `<!--` dentro de `<script>`) | escape de entidades, `<\/` en JSON en línea, `<!--` y controles rechazados, `javascript:`/CSS en acento rechazados | DEMONSTRATED S17 |
| T34 | Escape del materializador / abuso de recursos al publicar | `bwrap` o constructor sidecar (`--network none`, perfil por defecto, rlimits, `killpg`); fallo cerrado `422` | PARTIAL S18: trabajos comparten el contenedor del constructor |
| T35 | Pedido marcado pagado sin pago, o a cuenta ajena | mismas reglas que T16/T24 aplicadas a `order_payments` | DEMONSTRATED (fixture) S19; producción NOT_DEMONSTRATED |
| T37 | Inyección por la descripción del comerciante hacia el asistente (o modelo comprometido) | descripción como dato delimitado; salida estructurada; **misma validación que la entrada humana** (`validateSpec`/`validateProducts`); nada se guarda; publicar sigue siendo humano; clave `ISYMARKET_LLM_API_KEY` separada, sin credenciales `ANTHROPIC_*` ambientales; auditoría sólo con hash de la descripción | VERIFIED `tests/assistant.test.ts` (salidas hostiles ⇒ 422; agente no publica); modelo real NOT_DEMONSTRATED |
| T38 | Publicación parcial / proveedor externo y base en desacuerdo | versiones inmutables (triggers); deploy primero, puntero después en una transacción; fallo ⇒ `502` sin cambios; candado por sitio | VERIFIED `tests/site_versions.test.ts` (fallo simulado en `netlify-mock`); multi-proceso: límite documentado |
| T39 | Preview filtrado o indexado | token aleatorio de 192 bits, sólo su hash, 24 h, `noindex`, `no-store`, `no-referrer`, misma CSP sandbox; token ajeno/caducado ⇒ 404 | VERIFIED `tests/site_versions.test.ts`; DEMONSTRATED Chrome `ui_onboarding_check` |
| T36 | Relajar el perfil de Docker para que `bwrap` anide | reemplazado por el constructor sidecar; el smoke comprueba que ningún contenedor usa `unconfined` | DEMONSTRATED G08 (23/23) |
| T40 | Inyección por la instrucción del comerciante o por textos del sitio hacia el agente del taller | textos del sitio marcados como datos; sólo 4 herramientas sobre **un** borrador; toda escritura pasa por `validateSpec`/`validateProducts`; ninguna herramienta publica; detección de rondas idénticas en el bucle de herramientas y caducidad del acceso; herramientas desconocidas ⇒ `UNKNOWN_TOOL` como dato | VERIFIED `tests/workbench.test.ts` (llamadas hostiles, `site_publish` rechazado, bucle cortado); DEMONSTRATED en vivo con NIM, Codex y Claude Code (2026-12-02) |
| T41 | Credenciales del mercado expuestas al CLI del agente (Codex/Claude Code) | el CLI recibe sólo `PATH`/`HOME` (+ `CODEX_HOME`/`CLAUDE_CONFIG_DIR`/`XDG_CONFIG_HOME`); el token de agente va en un archivo `0600` del directorio temporal (nunca en argv), dura 15 min y se revoca al terminar; Codex con `--sandbox read-only`, shell desactivada, `--ignore-user-config`; Claude Code con `--restricted --tools "" --strict-mcp-config` | VERIFIED `tests/workbench.test.ts` (argv sin `ism_`, entorno mínimo, token revocado, archivo borrado) |
| T42 | Uso de la suscripción personal de un operador por terceros | `codex`/`claude-code` son `operator_only`: invisibles e inutilizables salvo para handles de `ISYMARKET_OPERATOR_HANDLES`, nunca para tokens de agente; arrancar exige `ISYMARKET_OPERATOR_HANDLES` | VERIFIED `tests/workbench.test.ts › who may start`; uso fuera de demo: no recomendado (términos de cada proveedor) |

## Autorización de ejecución (fase 3, implementado)

Aceptar un encargo comercialmente ≠ autorizar acceso al sistema. Un **grant** es una fila separada:
`{grant_id, contract_id, terms_hash, operator_user_id, worker_id, capabilities[], workspace, network: none|allowlist, cpu/mem/disk/time limits, expires_at, revoked_at}`.
- Lo crea sólo el operador humano del proveedor, en la web (scope `HUMAN_ONLY`).
- Queda inválido si cambia la versión activa del contrato (hash distinto) o vence.
- Implementado en `src/worker/` (perfil `text-transform`): el grant se comprueba en cada run (proveedor, contrato, `terms_hash` activo, caducidad, revocación). El aislamiento lo aplica el runtime (bwrap + seccomp + prlimit, y un cgroup por run si systemd --user puede crearlo), no el modelo. Sin workspace persistente.
- No existe ninguna herramienta pública de ejecución arbitraria.
