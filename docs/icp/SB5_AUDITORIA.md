# SB5: auditoría independiente de G0, G1 y SB1 a SB4 (ICP / ISyCompute)

Fecha: 2026-12-11. Auditor: agente distinto del autor; no escribió nada del código auditado.
Objeto: rama local `docs/icp-g0-20261211` @ `add4a42`, cadena `d9dd1c3 → 01fdfc5 → 7f9b3e9 → d632569 → 28c2148 → add4a42`
(comprobada con `git log`; según las referencias locales no hay ningún commit de la cadena en un remoto, 6 por delante de `origin/main`).
Evidencia cruda: `evidence/icp_sb5_20261211/` (`SHA256SUMS.txt`). Rutas de home redactadas a `~`, usuario a `<user>`,
hostname a `<host>`, scratch a `<scratch>`.

## 1. Resumen

- **No encontré** escape de la frontera VM, fuga de secretos del host ni que el huésped pueda usar el broker para pedir un modelo, un flag o una ruta.
  Ningún hallazgo es CRÍTICO según la regla de parada del encargo.
- **Sí encontré 2 hallazgos ALTOS que el experimento debe resolver antes de pasar de gate:**
  1. Si se cancela o expira un trabajo **mientras la VM arranca** (`prepare()`, unos 0.7 a 0.9 s), la VM sigue viva tras emitirse el recibo CANCELLED,
     el trabajo **se ejecuta igualmente** y nadie la destruye. `orphans()` no lo ve. Reproducido con QEMU real.
  2. El `winrun32` empaquetado en la imagen SB4 (WINS @ `a0e7765`) **contiene una rutina que parchea una comprobación de DRM comercial**.
     La prueba benigna no la ejecuta, pero está en el binario. Esto choca con el compose («no bypass de anticheat/DRM») y con cualquier redistribución de la imagen.
- Se reproduce todo lo que se pudo re-ejecutar: la suite normal (398/37), SB1 (4/4), SB2 (10/10), SB3 con VM y FakeRuntime (11/11) y SB4 (7/7).
  También los benchmarks dentro del ruido y las imágenes del huésped **bit a bit**, incluidas las históricas de SB1 y SB2.
- La corrida real de SB3 con llama.cpp **no se re-ejecutó**: había 6.1 a 6.6 GB disponibles y el encargo pedía al menos 8 GB.

Matriz (§5): **62 afirmaciones: 44 DEMONSTRATED · 7 INFERRED · 2 NOT_DEMONSTRATED · 9 REFUTED.**

## 2. Metodología

1. Integridad: `sha256sum -c` de los seis `SHA256SUMS.txt` y de los `MANIFEST.sha256` de fuera del repo, y comparación con los hashes que citan los documentos.
2. Reproducibilidad de imágenes: reconstruí el huésped de HEAD y los de `7f9b3e9` (SB1) y `d632569` (SB2) en scratch, con el `.deb` del kernel ya descargado
   (sin red), y extraje los initramfs vivos para comparar su contenido con los scripts del commit.
3. Re-ejecución: suite normal, typecheck, los cuatro opt-in de VM **uno por uno** y `sb1_bench.ts 10`. Repetí SB2 con registro de observaciones y log del kernel.
4. Verificación independiente de vectores: Python `cryptography` 50.0.2, sin WebCrypto ni Bun, sobre RFC 8032 §7.1 y `flow_v0.json`
   (signing input, firma, separación de dominio y `request_digest`).
5. Falsificación: pruebas propias (`sb5_audit.test.ts`) y una imagen de huésped propia **solo de auditoría** (`sb5_auditor_guest_init.sh`, initramfs en scratch,
   nunca en `~/.local/share/isymarket-sbx`). Todo en un worktree desechable `git worktree add <scratch>/sb5-mut add4a42`, que ya retiré.
6. Mutación: 36 mutaciones unitarias propias, distintas de las 14 del autor, y 3 contra pruebas de VM, en la misma copia.
7. Lectura de código buscando huecos sin prueba, y revisión de licencias con los textos locales.

