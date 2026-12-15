# API HTTP v1

JSON in/out. Errores: `{"error":{"code","message"}}`. Autenticación: `Authorization: Bearer ism_…`.
Toda ruta `POST` marcada con ★ acepta `Idempotency-Key` (8–128 caracteres `[A-Za-z0-9_.:-]`): misma clave + misma petición ⇒ se reproduce la respuesta (cabecera `idempotent-replayed: true`); misma clave + petición distinta ⇒ `409 IDEMPOTENCY_KEY_REUSED`. Las claves son por usuario.

| Método y ruta | Auth | Scope | Notas |
|---|---|---|---|
| `GET /v1/health` | — | — | |
| `POST /v1/users` | — | — | sólo si `ISYMARKET_DEV_SIGNUP=1`; devuelve un token humano |
| `GET /v1/me` | sí | — | usuario, scopes, proveedores |
| `POST /v1/tokens/agent` | humano | `token:write` | `{provider_id, scopes?, label?, ai_generation?}`; `ai:generate` exige `ai_generation:{site_id,max_generations,max_spend_microusd,max_media_bytes,max_media_objects,ttl_s}` y crea un grant ligado al sitio; rechaza scopes `HUMAN_ONLY` |
| `POST /v1/providers` ★ | humano | `provider:write` | `{kind: HUMAN\|COMPUTE\|AGENT, display_name, bio?, capabilities[]}` |
| `GET /v1/providers/:id` | — | — | |
| `GET /v1/providers/:id/payout-account` | operador/agente del proveedor | `site:read` | metadatos privados de la cuenta de cobro |
| `POST /v1/services` ★ | humano | `provider:write` | `{provider_id, title, description, price_cents, delivery_days, validation_mode, requirements?}` |
| `GET /v1/services?kind=&q=&provider_id=` | — | — | |
| `POST /v1/tasks` ★ | sí | `task:write` | `{title, description, budget_cents, deadline, provider_kind?, deliverables[], acceptance{mode, criteria[], validators[]}, constraints?}`. Fecha sin hora = 23:59:59 CDMX |
| `GET /v1/tasks?status=&kind=&q=` | — | — | |
| `GET /v1/tasks/:id` | — | — | |
| `POST /v1/tasks/:id/bids` ★ | sí | `bid:write` | `{provider_id, amount_cents, eta_days, message?}`; una por proveedor |
| `GET /v1/tasks/:id/bids` | sí | `market:read` | comprador: todas; proveedor: las suyas |
| `POST /v1/tasks/:id/award` ★ | humano | `award:write` | `{bid_id}` ⇒ contrato v1 `PROPOSED` |
| `GET /v1/contracts` | sí | `market:read` | los míos |
| `GET /v1/contracts/:id` | parte | `market:read` | versiones, firmas, entregas, eventos |
| `POST /v1/contracts/:id/sign` ★ | humano | `contract:sign` | `{version, terms_hash}` |
| `POST /v1/contracts/:id/amend` ★ | humano | `contract:sign` | `{changes:{amount_cents?, deadline?, deliverables?, acceptance?, description?}}` ⇒ nueva versión |
| `POST /v1/contracts/:id/cancel` ★ | humano | `contract:sign` | sólo sin entregas |
| `POST /v1/contracts/:id/deliveries` ★ | proveedor | `delivery:write` | `{content (≤256 KiB texto), filename?, note?}` |
| `GET /v1/deliveries/:id` | parte | `market:read` | `untrusted: true` |
| `POST /v1/deliveries/:id/decision` ★ | comprador humano | `acceptance:write` | `{decision: ACCEPT\|REJECT, reason (obligatorio al rechazar), terms_hash}` |
| `POST /v1/contracts/:id/payments` ★ | comprador humano | `payment:write` | `{method: QR\|PN, phone_number?}`; sólo con trabajo ACCEPTED; devuelve el cobro abierto si ya existe |
| `GET /v1/contracts/:id/payments` | parte | `market:read` | |
| `GET /v1/payments/:id` | parte | `market:read` | estado, `qr_image`, transacciones, anomalías, `live` |
| `POST /v1/payments/:id/refresh` | parte | `market:read` | el servidor consulta a pey; no acepta estados del cliente |
| `GET /v1/payments/:id/receipt` | parte | `market:read` | sólo CONFIRMED; `{receipt, receipt_sha256}` |
| `POST /v1/webhooks/pey` | firma Standard Webhooks | — | cuerpo crudo ≤64 KiB; 401 firma inválida, 500 si pey no responde (reintentable) |
| `GET /v1/config` | — | — | `{payments_mode, payments_real}` |
| `POST /v1/dev/fixture/payments/:id/pay` | parte | — | **sólo `PEY_MODE=fixture`**; en otro modo 404 |
| `GET /v1/audit/verify` | token | `market:read` | recomputa la cadena y devuelve conteo y hash cabeza (F08: ya no es público). F07: además `chain_ok`, `anchors` (bitácora de anclas contra la base) y `receipt`, un recibo Ed25519 de la cabeza para guardar; `ok` es falso si una ancla ya no coincide |
| `GET /v1/audit/key` | público | — | F07: clave pública Ed25519 (`key_id`, `public_key_pem`) para verificar recibos offline |
| `POST /v1/audit/receipts/verify` | token | `market:read` | F07: cuerpo `{ "receipt": … }`; `status` = `OK`, `TRUNCATED`, `REWRITTEN`, `BAD_SIGNATURE`, `UNKNOWN_KEY` o `MALFORMED` |
| `POST /v1/tokens/delegate` | humano | `token:write` | `{scopes?⊆[market:read,task:write], ttl_s?≤7d, label?}` ⇒ token de asistente del comprador |
| `GET /v1/tokens` | humano | `token:write` | mis tokens (sin valores) |
| `POST /v1/tokens/:id/revoke` | humano | `token:write` | sólo propios |
| `GET /v1/contracts/:id/inspect` | parte | `market:read` | partes, importe, plazo, criterios (`untrusted_content`) |
| `GET /v1/contracts/:id/status` | parte | `market:read` | estado, entregas, solicitudes de aceptación, heartbeat/progreso, pagos |
| `GET /v1/contracts/:id/feedback` | parte | `market:read` | informes de validación y motivos (`untrusted_content`) |
| `GET /v1/contracts/:id/quote` | parte | `market:read` | importe firmado; `moves_money: false` |
| `POST /v1/contracts/:id/heartbeat` | proveedor | `worker:write` | ≤1 cada 30 s; no toca el contrato |
| `POST /v1/contracts/:id/progress` ★ | proveedor | `worker:write` | `{percent 0..100, message?}`; evento, no toca el contrato |
| `POST /v1/deliveries/:id/acceptance-request` ★ | proveedor | `delivery:write` | avisa al comprador; **no acepta ni firma** |
| `GET /v1/worker` · `POST /v1/worker/capabilities` ★ · `POST /v1/worker/availability` ★ | operador/agente del proveedor | `market:read` / `worker:write` | perfil de enrutamiento y grants |
| `GET /v1/events?after=&limit=` | sí | `market:read` | eventos visibles para el principal |
| `GET /v1/events/stream` | sí | `market:read` | SSE; reanuda con `Last-Event-ID`; reautentica antes de cada consulta. Pausa con la cola llena y cierra tras 30 s sin progreso o a los 300 s. Por proceso se admiten 2 conexiones por token, 4 por usuario, 12 por IP y 128 en total. Al saturarse responde 429 con Retry-After. Con réplicas, limitar también en el proxy |
| `POST /v1/providers/:id/grants` ★ | operador humano | `provider:write` | `{contract_id, profile:"text-transform", limits?{wall_s≤10, mem_mb≤256, out_bytes≤65536}, ttl_s?≤7d}`; ligado al `terms_hash` activo |
| `POST /v1/grants/:id/revoke` | operador humano | `provider:write` | aborta runs en curso de ese grant |
| `POST /v1/contracts/:id/worker-runs` ★ | proveedor/agente | `worker:write` | `{grant_id, operation: uppercase\|lowercase\|word_count\|line_count\|sha256\|sort_lines, input ≤64 KiB}` ⇒ salida (`untrusted_content`) + recibo |
| `POST /v1/worker-runs/:id/cancel` · `GET /v1/worker-runs/:id` | proveedor/agente | `worker:write` / — | |
| `POST /mcp` | Bearer | según herramienta | MCP Streamable HTTP (ver `MCP.md`) |

