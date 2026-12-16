# isymarket.icp/v0 — esquema de mensajes (G1, solo fixtures)

Estado: **PROPUESTA implementada como fixture local**. No está conectada a `src/api`, no abre puertos,
no mueve dinero y no ejecuta modelos. Código: `src/icp/`. Pruebas: `tests/icp_*.test.ts`.
Vectores: `docs/icp/vectors/` (regenerar con `bun run scripts/icp_vectors.ts --write`; la prueba
`tests/icp_vectors.test.ts` exige igualdad byte a byte).

## 1. Marco (frame)

| Regla | Valor | Dónde |
|---|---|---|
| Tamaño máximo del frame | 64 KiB en bytes UTF-8, comprobado **antes** de parsear | `json.ts` `ICP_LIMITS` |
| Profundidad máxima | 8 (contenedor raíz = 1). `submit` con grant embebido usa 4 | `json.ts` |
| Codificación | UTF-8 estricto (`fatal`), sin BOM, sin surrogates sueltos (I-JSON) | `json.ts` |
| Claves duplicadas | rechazo (también vía escapes: `"a"` y `"a"`) | `json.ts` |
| Números | solo enteros seguros (`|n| ≤ 2^53-1`); sin fracción, sin exponente, sin `-0`, sin NaN/Inf | `json.ts` |
| Campos | todos obligatorios; desconocidos ⇒ rechazo, en sobre y en cuerpo | `schema.ts` |
| Tiempo | enteros, milisegundos desde época Unix (UTC) | `schema.ts` |
| Dinero | enteros en unidad menor (`*_minor`), moneda `MXN` | `schema.ts` |

## 2. Sobre firmado

```json
{ "v": "isymarket.icp/v0", "type": "<tipo>", "key_id": "<id>", "body": { ... }, "sig": "<base64url 64 B>" }
```

Entrada de firma (separación de dominio por tipo y versión):

```
utf8("isymarket.icp/v0/<tipo>\n") || JCS({"v","type","key_id","body"})
```

- JCS = RFC 8785. Firma = Ed25519 (RFC 8032) vía WebCrypto de Bun; sin primitivas propias.
- `sig` en base64url **canónico** sin relleno (86 caracteres); otra codificación del mismo valor ⇒ rechazo.
- Cada `key_id` tiene dueño (`owner`) y lista cerrada de tipos que puede firmar. El dueño debe coincidir
  con el campo de identidad del cuerpo (`issuer_id` / `buyer_id`), si no ⇒ `*_key_mismatch`.
- Digest de solicitud = `sha256:` + hex(SHA-256(JCS(body))).

## 3. Tipos

Identificadores: `^[a-z0-9][a-z0-9._:-]{0,63}$`. Digests: `^sha256:[0-9a-f]{64}$`. Nonce: base64url 22–64 caracteres (≥128 bits).

| Tipo | Firma | Campos del cuerpo |
|---|---|---|
| `capabilities` | proveedor | provider_id, operations[], models[{model_id, model_digest}], limits{max_input_tokens, max_output_tokens, max_total_bytes, timeout_ms, max_concurrency}, issued_at, expires_at |
| `quote` | proveedor | quote_id, provider_id, buyer_id, operation, model_id, model_digest, max_input_tokens, max_output_tokens, price_minor, currency, issued_at, expires_at |
| `grant` | emisor (ISyMarket) | grant_id, contract_id, quote_id, issuer_id, buyer_id, provider_id, audience, operation, model_id, model_digest, policy_digest, max_input_tokens, max_output_tokens, max_total_bytes, timeout_ms, price_minor, max_cost_minor, currency, issued_at, expires_at, nonce |
| `submit` | comprador | request_id, idempotency_key, buyer_id, provider_id, operation, model_id, model_digest, input, input_digest, max_output_tokens, grant (sobre `grant` completo), issued_at, expires_at, nonce |
| `status` | proveedor | job_id, request_id, state, seq, updated_at |
| `result` | proveedor | job_id, request_id, output, output_digest, seq |
| `cancel` | comprador | job_id, request_id, buyer_id, issued_at, expires_at, nonce |
| `receipt` | proveedor | receipt_id, job_id, request_id, grant_id, contract_id, buyer_id, provider_id, state (terminal), request_digest, result_digest (o null), model_digest, runtime_digest, policy_digest, queued_at, finished_at, input_tokens, output_tokens, price_minor, cost_minor, currency |
| `revoke` | emisor | grant_id, issuer_id, reason (enum), issued_at |