## 3. Comandos ejecutados (código de salida)

| # | Comando (desde la raíz del worktree salvo indicación) | rc |
|---|---|---|
| 1 | `cd evidence/icp_*_20261211 && sha256sum -c SHA256SUMS.txt` (×6) | 0 ×6 |
| 2 | `cd ~/.local/share/isymarket-sbx/{sb1,sb4} && sha256sum -c MANIFEST.sha256` | 0, 0 |
| 3 | `PEY_MODE=fixture bun test` | 0 |
| 4 | `ICP_SB1=1 PEY_MODE=fixture bun test tests/icp_sb1_qemu.test.ts` | 0 |
| 5 | `ICP_SB2=1 PEY_MODE=fixture bun test tests/icp_sb2_hostile.test.ts` (dos veces; la 2.ª con `ICP_SB2_LOG`) | 0, 0 |
| 6 | `ICP_SB3=1 PEY_MODE=fixture bun test tests/icp_sb3_vm.test.ts` | 0 |
| 7 | `ICP_SB4=1 ICP_SB4_LOG=… PEY_MODE=fixture bun test tests/icp_sb4_personality.test.ts` | 0 |
| 8 | `bun run sbx/sb1_bench.ts 10` | 0 |
| 9 | `bun run typecheck` | 0 |
| 10 | `ISYMARKET_SBX_DIR=<scratch>/rebuild bash sbx/build_guest.sh` (HEAD) y lo mismo con los scripts de `7f9b3e9` y `d632569` | 0, 0, 0 |
| 11 | `zcat … \| cpio -id` de los 3 initramfs vivos + `sha256sum` | 0 |
| 12 | `python3 -I indep_vectors.py docs/icp/vectors` | 0 |
| 13 | `git worktree add --detach <scratch>/sb5-mut add4a42` | 0 |
| 14 | `PEY_MODE=fixture bun test tests/sb5_audit.test.ts` (en la copia) | 0 (6 contraejemplos reproducidos) |
| 15 | `ICP_SB5_VM=1 … bun test tests/sb5_audit.test.ts -t "VM falsification"` (+ re-corrida `-t "REAL QEMU"`) | 0, 0 |
| 16 | `ICP_SB5_VM=1 … bun test tests/sb5_audit.test.ts -t "serial console"` | 0 |
| 17 | `python3 mutate_unit.py <copia>` (36 mutaciones) | 0 (26 detectadas) |
| 18 | `python3 mutate_vm.py <copia>` (3 mutaciones con VM) | 0 (2 detectadas) |
| 19 | `systemctl --user stop icp-668507-1-job-bogus.scope` (VM huérfana que dejó **mi** mutación, ver H-03) | 0 |
| 20 | `prlimit --nproc=1 -- python3 -I -c "threading…start()"` (G0 H-05) | 0 (falla al crear el hilo, como dice G0) |
| 21 | `ziggrep -c … docs/THREAT_MODEL.md` (G0 H-01), recuento de rutas en `dd25a0b:src/api/server.ts` | 0 |
| 22 | lectura de metadatos GGUF (Python), `strings` de `winrun32`, `ldd llama-server`, `git show a0e7765:native/winrun32.zig` | 0 |
| 23 | `git worktree remove --force <scratch>/sb5-mut` | 0 |
| — | **No ejecutado:** `ICP_SB3_REAL=1 …` (MemAvailable 6.1–6.6 GB < 8 GB exigidos) | — |

Después de todo: `systemctl --user list-units 'icp-*'` vacío, `$XDG_RUNTIME_DIR/isymarket-sbx` solo con la carpeta `rt/` previa del autor (vacía), y
`git status` sin cambios fuera de los dos entregables.

## 4. Hallazgos por severidad

### H-01 · ALTA · Cancelar o expirar durante el arranque de la VM: queda viva, ejecuta el trabajo y `orphans()` la oculta

