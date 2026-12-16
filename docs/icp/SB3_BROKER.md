# SB3 — dispositivo lógico de inferencia (broker) (aprobado por Danny 2026-12-11)

Estado: **experimento local con datos sintéticos.** Sin red, sin dinero real (solo contabilidad de fixture), **sin GPU**.
No está conectado a `src/api`; no abre puertos (todo va por sockets unix en carpetas 0700).
Código: `src/icp/broker.ts` (broker + `FakeRuntime`), `src/icp/llama_runtime.ts` (runtime CPU real),
cambios en `src/icp/qemu_backend.ts` (canal huésped → broker), `sbx/guest/init` (operación INFER),
`sbx/guest/init_hostile` (modos `infer-*`, **solo pruebas**).
Pruebas: `tests/icp_sb3_broker.test.ts` (siempre, sin VM), `tests/icp_sb3_vm.test.ts` (`ICP_SB3=1`; la parte con
modelo real además `ICP_SB3_REAL=1` y rutas por variables de entorno).
Evidencia: `evidence/icp_sb3_20261211/` (hashes en `SHA256SUMS.txt`).

## Qué es

El huésped (la VM de SB1) **no recibe hardware**: ni GPU, ni archivo de modelo, ni rutas, ni flags del runtime.
Puede pedir **una sola operación tipada** al host por el canal virtio-console de su trabajo:

```
huésped → host:  ICP1 INFER <job_id> <max_output_tokens> <base64(input)>
host → huésped:  ICP1 INFERRED <job_id> <base64(texto)>   |   ICP1 INFERERR <job_id> <motivo>
```

```
comprador ─submit firmado─▶ proveedor (G1) ─SandboxSpec─▶ QemuBackend ─GEN─▶ VM (agente del huésped)
                                                    │                         │
                                                    │◀──── INFER (canal) ─────┘
                                                    ▼
                                    InferenceBroker (lease del supervisor)
                                                    ▼
                         runtime aprobado: FakeRuntime | llama-server CPU en bwrap + scope
```

- **Identidad = lease.** El supervisor (`QemuBackend.run`) emite el lease al ligar el canal del trabajo:
  `job_id + tenant + modelo fijado por digest + límites (bytes de entrada = los del comprador, tokens de salida = los del grant) + deadline`.
  El huésped nunca ve el lease; el `job_id` que escribe solo se compara, no autoriza nada.
- **Petición estricta:** exactamente `{op:"generate", input, max_output_tokens}`. Cualquier otra clave (p. ej. `model`,
  `flags`), otro `op`, enteros no seguros, UTF-8 inválido o base64 no canónico ⇒ `bad_request`.
- **Un cómputo por lease.** Un reintento idéntico recibe la misma respuesta marcada `replayed` sin recalcular ni volver a medir;
  una petición distinta ⇒ `lease_exhausted`. `busy` (cola llena) no gasta el lease.
- **Medición:** los tokens del recibo salen del broker (lo que el runtime realmente procesó), no del autoinforme del huésped.
- **Cola:** concurrencia máxima y profundidad de cola configurables; exceso ⇒ `busy`. Tiempo máximo por llamada (y nunca más que el deadline del lease).
- **Cancelar / expirar / destruir** el trabajo ⇒ `release(lease)` aborta la llamada en curso (o la saca de la cola) y deja el lease inservible.
- **Caída del broker** (`crash()`): todas las llamadas en curso terminan `broker_unavailable`, se pierden los leases (nueva época),
  se vacía el caché. Nada se persiste a propósito: falla cerrado. El trabajo queda FAILED con costo 0.
- **Caché de prefijo/KV:** clave `(tenant, digest del modelo, digest del prefijo)`, TTL, tope por tenant (un tenant ruidoso
  solo desaloja lo suyo), `purgeTenant`, `sweep`. El runtime solo recibe la vista del tenant que llama.
  El runtime real declara `kv_reuse: "none"`: un proceso por llamada, así que no sobrevive ningún estado entre llamadas.

