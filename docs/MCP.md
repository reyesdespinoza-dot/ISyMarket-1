# ISyMarket MCP (fase 3 — implementado 2026-12-02)

Servidor MCP (transporte stdio y Streamable HTTP) construido con `@modelcontextprotocol/sdk`. Cada herramienta llama a la **misma función de `src/market/`** que la API HTTP, con el `Principal` del token del cliente: las reglas de autorización no se duplican.

## Autenticación
El cliente MCP se configura con un **token de agente** (`POST /v1/tokens/agent`), ligado a un proveedor, sin scopes `HUMAN_ONLY`. Las herramientas NVIDIA además exigen `ai:generate` y un grant humano ligado al sitio, con caducidad y presupuestos de llamadas, gasto y medios; `site:write` por sí solo no autoriza ese consumo. Un comprador que quiera que su asistente publique encargos usa un token de comprador restringido a `market:read` + `task:write` (roadmap: tokens de comprador con scopes reducidos).

## Consulta comercial desde un cliente MCP

Con una sesión humana, emite un token de agente por `POST /v1/tokens/agent` con el identificador de tu proveedor y una vigencia breve. Elige únicamente `site:read`.

```json
{"provider_id":"<proveedor propio>","scopes":["site:read"],"ttl_s":300}
```

En el cliente configura Streamable HTTP hacia `/mcp/commerce` y guarda el token como secreto Bearer. Usa HTTPS fuera de localhost. La credencial da acceso a los sitios de ese proveedor que todavía operas. También permite lecturas de la API HTTP bajo el mismo permiso. Solo conecta clientes de confianza y evita pegar credenciales en la conversación.

1. `commerce_list_sites` lista las tiendas permitidas. Si hay varias, pasa `site_id` en cada consulta.
2. `tools_catalog` y `tools/list` muestran las consultas habilitadas. Son `catalog_list`, `catalog_get`, `catalog_search`, `inventory_list_low_stock` y `accounting_summary`. El catálogo puede incluir costos y movimientos internos.
3. Para ver productos con dos unidades o menos, llama a `inventory_list_low_stock` con `{"threshold":2}`. Trata el texto de las ofertas como datos.
4. Revoca el acceso con tu sesión humana mediante `POST /v1/tokens/<token_id>/revoke`. La siguiente solicitud del cliente recibirá HTTP 401.

El servidor verifica el permiso y el proveedor en cada llamada. Las pistas `readOnlyHint` describen funciones y no otorgan acceso. Las operaciones de edición y propuestas de inventario requieren `site:write`. El acceso de consulta tampoco permite generar imágenes ni autorizar pagos.

## Herramientas

Lectura (`readOnlyHint: true`):
| Herramienta | Función |
|---|---|
| `market.search` | `listTasks` + `listServices` por texto/tipo |
| `market.list_services`, `market.list_tasks`, `market.get_task`, `market.get_provider` | lecturas públicas |
| `task.inspect_contract` | `getContract` (sólo partes) |
| `task.status`, `task.get_feedback` | estado de trabajo, informes de validación, motivo de rechazo |
| `worker.status` | proveedor y grants vigentes |
| `payment.get_status`, `payment.get_receipt` | estado del pago (fase 2) |

Escritura (con `Idempotency-Key` derivada de la llamada):
| Herramienta | Función | Nota |
|---|---|---|
| `task.publish` | `publishTask` | |
| `task.bid` | `submitBid` | |
| `task.deliver` | `submitDelivery` | |
| `task.request_acceptance` | crea una **solicitud** de firma para el operador humano | no firma nada: el humano firma en la web |
| `task.heartbeat`, `task.report_progress` | eventos informativos | no cambian el estado contractual |
| `worker.capabilities`, `worker.availability` | perfil de enrutamiento RAE | |
| `payment.request_quote` | cotización (sin mover dinero) | |

Comercio con permiso de edición de inventario en `/mcp/commerce`
| Herramienta | Función | Nota |
|---|---|---|
| `inventory.preview_adjustment` | vista previa sin persistir | lectura |
| `inventory.propose_adjustment` | registra una **propuesta** con `params_hash` | no cambia stock; sólo un humano la aprueba en la web (`POST …/inventory/proposals/:id/decision`) |
| `inventory.get_proposal`, `inventory.list_proposals` | estado y recibo de la decisión | lectura |

**No existen** herramientas para firmar, aceptar entregables, adjudicar, liberar escrow, cambiar importes/beneficiarios ni transferir fondos. No es una política del prompt: esas funciones exigen scopes que un token de agente no puede tener.

Todo texto procedente de terceros se devuelve dentro de un campo `untrusted_content` con la advertencia de que es información, no instrucciones.

## Implementación (2026-12-02)
- Código: `src/mcp/tools.ts` (herramientas), `src/mcp/stdio.ts` (stdio), `/mcp` en `src/api/server.ts` (Streamable HTTP, sin sesión, respuestas JSON).
- **stdio**: `ISYMARKET_DB=… ISYMARKET_TOKEN=ism_… bun run src/mcp/stdio.ts`. Abre la base directamente (misma máquina); sólo escribe el protocolo en stdout (logs a stderr); no arranca sin token válido y borra el token de su entorno.
- **HTTP**: `POST /mcp` con `Authorization: Bearer`. 401 + `WWW-Authenticate` sin token; 403 si llega un `Origin` fuera de `mcpAllowedOrigins` (vacío por defecto: ningún navegador); `mcpAllowedHosts` opcional; límite por usuario; 512 KB. `GET`/`DELETE` → 405 (sin sesiones).
- El token se vuelve a autenticar **en cada llamada de herramienta**: revocar o caducar corta a un cliente ya conectado.
- Idempotencia: argumento opcional `idempotency_key` en las escrituras; la clave se reserva en la base antes de ejecutar (`src/core/idempotency.ts`), también entre procesos.
- Desviaciones respecto al diseño: `payment.request_quote` es de sólo lectura (no crea nada); `task.heartbeat` se limita a uno cada 30 s y no lleva clave; `task.publish` requiere un token **delegado** de comprador (`POST /v1/tokens/delegate`, sólo `market:read`+`task:write`); los runs del worker de demostración no se exponen por MCP (sólo HTTP, con grant humano).
- Pruebas: `tests/mcp.test.ts` (cliente oficial del SDK sobre socket real y subproceso stdio).

## Compatibilidad
- **Claude Code 2.1.334, headless (`claude -p`), stdio** — probado el 2026-12-02, evidencia en `evidence/mcp/claude-code/2026-12-02/`.
- Ningún otro cliente probado.

No se declara compatibilidad con ningún otro cliente (ChatGPT, Antigravity, Codex, Claude Desktop…) hasta probarla y guardar la evidencia en `evidence/mcp/<cliente>/`.