`IcpProvider.runNext()` pasa a RUNNING y hace `j.handle = await backend.prepare(...)`. Si en ese `await` llega `cancel()` o `tick()`,
`j.handle` todavía es `undefined`: el proveedor no llama a `backend.cancel` y pasa a CANCELLED/EXPIRED, con recibo.
Cuando `prepare()` termina, `runNext` guarda el handle en un trabajo ya terminal, **ejecuta `run()` y `collect()`**, ve que el `fence` cambió y retorna **sin `destroy()`**.
`orphans()` excluye todo handle referenciado por un trabajo, aunque esté terminal, así que devuelve `[]`.

- Fixture (`SlowPrepareBackend`, prepare de 200 ms): `backend_log = ["prepare fake-1 …","run fake-1"]`, `backend_still_holds = ["fake-1"]`, `provider_orphans = []`.
  Lo mismo con expiración por `tick()`. Ver `sb5_falsify_fixture.txt`.
- **QEMU real** (imagen de producción, cancel a los 150 ms): recibo CANCELLED. Después de `runNext`, el scope sigue `active` con 4 tareas,
  `comm=qemu-system-x86`, y sigue vivo 1.5 s más tarde. `orphans_reported=[]`. Ver `sb5_falsify_vm_cancel_detail.txt` y `sb5_falsify_vm.txt`.
  La prueba la destruyó después por su handle exacto.
- Con broker, el lease se emite en `run()`, así que la inferencia **también se ejecutaría** tras la cancelación (inferido del código, no medido).
- Reproducción mínima: `tests/sb5_audit.test.ts › "cancel while prepare() is in flight"`.
- Toca la regla de parada del compose («recursos no acotados»): mantener el experimento OFF hasta corregirlo. Por ejemplo: volver a comprobar
  `fence` justo después de `prepare()` y destruir; que `orphans()` cuente los handles de trabajos terminales.

### H-02 · ALTA (licencia/legal, no frontera) · `winrun32` de la imagen SB4 contiene una rutina que parchea una comprobación de DRM

`native/winrun32.zig` en el commit fijado `a0e7765` tiene, en `FlushInstructionCache`, código que reconoce un módulo DRM comercial y reescribe
en memoria su comprobación de ticket. La sección se titula «Steam API Shims (DRM Bypass & Client Verification)». Las cadenas están en el binario empaquetado
(`/opt/wins/winrun32`, sha256 `88ac3352…`). Ver `sb5_wins_drm_code.txt`, que da líneas y cadenas, no la técnica.
Con `apiprobe32.exe` no se activa, pero la imagen la contiene. `SB4_PERSONALIDAD.md` lo presenta solo como «licencia MIT» y menciona «volcados de SteamDRM»
en stderr sin marcarlo. Recomendación: compilar `winrun32` para ICP sin esos módulos (flag de build o fork mínimo) y documentarlo
antes de cualquier distribución o uso con terceros. Afirmar «sin bypass de DRM» hoy queda **REFUTED** para el contenido de la imagen.

### H-03 · MEDIA · Las VMs sobreviven al supervisor y `reconcile()` solo busca las del PID actual

QEMU se lanza con `systemd-run --user --scope` y no muere con el proceso Bun. `reconcile()` filtra por el prefijo `icp-${process.pid}-`.
Un supervisor que se reinicia (otro PID) no encuentra las VMs de su vida anterior. Me pasó a mí: una mutación (`personality: unknown accepted`) hizo fallar la prueba,
Bun terminó y la VM siguió `active` (198 MB, 4 tareas, padre = `systemd --user`). Ver `sb5_orphan_after_supervisor_exit.txt`.
La detuve con `systemctl --user stop icp-668507-1-job-bogus.scope` y borré solo su carpeta. La recuperación tras caída que promete el compose
(«reservar → … → destruir/reconciliar») no está demostrada.

### H-04 · MEDIA · Con broker, el huésped puede contestar `OK` sin llamar al broker: SUCCEEDED a precio completo con cero cómputo

