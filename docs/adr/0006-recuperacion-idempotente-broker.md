# ADR 0006: recuperación idempotente de sesiones en el broker ICP

Estado: **ACEPTADO por Danny (2026-12-11).** Fases 1-3 implementadas; ver sección "Estado de implementación".
Fecha: 2026-12-11. Base: `docs/icp-g0-20261211` @ `fdcd3b1` (SB5 committed).

## Contexto

Danny pidió un monitor que reconecte sesiones caídas sin repetir operaciones, sin consumir recursos dos veces y sin permitir que un corte provocado genere trabajo nuevo. El compose `isymarket-icp-session-recovery-monitor-compose-20261211` acota el alcance al broker ICP (`src/icp/broker.ts`) y pide auditar antes de cambiar código.

## Hallazgos de la auditoría (solo lectura, verificados en disco)

- **Identidad de sesión:** no hay sesión de cliente. La unidad es el **lease** (`issueLease`, emitido por el supervisor). No existe un concepto de conexión que reabrir.
- **Idempotencia actual, en memoria:** por lease, `s.done` (resultado final) y `s.inflight` (llamada en curso).
  - Mismo digest tras completar: devuelve la misma respuesta con `replayed: true`, sin recalcular ni volver a medir.
  - Mismo digest en vuelo: se une a la promesa en curso (deduplicación).
  - Digest distinto: `lease_exhausted`.
  - `busy` no gasta el lease.
- **Fencing:** `epoch`. `crash()` incrementa el epoch; los leases anteriores responden `lease_unknown`. Nada se re-ejecuta.
- **Persistencia:** ninguna, a propósito (`broker.ts`, comentario de `crash()`: "Nothing is persisted on purpose (fail closed)").
- **Pruebas actuales:** `tests/icp_sb3_broker.test.ts`, 29/29 pasan (`PEY_MODE=fixture bun test tests/icp_sb3_broker.test.ts`). Cubren replay, digest distinto, crash a mitad de llamada, cancelación, runtime roto, `busy` y concurrencia.

## Brecha real

1. **Operación completada, respuesta perdida, broker reiniciado.** El resultado y el uso medido viven solo en memoria. Tras el reinicio, el cliente recibe `lease_unknown`: no se re-ejecuta (bien), pero **no puede recuperar la respuesta ni queda constancia durable del uso que debió facturarse**. Esto no está cubierto por ninguna prueba.
2. **Crash durante la llamada.** Hoy: `broker_unavailable`, nada medido. Correcto para el cómputo, pero el proveedor pudo haber ejecutado antes del crash. Sin registro durable no se puede distinguir "no ejecutado" de "ejecutado sin registro" (debería ser `UNKNOWN / RECONCILIATION_REQUIRED`).
3. **Sin reconexión posible.** Recuperar la respuesta tras reinicio exige persistencia de `done` y de `usage`, indexada por `(lease_id, digest)`. Eso cambia la semántica de autoridad y de almacenamiento.

## Decisión propuesta

- **No** añadir reconexión automática ahora. Sin persistencia no hay nada seguro que reanudar.
- Si Danny aprueba, implementar en fases:
  1. Registro durable de `(lease_id, digest, estado, reply, usage)` en escritura atómica **antes** de responder. Estados: `RUNNING`, `DONE`, `DENIED`, `UNKNOWN`.
  2. Al arrancar: los `RUNNING` pasan a `UNKNOWN` (`RECONCILIATION_REQUIRED`). Nunca se reejecutan automáticamente.
  3. Replay de `DONE` con el mismo digest tras reinicio, sin recalcular ni volver a medir.
  4. Fencing por `epoch` persistido, para que un lease anterior no actúe.
- Reintentos del cliente: backoff con jitter, tope de intentos y de ventana total, y rate limit por tenant. No se aceptan operaciones acumuladas durante una desconexión.

## Consecuencias

- Añade persistencia (fichero o SQLite) al broker: cambio de superficie y de dependencias.
- No toca WINS ni el parche de SteamDRM.
- No resuelve H-01 de SB5 (cancelación durante `prepare()`), que es un problema del supervisor de VM y tiene su propio arreglo.

## Pruebas requeridas antes de dar por buena la reconexión

- Completar, perder respuesta, reiniciar: replay sin recalcular y uso registrado una vez.
- Crash durante la llamada: estado `UNKNOWN`, sin reejecución automática.
- Lease de epoch anterior: `lease_unknown`.
- Ráfaga de reconexiones: número de ejecuciones y de mediciones igual al de operaciones únicas.

## Estado de implementación (2026-12-11)

| Fase | Qué | Dónde | Prueba |
|---|---|---|---|
| 1 | Resultados durables (SQLite), replay tras reinicio, RUNNING huérfano => UNKNOWN, epoch persistido, release cerrado | `src/icp/broker.ts` (`journal`) | `tests/icp_sb6_journal.test.ts` (7) |
| 2 | `status()` solo lectura; monitor de recuperación: verificar antes de reintentar, backoff con jitter, ventana, bucket por tenant | `src/icp/broker.ts`, `src/icp/recovery.ts` | `tests/icp_sb6_recovery.test.ts` (11) incl. tormenta de 200 clientes |
| 3 | `reconcile()` solo operador: `not_executed` => denegación terminal; `executed` => respuesta del proveedor medida una vez | `src/icp/broker.ts` | `tests/icp_sb6_recovery.test.ts` |
| 4 | Límite por tenant: bucket en el cliente (`src/icp/recovery.ts`) y admisión concurrente por tenant en el broker (`maxTenantConcurrency`, sin consumir lease) | `src/icp/broker.ts`, `src/icp/recovery.ts` | `tests/icp_sb6_recovery.test.ts`: tormenta con tenant acaparador; control negativo sin límite FALLA |

Cierre de hallazgos SB5:
- **H-01** (cancelar durante `prepare()`): arreglado en `src/icp/qemu_backend.ts` con `cancelJob(job_id)`. Prueba VM real: `tests/icp_sb6_cancel_prepare.test.ts` (opt-in `ICP_SB6_VM=1`).
- **H-02** (parche SteamDRM en WINS): retirado en WINS `0d56719`. SB4 reconstruida con ese pin: 0 cadenas SteamDRM (antes 2), pruebas VM 7/7. Evidencia: `evidence/icp_sb6_drmfix_20261211/`.

Fuera de alcance de este ADR (sin cambios):
- El journal no está conectado a `src/api`. ICP sigue siendo experimental y local.
- `reconcile()` es una API para operador, no una herramienta de línea de comandos.
- Ninguna reconexión toca la sesión Steam de WINS.
