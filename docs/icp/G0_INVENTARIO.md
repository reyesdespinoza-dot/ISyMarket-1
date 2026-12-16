# ICP-001 · G0 — Inventario y modelo de amenazas

Fecha: 2026-12-11 · Base: `main` @ `dd25a0b` · Estado: **G0, solo lectura y documento**.
No hay código nuevo, puertos abiertos, servicios ni cobros. La decisión de arquitectura está en
[`docs/adr/0005-isycompute-inferencia.md`](../adr/0005-isycompute-inferencia.md).
Evidencia cruda: [`evidence/icp_g0_20261211/probes.txt`](../../evidence/icp_g0_20261211/probes.txt).

Etiquetas: **VERIFICADO** (prueba o comando con salida guardada) · **LEÍDO** (visto en el código,
sin ejecutar) · **HIPÓTESIS** (razonado, sin prueba).

## 1. Qué expone ISyMarket hoy

`src/api/server.ts` declara 133 rutas HTTP, más `/mcp` (Streamable HTTP) y el MCP por stdio.
Agrupadas por servicio, con su frontera de confianza:

| Servicio | Rutas principales | Quién entra | Control principal | En `THREAT_MODEL.md` |
|---|---|---|---|---|
| Identidad y tokens | `/v1/users`, `/v1/tokens*`, `/v1/me` | registro sólo con `ISYMARKET_DEV_SIGNUP=1` | hash de token, caducidad, `HUMAN_ONLY`, límite `authFail` | T2, T7, T13, T21 |
| Mercado de encargos | `/v1/tasks*`, `/v1/contracts*`, `/v1/deliveries*` | humanos y agentes de proveedor | `partyRole`, versiones inmutables, firmas por hash | T1–T11 |
| Worker (ejecución) | `/v1/providers/:id/grants`, `/v1/contracts/:id/worker-runs` | operador humano concede; agente ejecuta | grant ligado a `contract_id`+`terms_hash`, operaciones fijas, bwrap+prlimit | T18 |
| Pagos | `/v1/contracts/:id/payments`, `/v1/orders/:id/pay`, webhook de Pey | comprador / comerciante | firma Standard Webhooks + `GET /transaction` + QR propio | T14–T16, T24–T27, T35 |
| Tiendas y sitios | `/v1/sites*`, `/s/:slug/` | comerciante; visitantes anónimos | `validateSpec`, CSP `sandbox`, constructor aislado | T32–T34, T38, T39 |
| Pedidos públicos | `/v1/public/stores/:slug/{quote,orders}`, `/v1/orders/:id*` | anónimo con `order_token` | precios del servidor, hash del token, límite `shop` | T35 (parcial) |
| CoDIA / asistentes | `/v1/assistant/converse`, `/v1/sites/propose`, `agent-sessions` | anónimo (parser local) o comerciante | modelo de pago sólo con `site:write`; salida validada como entrada humana | T37, T40–T42 |
| Clientela y fiado | `/v1/sites/:id/customers*` | comerciante | `site:read` / `site:write` | **sin fila** |
| Entrega cercana | `/v1/sites/:id/vecinito`, `propose-time`, `answer`, `fulfillment` | comerciante y comprador | estados en orden (PR #28) | **sin fila** |
| Inventario y contabilidad | `/v1/sites/:id/{offers,inventory,accounting,catalog/import}*` | comerciante | propuestas con decisión humana | **sin fila** |
| Imágenes y generación | `/v1/sites/:id/assets*`, `ai-generation-grants`, `media` | comerciante | hosts fijos (Openverse, Wikimedia, NVIDIA); grant de generación | **sin fila** |
| Auditoría | `/v1/audit/verify` | **anónimo** | cadena de hashes | T12, T30 |

Las búsquedas de la columna «sin fila» devolvieron 0 coincidencias en `docs/THREAT_MODEL.md` para
`clientela`, `customers`, `fiado`, `vecinito`, `accounting`, `inventory`, `ai-generation`, `openverse`
y `fulfillment`. Sí tienen pruebas propias (`clientela.test.ts`, `chesco_vecinito.test.ts`,
`inventory_approval.test.ts`, `m1_catalog_accounting.test.ts`, `m2_assets_rights.test.ts`,
`ai_generation_security.test.ts`); lo que falta es la fila de amenaza y su evidencia en la matriz.

## 2. Hallazgos de G0 sobre lo que ya existe

| # | Hallazgo | Estado | Siguiente paso mínimo |
|---|---|---|---|
| H-01 | Cinco servicios añadidos después del 2-dic no tienen fila en el modelo de amenazas (tabla de arriba). La libreta de fiado guarda nombres, teléfonos y saldos de terceros. | LEÍDO | Añadir filas T43+ con control y prueba existentes; marcar PARTIAL lo que no tenga prueba de aislamiento entre comerciantes. |
| H-02 | `GET /v1/audit/verify` es anónima y recalcula la cadena completa en cada llamada (`verifyChain` lee todos los `events`). Sólo la frena el límite global (600/min por IP). | LEÍDO; costo HIPÓTESIS | Medir con una base de 10⁵ eventos; si pasa de ~50 ms, exigir auth o cachear el resultado por `head`. |
| H-03 | Los recibos del worker se encadenan por hash en la auditoría, pero **no están firmados**: un tercero no puede verificarlos sin confiar en la base. No hay Ed25519 en `src/`. | LEÍDO | Para ICP es requisito (ADR-0005 §3). Bun 1.4.2 firma y verifica Ed25519 con WebCrypto, sin dependencias (VERIFICADO, `probes.txt`). |
| H-04 | `canonical()` (`src/core/util.ts`) ordena claves y rechaza no finitos, pero no está certificado como JCS (RFC 8785). | LEÍDO | G1: pasar los vectores de RFC 8785 o declarar el formato propio y versionarlo. |
| H-05 | El perfil del sandbox **impide hilos**: con `--nproc=1` hasta `threading.Thread.start()` falla. Ningún motor de inferencia real (todos usan hilos) corre en el perfil actual. | **VERIFICADO** (`probes.txt`) | No relajar `text-transform`: ICP necesita un perfil propio (ADR-0005 §4). |
| H-06 | El perfil da un `/dev` mínimo (sin `/dev/nvidia*`) y un techo de 256 MiB de espacio de direcciones y 10 s. Un modelo con `mmap` excede el techo aunque no use esa RAM. | VERIFICADO (`/dev`); techo LEÍDO | Perfil de inferencia con cgroup (MemoryMax, CPUQuota, TasksMax) en vez de `RLIMIT_AS`; GPU sólo en un G posterior y con su propio riesgo. |
| H-07 | Sin seccomp ni cgroups en el worker (ya registrado como PARTIAL en T18). | LEÍDO | Para inferencia de terceros deja de ser aceptable: el worker de inferencia corre bajo `systemd-run --user` con límites de cgroup, o no corre. |

Ninguno de estos hallazgos se arregla antes del 15-dic: son deuda conocida y no cambian el flujo de tienda, pedido y cobro que muestra el guion.

## 3. Lo que ICP añadiría y su delta de amenaza

ICP se apoya en lo que ya hay: contrato firmado por las dos partes → grant humano ligado a `terms_hash`
→ run con operación fija → recibo. La diferencia es que la operación pasa a ser
`inference.generate` con un modelo y un binario fijados por digest.

| Adversario (ICP §1) | Lo que ya cubre ISyMarket | Lo que falta |
|---|---|---|
| Cliente malicioso | operación fija, entrada sólo por stdin, sin shell, idempotencia en `worker-runs` | límites de tokens de entrada y salida; perfil con hilos; cgroup |
| Proveedor malicioso | grant y contrato; el proveedor no puede marcar pagos | recibo firmado; **no hay forma de probar que corrió el modelo prometido ni el consumo real** (se declara, no se vende como garantía) |
| Intermediario / MITM | TLS fuera de la app; token Bearer | sobre firmado con audiencia, nonce y caducidad; host key fijada en SSH |
| Replay | `Idempotency-Key` por usuario con hash de petición | nonce persistente por `key_id`; mismo id con digest distinto ⇒ DENY |
| Sustitución de modelo | — | `model_id` + `sha256` del archivo en el grant y en el recibo |
| Agotamiento de GPU/RAM/cola | límites `global`/`sensitive` en memoria | cuota por grant, concurrencia 1 por grant (ya existe `BUSY`), cola acotada |
| Prompt injection | salida como `untrusted_content` | igual; el modelo nunca recibe herramientas en v0.1 |
| Fuga entre tenants | visibilidad en SQL por principal | directorio temporal por run, sin caché de prompts compartida, sin KV persistente |
| Confidencialidad frente al proveedor | — | **no se puede dar con TLS ni con firmas.** Se dice en la oferta. |

## 4. Base técnica disponible en esta máquina

| Pieza | Estado |
|---|---|
| `bwrap` 0.9.0, `prlimit`, `ssh`, `sshd` | presentes en `/usr/bin` y `/usr/sbin` |
| GPU | RTX 4050 Laptop, 6 GiB VRAM; RAM 14 GiB. No apta para inferencia de terceros simultánea con el escritorio (ver memoria `gpu-runs-memory-cap`). |
| Motor de inferencia en `PATH` | ninguno (`llama-server` ausente). ISyInfer vive en otro repo; elegirlo es G3. |
| Ed25519 | WebCrypto de Bun 1.4.2, verificado. |
| HPKE | no presente; G1 sólo lo especifica como opcional. |

## 5. Malbolge Crypt (MBC-001): no se empieza de cero

Ya existe **BOLGE-CRYPT** en el repo `Malbolge-MB-Database` (`crypto/`, PRs #9, #11, #12):

- `crypto/bolgecrypt.py`: cada byte se suma o resta en una máquina Malbolge classic real
  (`vm_malbolge/evidence/increment_circuit_loop_v1/run02/increment.mb`); Python sólo deriva el keystream
  (splitmix64) y empaqueta el contenedor `BLC1`. Salida en base-94, que además es un programa Malbolge válido.
- Evidencia: `crypto/evidence/bolgecrypt_v0*.json`, `m6_ctr_keystream.json` (según su commit `aa4fa04`: periodo 590480, ida y vuelta 1024/1024).
- Velocidad declarada: ~2,4 ms/byte con Zigbolge en lotes; `--span` cambia velocidad por filtración estadística.
- Su guía lo dice: *keystream experimental, no es criptografía auditada*.

Para ICP eso encaja como **codec** dentro de un sobre ya autenticado, nunca como sustituto:
el contenedor `BLC1` sólo lleva CRC-32, que detecta errores pero no falsificaciones. G5 lo envuelve así:
`payload → BLC1 → AEAD estándar + firma Ed25519`, decodifica sólo después de verificar, y mide
latencia contra el codec identidad. Copias del código: `MALBOLGE-MB-DATABASE-research/crypto` y
`MALBOLGE-MB-DATABASE-m6-emitter/crypto` (esta última con el keystream por contador).

## 6. Qué no hace G0

No crea repos, no abre puertos, no toca `sshd`, no descarga modelos, no cambia `main` ni las PRs #25/#26.
G1 (esquema y vectores) empieza sólo con aprobación de Danny.