En modo broker, `QemuBackend.run()` acepta cualquier `ICP1 OK` del huésped y toma la salida de esa línea, no de `r.text` del broker.
Los tokens vienen del broker, pero el **costo es una tarifa plana** que no depende de ellos.
Con la imagen hostil en modo `echo` y broker: `state=SUCCEEDED, cost_minor=150, runtime_calls=0, tokens 0/0, output="texto del comprador"`
(`sb5_falsify_vm.txt`). **No es un bypass de la autorización del broker**: el huésped no obtiene modelo ni recursos. Lo que falla es la integridad
resultado↔cómputo: «el recibo refleja lo que realmente corrió» no se sostiene si el huésped no coopera. Para la imagen de producción
(que siempre llama a INFER) es INFERRED que no ocurre.

### H-05 · MEDIA · Sin broker, la contabilidad del recibo la dicta el huésped, y un entero no seguro deja el trabajo sin recibo

Sin broker (rutas SB1, SB2 y SB4), `input_tokens = Number(m[2])` sin tope (`(\d+)`).
- `inflate`: recibo firmado con `input_tokens = 9007199254740991`.
- `overflow` (20 dígitos): `transition()` pasa el trabajo a SUCCEEDED, `issueReceipt()` falla al validar el esquema y el `catch` de `runNext` no actúa
  porque el `fence` ya cambió. Resultado: **trabajo terminal SUCCEEDED sin recibo** (`receipt → not_terminal`, `receiptLog` vacío).
  Refuta «un recibo por trabajo» frente a un huésped hostil. Ver `sb5_falsify_vm.txt`.

### H-06 · BAJA · La comprobación de «ningún proceso QEMU sobrante» de SB2 y SB3 es vacua

`noLeftovers()` en `icp_sb2_hostile.test.ts:67` e `icp_sb3_vm.test.ts:75` filtra `/proc/*/cmdline` con `startsWith("qemu-system")`.
`systemd-run` ejecuta con ruta absoluta (`/usr/bin/qemu-system-x86_64 …`; comprobado con un scope de `sleep`, ver la evidencia de H-01),
así que el filtro nunca coincide: con la VM de H-01 viva, la misma función devolvió `procsAfter=0`.
La ausencia de sobrantes sigue respaldada por `reconcile()` (scopes y carpetas), no por procesos. SB1 y SB4 sí comprueban `/proc/<pid>`.

### H-07 · BAJA · `revoke` sin vínculo con el emisor ni con la audiencia; `grant_id` en un espacio de nombres global

- Cualquier clave con rol `revoke` puede revocar el grant de **otro** emisor (no se compara con el `issuer_id` del grant).
- `revoke` no lleva `provider_id`, `nonce` ni `expires_at`: el mismo sobre vale para cualquier proveedor y para siempre.
- `consumedGrants` y `revokedGrants` se indexan solo por `grant_id`: el `grant-1` del emisor B consume el `grant-1` del emisor A.
- Revocar el grant de un trabajo RUNNING no lo detiene (solo cancela los QUEUED). No figura en `SCHEMA.md`.

Con un solo emisor (el fixture) el impacto es nulo. Con varios emisores sería una denegación de servicio entre ellos. Ver `sb5_falsify_fixture.txt`.

### H-08 · BAJA · Huecos de prueba (mutaciones que sobreviven)

De 36 mutaciones unitarias propias, sobreviven 10 (`sb5_mutations.txt`):
- límite de profundidad en **objetos** (solo se prueba con arrays);
- clave revocada aceptada (sin prueba);
- `expires_at <= issued_at` (solo lo atrapa el esquema cuando `issued_at` está en el futuro dentro del margen);
- `grant_scope_mismatch` (sin prueba; sin impacto, porque el trabajo usa el modelo del grant);
- las re-comprobaciones de cancel y tick tras `await` (solo visibles con VM);
- nonce de cancel reutilizado con otro cuerpo;
- TTL del caché (mutación equivalente: `sweep()` corre antes de cada llamada);
- duplicado en vuelo con otro digest;
- personalidad desconocida (solo con VM).