## Runtime CPU real (ya instalado, nada descargado)

- `llama-server` ya compilado en `~/Development/ISyCo/llama.cpp/build_static/bin` (build `b10735-842b18804`) y el modelo
  `google_gemma-3-1b-it-Q4_K_M.gguf` (769 MB) que ya estaba en disco. Digest del modelo fijado; si no coincide, `init()` se niega.
- Un proceso por llamada, dentro de: `systemd-run --user --scope` (`MemoryMax=1536M`, sin swap, `TasksMax=64`, `CPUQuota=400%`)
  + `bwrap --unshare-all` (sin red: solo `lo`; pid/ipc/uts propios), `/usr` y el binario y el modelo **solo lectura**,
  `/dev` mínimo **sin `/dev/nvidia*`**, `CUDA_VISIBLE_DEVICES=""`, `-ngl 0 --device none`. Escucha en un socket unix dentro de su carpeta.
- El binario enlaza CUDA, pero sin nodos de dispositivo no puede usar la GPU (comprobado: la lista de `/dev` del sandbox no tiene `nvidia`).
- La respuesta del runtime también se trata como no confiable: solo se toman `content`, `prompt_tokens` y `completion_tokens` con tipos validados y tope de tamaño.

## Resultados

### Sin VM (`tests/icp_sb3_broker.test.ts`): 29 de 29, 8 de 8 mutaciones detectadas

Lease inválido (desconocido, falsificado, liberado, vencido), modelo fuera de la lista por digest, 14 entradas malformadas,
caché por tenant (B con el mismo prefijo que A no obtiene acierto; A sí), TTL y purga, tope por tenant, modelo distinto no comparte caché,
replay sin doble cómputo, duplicados concurrentes = una llamada, caída del broker, cancelación de la llamada en curso y de la encolada,
timeout de un runtime colgado, runtime que falla o devuelve basura, y carga acotada (30 trabajos, concurrencia 2, cola 4:
nunca más de 2 en vuelo, 6 aceptados y 24 `busy` en la primera ola, todos completan al reintentar, 0 leases sobrantes).
`mutation_check.txt`: quitar el tenant de la clave del caché, ignorar el digest en el replay, aceptar claves extra, no abortar al liberar,
no cambiar de época al caer, quitar el tope de concurrencia, saltar la comprobación de modelo y gastar el lease con `busy`: las 8 rompen pruebas.

### Con VM y `FakeRuntime` (`ICP_SB3=1`): 11 de 11

| Prueba | Resultado observado |
|---|---|
| huésped de producción | GEN servido por el broker; SUCCEEDED; tokens del recibo = 5/4 del broker (el huésped dijo `0 0`) |
| INFER con otro `job_id` | `INFERERR bad_request`; runtime nunca llamado; 0 tokens medidos |
| INFER con `--model /etc/passwd` | `INFERERR bad_request`; runtime nunca llamado |
| base64 inválido | `INFERERR bad_request` |
| más tokens que el lease | `INFERERR output_tokens_exceed_lease` |
| entrada más grande que la del comprador | `INFERERR input_too_large` |
| INFER dos veces y luego otra cosa | 1ª y 2ª misma respuesta (replay), 3ª `lease_exhausted`; un solo cómputo, medido una vez |
| flood de INFER (10 líneas) | FAILED, costo 0, ≤1 llamada al runtime |
| caída del broker a mitad de la llamada | FAILED, costo 0, runtime abortado; reenvío idempotente = mismo trabajo y **un solo recibo**; un grant nuevo funciona con el broker "reiniciado" |
| el comprador cancela durante la llamada | CANCELLED, costo 0, runtime abortado |
| huésped colgado tras INFER | EXPIRED en el deadline, costo 0, lease liberado |

### Con runtime real (`ICP_SB3_REAL=1`): 4 de 4