`operation` solo admite `inference.generate`. No existe ningún campo para comando, ruta, URL, variable
de entorno, flag ni archivo de modelo: el comprador elige un `model_id` + digest que el proveedor ya ofrece.

## 4. Reglas del proveedor (orden de comprobación en `submit`)

Todo se verifica **antes** de reservar nada:

1. parseo estricto → esquema → firma del comprador → dueño de la llave = `buyer_id`;
2. `provider_id` = este proveedor; ventana de tiempo (`issued_at ≤ now + 30 s`, `now < expires_at`, vida ≤ 5 min);
3. idempotencia por (`buyer_id`, `idempotency_key`): mismo digest ⇒ mismo `job_id` (`replayed: true`); digest distinto ⇒ `idempotency_conflict`;
4. nonce (`buyer_id`, `nonce`) ya visto ⇒ `replay`;
5. `input_digest` = SHA-256 de `input`;
6. grant: firma del emisor, dueño = `issuer_id`, `audience` y `provider_id` = este proveedor, ventana (vida ≤ 15 min), no revocado, `policy_digest` = política local, `price_minor ≤ max_cost_minor`, modelo y operación ofrecidos;
7. grant ↔ submit: mismo comprador, operación, modelo y digest; límites de bytes, tokens de entrada y de salida;
8. grant de **un solo uso** (`grant_already_used`).

Los nonces caducados se purgan después de `expires_at + skew`: un mensaje así ya se rechaza por tiempo.

## 5. Estados

```
QUEUED -> RUNNING -> SUCCEEDED | FAILED | CANCELLED | EXPIRED
QUEUED -> CANCELLED | EXPIRED
```

- Transiciones fuera de la tabla lanzan `IllegalTransition`. Los terminales no cambian.
- Cada transición incrementa `seq` (monotónico) y un `fence`; un resultado tardío del backend con fence viejo se descarta.
- `tick()` expira trabajos pasados de `queued_at + timeout_ms`, cancela el sandbox aunque el huésped no coopere y lo destruye.
- Al entrar a un estado terminal se destruye el sandbox y se emite **un** recibo firmado. Repetir `cancel`/`submit` devuelve el mismo estado y recibo; no hay segundo cobro.
- `cost_minor` = `min(price_minor, max_cost_minor)` solo en `SUCCEEDED`; 0 en los demás. **Contabilidad de fixture: no hay dinero.**
- `revoke` de un grant cuyo trabajo sigue `QUEUED` lo pasa a `CANCELLED` sin ejecutar.
- Un comprador que consulta o cancela un trabajo ajeno recibe `job_not_found`, igual que si no existiera.

## 6. Interfaz `SandboxBackend`

`capabilities, prepare(spec), run(handle, req), cancel, collect, destroy, reconcile`.
`SandboxSpec` lo construye el proveedor desde el grant verificado y su política local (`network_policy: "deny"`,
`channel_policy: "broker-only"`, límites de vcpu/memoria/salida/tiempo); el comprador solo aporta la entrada tipada.
G1 incluye únicamente `FakeBackend` (`isolation: "none-fixture"`): **prueba el contrato y el ciclo de vida, no
ninguna propiedad de aislamiento.** No reutiliza `src/worker/sandbox.ts` y no lo modifica.

## 7. Lo que esto NO demuestra

- Que el proveedor calcule honestamente: la firma del recibo dice quién lo afirma, no que sea verdad.
- Confidencialidad frente al proveedor: ve el prompt en claro (TLS no lo evita).
- Persistencia durable ni recuperación tras caída: G1 guarda en memoria. Nonces, idempotencia y grants consumidos deben persistirse en G2 antes de cualquier uso real.
- Transporte (HTTPS/SSH), autenticación de `status`/`result` (en G1 el llamador se pasa como parámetro y en G2 vendrá del transporte), rotación de llaves y HPKE: pendientes.
- Aislamiento real de cómputo: depende de SBX (ver `SB0_HOST.md`).