### Sitios y comercio (Fase 4)

`site:read` permite leer datos privados del comercio sin editarlos. `site:write` satisface también
las comprobaciones de lectura para conservar el flujo de los agentes que editan borradores.

| Método y ruta | Auth | Scope | Notas |
|---|---|---|---|
| `POST /v1/sites/propose` | sí | `site:write` | `{description 20-2000}` ⇒ `{proposal{…SiteSpec, products}, model, fixture, stored:false}`; propuesta del asistente validada como entrada humana; **no guarda nada**. `503 ASSISTANT_DISABLED`, `422 PROPOSAL_INVALID`/`LLM_REFUSED`, `502 LLM_FAILED`; límite por usuario |
| `POST /v1/sites` ★ | sí | `site:write` | `{provider_id, slug, name, tagline, about, theme, accent, contact{whatsapp?,email?,address?}, faq[]}`; texto con `<!--` o `javascript:` rechazado; slugs reservados |
| `GET /v1/sites` · `GET /v1/sites/:id` | sí | `site:read` | sólo sitios de proveedores que operas; incluye archivos publicados con sha256 |
| `POST /v1/sites/:id/spec` ★ | sí | `site:write` | reemplaza el `SiteSpec` (borrador) |
| `POST /v1/sites/:id/products` ★ | sí | `site:write` | `{products:[{sku,name,price_cents,category?,description?,image_url? (https), variants?, shippable?, kind? (PRODUCT\|SERVICE), condition? (NEW\|USED; solo PRODUCT)}]}` |
| `POST /v1/sites/:id/versions` ★ | sí | `site:write` | construye el borrador (spec + productos activos) como **versión inmutable** ⇒ `{id, n, build_sha256, preview_url, preview_expires_at}`; el token de preview se muestra una vez (24 h). Un agente ligado puede construir, no publicar |
| `GET /v1/sites/:id/versions` · `GET /v1/sites/:id/deploys` | sí | `site:read` | historial; `live` marca la versión publicada |
| `POST /v1/sites/:id/versions/:vid/preview` | sí | `site:write` | nuevo enlace de preview para una versión existente |
| `POST /v1/sites/:id/publish` ★ | humano | `site:publish` | `{version_id?}`: despliega en el `HostingProvider` y luego cambia el puntero en una transacción; sin `version_id` construye y publica en un paso. `422 BUILD_FAILED`, `409 STALE_BUILD`, `502 HOSTING_FAILED` (nada cambia) |
| `POST /v1/sites/:id/rollback` ★ | humano | `site:publish` | `{version_id}` de una versión que ya estuvo publicada (`409 NEVER_PUBLISHED`; la actual ⇒ `409 INVALID_STATE`) |
| `GET /v1/sites/:id/orders` | sí | `site:read` | pedidos de la tienda |
| `POST /v1/sites/:id/pos-orders` ★ | humano | `payment:write` | caja: `{items[]}` o `{amount_cents 100..5000000, concept?}` |
| `GET /v1/public/stores/:slug` | — | — | catálogo público (precios del servidor) |
| `POST /v1/public/stores/:slug/quote` | — | — | la cotización y el pedido admiten hasta 5 000 000 de centavos en total, con envío y propina incluidos |
| `POST /v1/public/stores/:slug/orders` | — | — | pedido en línea anónimo ⇒ `order_token` (sólo su hash se guarda); con límite por IP |
| `GET /v1/orders/:id` · `GET /v1/orders/:id/receipt` | `x-order-token` o comerciante | `—` / `site:read` | el token de pedido conserva acceso sólo a su pedido |
| `POST /v1/orders/:id/pay` | `x-order-token` o comerciante | — | Token de pedido: `{method: QR\|LINK}`. Un comerciante autenticado con `payment:write` también puede usar `PN` con `phone_number`; `LINK` (tarjeta) sólo en cuenta propia y con `ISYMARKET_PUBLIC_URL` https |
| `POST /v1/orders/:id/refresh` | `x-order-token` o comerciante | — | el servidor consulta a Pey sobre el intento más reciente. Para recuperar un intento anterior de ese pedido, envía `{"order_payment_id":"opy_…"}` con el `payment.id` devuelto por `/pay`. Devuelve el estado actual del pedido, o `409 PAYMENT_REFERENCE_UNAVAILABLE` si al intento indicado le falta su referencia de Pey. |
| `POST /v1/orders/:id/cancel` | comerciante humano | `payment:write` | sólo pedidos OPEN sin cobro en liquidación (`AWAITING_BANK`/`CONFIRMED`) |
| `GET /v1/sites/:id/customers` · `GET /v1/sites/:id/customers/:id` | comerciante | `site:read` | clientela, notas y saldos derivados |
| `GET /v1/sites/:id/offers` · `GET /v1/sites/:id/offers/:sku` | comerciante | `site:read` | catálogo e inventario privados |
| `POST /v1/sites/:id/inventory/adjust` ★ | **humano** | `site:write` | `{sku, delta, reason, idempotency_key, expected_stock?, expected_revision?}`; un token de agente ⇒ `403 HUMAN_APPROVAL_REQUIRED` (debe proponer); `409 INVENTORY_STALE`, `IDEMPOTENCY_CONFLICT`, `OUT_OF_STOCK` |
| `POST /v1/sites/:id/inventory/proposals` | sí | `site:write` | `{sku, delta, reason: RESTOCK\|ADJUSTMENT, note? ≤280}` ⇒ propuesta `PENDING` con `params_hash` = sha256(canonical(params)); no cambia stock; caduca a las 24 h; máx. 50 pendientes por sitio |
| `GET /v1/sites/:id/inventory/proposals[?status=]` · `GET …/proposals/:id` | sí | `site:read` | `note` es texto de terceros |
| `POST /v1/sites/:id/inventory/proposals/:id/decision` | **humano** | `site:write` | `{decision: APPROVE\|REJECT, params_hash}`; el hash debe ser el revisado (`409 PARAMS_MISMATCH`); APPROVE ejecuta una vez en la misma transacción y devuelve `receipt` + `receipt_hash` (repetir ⇒ `replayed:true`); `409 INVENTORY_STALE` (sigue PENDING), `PROPOSAL_EXPIRED`, `PROPOSAL_DECIDED` |
| `GET /v1/sites/:id/inventory/proposals/:id/receipt` | sí | `site:read` | recalcula `receipt_hash` y lo cruza con el movimiento append-only ⇒ `{verified, checks}` |
| `GET /v1/sites/:id/accounting/*` | comerciante | `site:read` | libro, resumen, conciliación y exportación |
| `GET /v1/sites/:id/assets` · `GET /v1/sites/:id/assets/:id` | comerciante | `site:read` | evidencia y decisiones de derechos privadas |
| `POST /v1/dev/fixture/orders/:id/pay` | — | — | **sólo `PEY_MODE=fixture`**; 404 en otro modo |
| `GET /s/<slug>/…` | — | — | archivos de la versión publicada, CSP `sandbox` sin `allow-same-origin` |
| `GET /preview/<ver_id>/<spv_token>/…` | token en la ruta | — | misma CSP + `x-robots-tag: noindex`, `cache-control: no-store`; token caducado o ajeno ⇒ 404 |
| `GET /tienda/<slug>` · `GET /pedido/<id>` | — | — | páginas propias del mercado (CSP estricta) |