- Digest equivocado ⇒ el runtime no arranca.
- Sonda dentro del sandbox del runtime: red `lo,`; `/dev` = `core,fd,full,null,ptmx,pts,random,shm,stderr,stdin,stdout,tty,urandom,zero`;
  modelo `ro`; 0 entradas del home del host.
- Broker → llama.cpp CPU: misma respuesta dos veces (`"Paris."`, 18 tokens de entrada, 3 de salida, `cache_hit_tokens=0`);
  arranque ~0.86–0.91 s, generación ~0.15 s, pico de memoria del scope ~299 MB; sin scopes ni carpetas sobrantes.
- **Extremo a extremo** a través del proveedor: VM (arranque 625 ms) → broker → llama.cpp → `"Paris."`, SUCCEEDED en 1.77 s de pared;
  el recibo fija `runtime_digest` y `model_digest` reales.

Estabilidad: 3 corridas seguidas de las 15 pruebas con VM (11 + 4) en verde, sin scopes `icp-*` ni carpetas sobrantes (`sb3_vm_runs.txt`).
Regresión: suite normal 395 de 395 (33 omitidas por ser opt-in), SB1 4/4, SB2 10/10.

## Defectos que SB3 encontró y se corrigieron

1. **Se perdían líneas del canal.** `LineSocket` entregaba cada línea solo si alguien la estaba esperando; las que llegaban
   mientras el host esperaba al broker se descartaban (un flood de INFER dejaba el trabajo colgado hasta el deadline).
   Ahora se encolan con tope de 16; pasar el tope cuenta como desbordamiento y el trabajo falla.
2. **Carrera cancelar/expirar en el proveedor (G1).** `cancel()` y `tick()` esperaban a `backend.cancel()` y después hacían la
   transición; mientras tanto `runNext()` ya había cerrado el trabajo ⇒ `CANCELLED -> CANCELLED` (excepción y VM sin destruir).
   Con el `FakeBackend` síncrono no se veía. Ahora se vuelve a comprobar el estado tras el `await`.
3. Dos VMs y una carpeta huérfanas de las corridas fallidas previas a (1) y (2): se pararon por su nombre exacto de unidad y se
   borraron solo sus carpetas.

## Lo que esto NO demuestra

- **El broker ve el prompt y la respuesta en claro**, igual que el runtime. No hay cómputo confidencial; la firma del recibo no
  prueba que el proveedor haya sido honesto ni que no guarde los datos.
- El broker corre dentro del proceso supervisor (Bun) del proveedor; no está aislado de él. El runtime sí está en su propio sandbox.
- Virtualizar al cliente no aísla un runtime compartido: aquí el aislamiento entre tenants viene de un proceso de runtime por llamada,
  no de la VM. Un runtime persistente con caché KV compartido exigiría pruebas nuevas.
- Sin GPU: el modo GPU administrada queda para cuando haya permisos y pruebas propias. Nunca se pasa la GPU al huésped.
- Usuario dedicado / jailer para QEMU y el runtime: pendiente (requiere `sudo`; Danny no lo ha aprobado).
- No hay persistencia del broker: tras una caída se pierde el trabajo en curso (falla cerrado, costo 0), no se reanuda.
- `bwrap` depende del perfil de AppArmor de Ubuntu que le permite user namespaces; `unshare -rn` directo está bloqueado en este host.

## Cómo correrlo

```sh
bash sbx/build_guest.sh                              # imágenes del huésped fuera del repo
PEY_MODE=fixture bun test tests/icp_sb3_broker.test.ts
ICP_SB3=1 bun test tests/icp_sb3_vm.test.ts
ICP_SB3=1 ICP_SB3_REAL=1 \
  ICP_LLAMA_SERVER=<ruta a llama-server> ICP_LLAMA_LIBDIRS=<dirs de libs extra, separados por :> \
  ICP_LLAMA_MODEL=<ruta .gguf> ICP_LLAMA_MODEL_SHA256=<sha256> \
  bun test tests/icp_sb3_vm.test.ts                  # exige MemAvailable >= 3 GiB
```