Con VM: la re-comprobación de **cancel** sí la detecta SB3 (`CANCELLED -> CANCELLED`), la de **personalidad** la detecta SB4,
y la de **tick no la detecta ninguna prueba** (`sb5_mutations_vm.txt`).

### H-09 · BAJA · `runtime_digest` no fija todo el runtime; el modelo solo se verifica en `init()`

`runtime_digest = H(runtime_id, sha256(llama-server), flags)`. No cubre las `.so` que carga: `libcudart`/`libcublas` de `/usr/local/cuda-13.4`, `libcuda`,
`libssl`, `libstdc++`… (`ldd`). El modelo se hashea una vez en `init()` y luego se monta por ruta. Está en un directorio `drwxrwxrwx` sin sticky bit:
cualquier usuario local podría sustituirlo entre llamadas (TOCTOU). En un portátil de un solo usuario el riesgo es bajo.

### H-10 · INFORMATIVO

- `-cpu host`: el huésped ve el modelo exacto de CPU del host y 124 flags (`guest_view` en `sb5_falsify_vm.txt`). Huella de hardware, no secreto.
  La línea de kernel solo lleva `icp.job`, `icp.model` e `icp.mode`; DMI es genérico de QEMU; no hay `fw_cfg` en sysfs y no aparece ninguna ruta de home.
- `-serial file:console.log` sin tope: un huésped que inunda `ttyS0` escribe unos 77 KB/s en `$XDG_RUNTIME_DIR` (`sb5_serial_flood.txt`).
  Como mucho unos 46 MB por VM con el `timeout_ms` máximo (600 s). Acotado, pero conviene limitarlo.
- La rama `docs/icp-g0-20261211` tiene `origin/main` como upstream. Con `push.default` sin fijar (`simple`), un `git push` se niega, pero es una trampa si se cambia la configuración (`git_upstream.txt`).
- ADR-0005 (estado PROPUESTO) ya no describe la implementación: dice «perfil del worker» y campos `temperature`/`timeout_s`; lo construido es `src/icp/` con VM y esos campos no existen en el esquema.
- G0 «133 rutas»: cuento 134 registros en `dd25a0b:src/api/server.ts` (124 `r("M",…)` + 2 `r(` multilínea + 8 `routes.push` + `/mcp`). La diferencia depende de cómo se cuente.

## 5. Matriz de afirmaciones

Estados: **DEMONSTRATED** = reproducido por mí con evidencia en `evidence/icp_sb5_20261211/` · **INFERRED** = sostenido por la lectura del código o por la evidencia íntegra del autor, sin re-ejecutarlo yo ·
**NOT_DEMONSTRATED** = sin evidencia suficiente · **REFUTED** = tengo un contraejemplo.