### Taller del agente

Un agente sin interfaz edita el **borrador** de un sitio con cuatro herramientas (`site_get`,
`site_update_spec`, `site_set_products`, `site_build_preview`) y genera vistas previas. Ninguna
herramienta publica: publicar sigue siendo `POST /v1/sites/:id/publish` de una persona.

| Método y ruta | Auth | Scope | Notas |
|---|---|---|---|
| `GET /v1/agent/backends` | sí | — | motores que **tú** puedes usar: `{backends:[{id, model, operator_only}]}`; los `operator_only` sólo aparecen a handles de `ISYMARKET_OPERATOR_HANDLES` |
| `POST /v1/sites/:id/agent-sessions` ★ | humano | `site:write` | `{backend, task 2-24000}` ⇒ `201 {id, status:"RUNNING", events}`; acuña un token ligado al proveedor y un grant `ai:generate` de 3 llamadas/15 min; al terminar, revoca el token y el grant queda inutilizable. Una sesión activa por persona (`409 SESSION_RUNNING`); sin motores `503 WORKBENCH_DISABLED` |
| `POST /v1/sites/:id/ai-generation-grants` | humano | `token:write` | Crea o reemplaza el grant explícito de un token propio con `{token_id,max_generations,max_spend_microusd,max_media_bytes,max_media_objects,ttl_s}`; siempre queda ligado al sitio y a la caducidad del token |
| `POST /v1/sites/:id/ai-generation-grants/:grant_id` | humano | `token:write` | Revoca el grant; una respuesta del proveedor en curso ya no puede persistirse |
| `GET /v1/sites/:id/agent-sessions` | humano | `site:write` | últimas 20 sesiones tuyas en ese sitio |
| `GET /v1/agent-sessions/:id?after=<seq>` | dueño humano | `site:write` | estado + eventos (`status`, `text`, `tool_call`, `tool_result`, `error`) posteriores a `seq` (máx. 500) |
| `POST /v1/agent-sessions/:id/cancel` ★ | dueño humano | `site:write` | aborta el motor, revoca su token al momento y registra la atribución del solicitante |

