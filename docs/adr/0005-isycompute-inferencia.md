# ADR-0005 — ISyCompute: inferencia acotada sobre el worker existente

- Estado: PROPUESTO (G0). Nada de esto está implementado.
- Reversibilidad: alta mientras viva en rama propia con `ISYMARKET_COMPUTE=0` por defecto.
- Origen: Compose ICP-001 (memoria `isymarket-isycompute-secure-inference-compose-20261211`).
- Inventario y hallazgos: [`docs/icp/G0_INVENTARIO.md`](../icp/G0_INVENTARIO.md).

## Contexto

Danny quiere que un proveedor alquile inferencia a terceros por HTTPS o SSH sin entregarles shell,
archivos, red ni GPU. ISyMarket ya tiene la cadena que hace falta para trabajos ejecutables:
contrato firmado por ambas partes → grant humano ligado a `contract_id` + `terms_hash` → run con una
operación de una tabla fija → recibo encadenado en la auditoría (`src/worker/`, T18).
Lo que no tiene: un perfil de sandbox capaz de correr un motor de inferencia (H-05, H-06), recibos
firmados (H-03) y un formato canónico certificado (H-04).

## Decisión

1. **Reutilizar, no crear un servicio nuevo.** ICP es un perfil más del worker (`inference/v0`) con
   una sola operación, `inference.generate`. Se reutilizan contratos, grants, `Idempotency-Key`,
   `BUSY` por grant, cancelación, auditoría y MCP. Nada de ICP toca pedidos, tiendas ni pagos.
2. **El cliente nunca aporta código.** La solicitud lleva sólo campos tipados y acotados:
   `model_id`, `max_input_tokens`, `max_output_tokens`, `temperature` (entero en milésimas),
   `timeout_s`, `input`. El argv sale de una tabla fija; el binario y el archivo del modelo se fijan
   por `sha256` en el grant. Rutas, flags, variables de entorno, plugins y URLs no existen en el esquema.
3. **Recibos firmados con Ed25519** (WebCrypto de Bun, sin dependencias). Clave por proveedor,
   `key_id` en el recibo, rotación y revocación como los tokens. La firma prueba *quién* emite el
   recibo, no que el cómputo fue honesto ni que el consumo es real; la oferta lo dice así.
4. **Formato canónico único:** JSON en UTF-8 con las reglas de RFC 8785. Si `canonical()` no pasa
   los vectores de la RFC en G1, se implementa JCS aparte y se versiona como `isymarket.icp/v0`.
   Claves duplicadas, campos desconocidos, no finitos, profundidad > 8 o cuerpo > 64 KiB ⇒ 400 antes
   de tocar la base. Separación de dominio: el texto firmado empieza con `isymarket.icp/v0/<tipo>\n`.
5. **Perfil de sandbox propio, más estricto en lo que importa:** el run corre bajo
   `systemd-run --user --scope` con `MemoryMax`, `CPUQuota`, `TasksMax` (los hilos se cuentan ahí, no
   con `RLIMIT_NPROC`), dentro del mismo `bwrap --unshare-all --clearenv` con el modelo montado sólo
   lectura. Sin GPU en v0: abrir `/dev/nvidia*` dentro del sandbox es otro modelo de amenaza y va en
   su propio gate. El perfil `text-transform` no se relaja.
6. **SSH es transporte, no autorización.** Cuenta sin privilegios dedicada, `ForceCommand` a un
   binario fijo que lee el mismo sobre por stdin, sin TTY, reenvíos, SFTP ni
   `SSH_ORIGINAL_COMMAND`. Sólo en un `sshd` de pruebas aislado (G4); el `sshd` del host no se toca.
7. **Malbolge Crypt es un codec opcional dentro del sobre, nunca la seguridad.** Se reutiliza
   BOLGE-CRYPT (`Malbolge-MB-Database/crypto/`). La seguridad se demuestra con el codec apagado y con
   el codec comprometido. En v0 de producción el único codec es `identity`.
8. **Sin dinero real.** v0 usa cotización y contrato de fixture; ningún cobro sale de lo que declara el proveedor.

## Alternativas descartadas

- **Servicio aparte (ISyCompute fuera de ISyMarket):** duplicaría identidad, grants y auditoría, que
  ya tienen pruebas (T1–T18). Se puede extraer después si hace falta.
- **Dejar que un LLM revise scripts del cliente:** un revisor LLM se puede inyectar; el esquema tipado no.
- **mTLS como identidad:** añade PKI de clientes antes de tener usuarios; los tokens actuales ya
  tienen hash, caducidad y revocación. Queda abierto para proveedores en G4+.
- **Cifrado extremo a extremo (HPKE) en v0:** no protege del proveedor que ejecuta el modelo,
  que es la amenaza que la gente supone resuelta. Se especifica como opcional en G1, sin implementar.

## Consecuencias

- G1 puede empezar sin tocar el worker: esquema, vectores golden, firma y verificación, replay y
  caducidad, todo con un runner falso.
- G3 depende de elegir motor (ISyInfer u otro) y de que corra con `TasksMax` y sin red; si no corre
  así, G3 queda NOT_DEMONSTRATED en vez de relajar el sandbox.
- Abrir esto a terceros por red pública es un gate aparte con aprobación explícita de Danny.

## Gates (de ICP-001 §6, ajustados al inventario)

| Gate | Entrega | Condición de paso |
|---|---|---|
| G0 | este ADR + inventario | revisión de Danny |
| G1 | `docs/icp/SCHEMA.md`, vectores golden, firma/verificación, parser estricto | vectores RFC 8785 y Ed25519 (RFC 8032 §7.1) pasan; mutaciones rechazadas |
| G2 | gateway local + runner falso, 2 compradores / 1 proveedor | IDOR, replay, cancel, crash y reintento sin doble run |
| G3 | motor real local con cgroup | límites medidos bajo carga; cancel mata el árbol |
| G4 | adaptador SSH en `sshd` de pruebas | mismos vectores que HTTPS; PTY, exec y reenvíos negados |
| G5 | BOLGE-CRYPT como codec | ida y vuelta, fuzz del decodificador autenticado, costo p95 contra `identity` |
| G6 | auditoría por otro agente | matriz DEMONSTRATED / NOT_DEMONSTRATED |