| # | Afirmación (origen) | Estado | Evidencia / comando | Nota |
|---|---|---|---|---|
| 1 | Las evidencias de G0 a SB4 están íntegras (SHA256SUMS) | DEMONSTRATED | `hash_checks.txt` (#1) | íntegras = coinciden consigo mismas, no prueba que no se regeneraran |
| 2 | Los artefactos de fuera del repo coinciden con sus MANIFEST, y los de SB4 con los de la evidencia | DEMONSTRATED | `hash_checks.txt` (#2) | |
| 3 | Imagen SB1 reproducible desde los scripts de HEAD | DEMONSTRATED | `image_reproducibility.txt` (#10) | bit a bit |
| 4 | Los hashes históricos citados en SB1/SB2 (`abfac633…`, `8bc26d88…`, `23a36ffe…`) salen de sus commits | DEMONSTRATED | #10 en `7f9b3e9`/`d632569` | |
| 5 | Los initramfs vivos contienen exactamente los scripts `init*` de `add4a42` y el busybox del host | DEMONSTRATED | `image_reproducibility.txt` (#11) | |
| 6 | El contenido del initramfs de SB4 = `ROOTFS.sha256` | DEMONSTRATED | #11 | 8/8 archivos |
| 7 | G0: 133 rutas HTTP | INFERRED | `g0_route_count.txt` | 134 por mi recuento |
| 8 | G0 H-01: cinco servicios sin fila en THREAT_MODEL | DEMONSTRATED | #21 (0 coincidencias) | |
| 9 | G0 H-05: el perfil `--nproc=1` impide crear hilos | DEMONSTRATED | `g0_thread_probe.txt` | la causa es RLIMIT_NPROC por UID |
| 10 | G0: Bun 1.4.2 firma y verifica Ed25519 con WebCrypto | DEMONSTRATED | suite #3 | |
| 11 | ADR-0005 describe la implementación actual | REFUTED | lectura | deriva documental (H-10) |
| 12 | Suite normal 398 pass / 37 skip; typecheck limpio | DEMONSTRATED | `full_suite.txt`, `typecheck.txt` | |
| 13 | SB3: suite 395/33 en su commit | INFERRED | evidencia del autor | no re-ejecutado en `28c2148` |
| 14 | Parser JSON estricto (duplicados, BOM, floats, -0, surrogates, tamaño antes de parsear, profundidad ≤ 8) | DEMONSTRATED | 5/6 mutaciones detectadas | profundidad solo probada con arrays (H-08) |
| 15 | JCS conforme a RFC 8785 en los vectores | DEMONSTRATED | suite + #12 (signing input recomputado) | |
| 16 | Ed25519 conforme a RFC 8032 §7.1 | DEMONSTRATED | #12, verificación independiente 3/3 | |
| 17 | Firma con separación de dominio por tipo | DEMONSTRATED | #12 (la firma no verifica en otro dominio) + mutación detectada | |
| 18 | base64url de la firma solo canónico | DEMONSTRATED | mutación detectada | |
| 19 | Cada clave solo firma los tipos de su rol | DEMONSTRATED | mutación detectada | |
| 20 | Una clave revocada se rechaza | INFERRED | código | sin prueba (mutación superviviente) |
| 21 | Campos desconocidos rechazados (sin comandos, rutas ni flags del comprador) | DEMONSTRATED | mutación detectada | |
| 22 | Replay de submit (nonce) denegado | DEMONSTRATED | suite + mutación M1 del autor | |
| 23 | Nonce de cancel reutilizado con otro cuerpo ⇒ `replay` | INFERRED | código | sin prueba |
| 24 | Idempotencia: mismo id y digest ⇒ mismo trabajo; otro digest ⇒ DENY | DEMONSTRATED | suite + mutación M5 del autor | |
| 25 | Grant de un solo uso | DEMONSTRATED | suite + mutación | pero el espacio de nombres es global (H-07) |
| 26 | Solo el emisor de un grant puede revocarlo | REFUTED | `sb5_falsify_fixture.txt` | H-07 |
| 27 | Grant: firma, emisor, audiencia, caducidad, vida máxima, política, comprador y límites | DEMONSTRATED | 9 mutaciones detectadas | |
| 28 | Un comprador no lee, cancela ni reutiliza lo de otro (IDOR) | DEMONSTRATED | mutación detectada | `status/result` sin transporte autenticado hasta G2 |
| 29 | Solo SUCCEEDED cobra, con el precio limitado por `max_cost` | DEMONSTRATED | 2 mutaciones detectadas | |
| 30 | Un recibo por trabajo | REFUTED | `overflow` en `sb5_falsify_vm.txt` | H-05 |
| 31 | La contabilidad del recibo no depende del huésped | REFUTED | `inflate` | sin broker (H-05) |
| 32 | Una VM nueva por trabajo, destruida en todo estado terminal | REFUTED | `sb5_falsify_vm_cancel_detail.txt` | H-01 |
| 33 | Cancelar o expirar mata a un huésped que no coopera (con la VM ya en READY) | DEMONSTRATED | SB1 `hang`, SB2 forkbomb/cpu, SB3 `infer-hang` | |
| 34 | `reconcile()`/`orphans()` detectan los sobrantes | REFUTED | H-01, H-03 | |
| 35 | «Sin procesos QEMU sobrantes» verificado por proceso en SB2/SB3 | REFUTED | H-06 | lo cubre `reconcile()` |
| 36 | Sin red en la VM (solo `lo`, solo virtio-console, `wget` sin alcance) | DEMONSTRATED | `sb2_observations.json` probe | |
| 37 | Sin disco ni montajes del host | DEMONSTRATED | probe: `blk=` vacío, montajes rootfs/proc/sys/dev | queda un AHCI sin discos |
| 38 | La línea de kernel no lleva secretos ni rutas del host | DEMONSTRATED | `guest_view` | expone el modelo de CPU (H-10) |
| 39 | Límites del scope aplicados (MemoryMax, TasksMax, CPUQuota) | DEMONSTRATED | SB1 #4, SB2 #5 | |
| 40 | `CPUQuota=50%` se respeta | DEMONSTRATED | `measured_cores=0.5` | |
| 41 | El OOM queda aislado en el scope y el host no lo nota | DEMONSTRATED | `sb2_run2_kernel_oom.txt` (CONSTRAINT_MEMCG), MemAvailable 6537→6680 MiB | |
| 42 | La forkbomb se queda en el kernel huésped | DEMONSTRATED | `scope_tasks=4` | |
| 43 | flood/liar/bigout/crash ⇒ FAILED rápido y costo 0 | DEMONSTRATED | 852/754/746/739 ms | |
| 44 | Sin inyección de marcos desde la entrada del comprador | DEMONSTRATED | SB2 `echo` | |
| 45 | Dos inquilinos concurrentes aislados | DEMONSTRATED | SB2 | |
| 46 | Métricas SB1 (arranque p50 770 / p95 914 ms, RSS ~198 MB) | DEMONSTRATED | `sb1_bench.json`: 757/901 ms, 198/202 MB | limpieza 86/105 ms frente a 38/53 (loadavg 2.6) |
| 47 | El huésped no puede elegir modelo, flag ni ruta en el broker | DEMONSTRATED | SB3 VM (`infer-flags`), unitarias + mutación del autor | |
| 48 | Un cómputo por lease; replay sin recalcular | DEMONSTRATED | SB3 VM `infer-twice` | |
| 49 | Los tokens del recibo los mide el broker (modo broker) | DEMONSTRATED | SB3 VM | el costo no depende de ellos |
| 50 | Resultado y cobro ligados al cómputo del broker | REFUTED | `broker_bypassed_by_guest_ok` | H-04; no es bypass de autorización |
| 51 | Caché KV/prefijo por inquilino y tope por inquilino (FakeRuntime) | DEMONSTRATED | unitarias + mutaciones | |
| 52 | El runtime real no reutiliza caché entre inquilinos | INFERRED | código (`cache_prompt:false`, un proceso por llamada) | |
| 53 | Caída del broker falla cerrado: costo 0, un recibo | DEMONSTRATED | SB3 VM | |
| 54 | Carrera cancel corregida (SB3 defecto 2) | DEMONSTRATED | mutación VM detectada | |
| 55 | Carrera tick corregida | INFERRED | código | ninguna prueba la detecta |
| 56 | Runtime real llama.cpp CPU sin red, sin GPU, modelo de solo lectura, «Paris.» | INFERRED | `sb3_real_log.json` íntegro | no re-ejecutado por memoria |
| 57 | `runtime_digest` fija el runtime real | NOT_DEMONSTRATED | `ldd` | no cubre las `.so` (H-09) |
| 58 | SB4: PE32 bajo winrun32 en VM, con recibo; 5 grupos de API | DEMONSTRATED | `sb4_vm_log.json` | |
| 59 | SB4: `sysinfo` de winrun32 es FABRICATED | DEMONSTRATED | 4 CPU / 8192 MiB frente a 1 / 202; constantes en el código fuente | |
| 60 | SB4: el comprador no elige programa ni personalidad | DEMONSTRATED | SB4 #7 + mutación detectada | |
| 61 | La imagen de personalidad no contiene bypass de DRM (requisito del compose) | REFUTED | `sb5_wins_drm_code.txt` | H-02 |
| 62 | Obligaciones de licencia para redistribuir las imágenes, resueltas o documentadas; licencia de Gemma revisada | NOT_DEMONSTRATED | §6 | además: Wine en la VM y Windows real siguen NOT_DEMONSTRATED (como dicen los documentos) |

Conteo por filas: **DEMONSTRATED 44 · INFERRED 7** (#7, #13, #20, #23, #52, #55, #56) **· NOT_DEMONSTRATED 2** (#57, #62) **· REFUTED 9** (#11, #26, #30, #31, #32, #34, #35, #50, #61; #11 es deriva documental, no un fallo de seguridad).
Wine dentro de la VM y Windows real (P2) siguen NOT_DEMONSTRATED como dicen los propios documentos; no se cuentan como filas.

## 6. Licencias (si se distribuyeran las imágenes)

Textos leídos en local (`licenses.txt`). Hoy nada se distribuye: las imágenes viven fuera del repo. Si se distribuyeran:

| Componente | Dónde está | Licencia (texto local) | Obligación al redistribuir |
|---|---|---|---|
| Kernel Ubuntu `7.0.0-44-generic` (vmlinuz) | sb1/ y sb4/ | GPL-2 (`copyright` dentro del `.deb`) | entregar el código fuente correspondiente u oferta escrita (paquete fuente de Ubuntu de esa versión exacta) y el texto GPL |
| busybox-static `1:1.36.1-6ubuntu3.1` | todos los initramfs | GPL-2 | igual: fuente de esa versión y el texto de la licencia; hoy la imagen no lleva ni aviso ni texto |
| glibc i386 `2.39-0ubuntu8.13` (ld-linux, libc, libm) | initramfs-personality | LGPL-2.1+ | fuente (u oferta) de esa versión y el texto LGPL. Al ser bibliotecas compartidas sin modificar, la cláusula de reenlazado se cumple de forma natural |
| WINS `winrun32` | initramfs-personality | MIT | incluir el aviso de copyright y el permiso. `sb4/WINS-LICENSE` existe pero **no está dentro del initramfs**. Además: H-02 (código anti-DRM) |
| `apiprobe-linux` (musl estático), runtime de Zig en winrun32 | initramfs-personality | MIT (musl / Zig std), no verificados con texto local | avisos MIT |
| QEMU 8.2.2 | solo host | GPL-2 | ninguna mientras no se distribuya |
| Wine 9.0 | solo host (oráculo) | LGPL-2.1+ | ninguna mientras no se distribuya |
| llama.cpp | solo host | MIT | aviso, si se distribuye el binario |
| Gemma 3 1B (GGUF) | solo host | metadato `general.license = gemma`, **sin texto local** | **NOT_DEMONSTRATED.** Por lo que sé, sin verificar aquí: los Términos de Gemma permiten el uso comercial, pero obligan a trasladar sus restricciones y su política de uso prohibido a terceros y a entregar copia de los términos. Revisar el texto oficial antes de ofertar inferencia comercial |

## 7. Lo que no pude verificar

- La corrida real de SB3 (llama.cpp + Gemma): memoria insuficiente según la regla del encargo (#56 queda INFERRED).
- La ausencia de vulnerabilidades en QEMU/KVM y los canales laterales: fuera de alcance; el huésped hostil es un script, no un exploit.
- La suite de SB3 en su propio commit (`28c2148`) y los números intermedios de SB3 (395/33).
- Que no haya push en el remoto: solo comprobado con las referencias locales (no usé la red).
- La licencia de Gemma y los avisos MIT de musl/Zig: sin texto local.
- La recuperación tras un reinicio del host o de systemd: no probada.