Toda inserción en `site_media`, incluida una carga manual, comprueba dentro de la misma transacción los topes acumulados de objetos y bytes por usuario, sitio y servicio. Las generaciones reservan además el tamaño máximo antes de contactar NVIDIA.

Motores: `fixture` (determinista, sin IA), `nim` (NVIDIA NIM, API compatible con OpenAI),
`codex` y `claude-code` (CLI oficiales con la sesión del propio operador; **sólo operador**).
Sin tope fijo de llamadas por turno. El bucle de herramientas de ISyMarket corta rondas consecutivas idénticas sin progreso (`422 AGENT_STALLED`). Siguen vigentes la caducidad de la sesión, los tiempos de espera del cliente y los presupuestos de generación.

Todas las respuestas llevan `x-request-id`. 401 y 403 quedan en `denied_attempts` con ese id. Para 429, cada instancia registra en stderr como máximo una muestra por minuto con el id y el total omitido desde la muestra anterior. No se persiste el rechazo 429 en SQLite. Límites (429 + `Retry-After`): global por IP, registro por IP, fallos de autenticación por IP (bloqueo), escrituras sensibles por usuario, MCP por usuario, webhook por IP.

Códigos de conflicto: `IDEMPOTENCY_IN_PROGRESS`, `BUSY`, `INVALID_STATE`, `STALE_VERSION`, `TERMS_MISMATCH`, `ALREADY_SIGNED`, `DUPLICATE_BID`, `IDEMPOTENCY_KEY_REUSED`, `ALREADY_PAID`, `PAYOUT_NOT_ELIGIBLE`, `STALE_BUILD`, `NEVER_PUBLISHED`, `SESSION_RUNNING`. `422 BUILD_FAILED`, `502 HOSTING_FAILED`. Otros: `503 WORKBENCH_DISABLED`, `422 TOO_MANY_STEPS`, `503 PAYMENTS_DISABLED`, `502 PEY_REJECTED`.

### Confirmación de existencias en pedidos en línea

Si algún artículo tiene control de inventario, el nuevo pedido devuelve `stock_approval_required: true` y `negotiation_required: true` aunque la tienda tenga la negociación desactivada. La solicitud pública comprueba la disponibilidad actual sin descontar unidades. El comerciante humano usa `POST /v1/orders/:id/propose-time` con `prep_minutes` para apartarlas. Si otro pedido se adelantó, recibe `409 OUT_OF_STOCK`. El comprador acepta o rechaza con `POST /v1/orders/:id/answer`, el encabezado `X-Order-Token` y `{ "accept": true }` o `false`. El cobro requiere aceptación.

En sitios estáticos, `PeyHost.checkout` devuelve el pedido en espera. Consulta `PeyHost.getOrder(api, id)`, muestra la propuesta y llama a `PeyHost.answerProposal(api, id, accept)` con la elección del comprador. Tras la aceptación se puede usar `PeyHost.payOrder`. Los pedidos anteriores mantienen sus reservas y los de mostrador conservan su flujo.
