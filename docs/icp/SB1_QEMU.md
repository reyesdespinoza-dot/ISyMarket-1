# SB1 — huésped QEMU/KVM desechable por trabajo (aprobado por Danny 2026-12-11)

Estado: **experimento local**, sin conexión a `src/api`, sin puertos, sin dinero, sin GPU, sin modelo real.
Código: `src/icp/qemu_backend.ts` (implementa `SandboxBackend`), `sbx/build_guest.sh`, `sbx/guest/init`, `sbx/sb1_bench.ts`.
Pruebas: `tests/icp_sb1_qemu.test.ts`, que solo corre con `ICP_SB1=1` y guest construido; en la suite normal se salta.
Evidencia: `evidence/icp_sb1_20261211/` (hashes en `SHA256SUMS.txt`).

## Huésped

| Pieza | Origen | Verificación |
|---|---|---|
| Kernel | `linux-image-7.0.0-44-generic` de Ubuntu vía `apt-get download` (sin instalar) | SHA-256 del `.deb` = el de los metadatos firmados de apt (`7abe2cbe…`) |
| Userland | `busybox` estático del host | copiado al initramfs; versión en `guest_MANIFEST.txt` |
| Agente | `sbx/guest/init` (PID 1, sh de busybox) | solo entiende `ICP1 GEN <job> <max_out> <b64>`; job distinto o línea inválida ⇒ `ICP1 ERR` |
| Imagen | initramfs en RAM, sin disco | `guest_MANIFEST.sha256` |

Los binarios del huésped (unos 17 MB) viven fuera del repo, en `~/.local/share/isymarket-sbx/sb1/`, porque el repo es público.

## Frontera aplicada por trabajo

- Una VM nueva por trabajo (`prepare`) que se destruye al terminar en cualquier estado terminal (`destroy`). No se reutiliza estado entre inquilinos.
- QEMU: `-machine q35,accel=kvm`, `-nodefaults`, `-no-user-config`, `-nic none`, sin disco ni 9p/virtiofs ni USB, `-display none`,
  `-sandbox on,obsolete=deny,elevateprivileges=deny,spawn=deny,resourcecontrol=deny` (seccomp de QEMU).
- Cada VM corre en su scope de usuario `icp-<pid>-<n>-<job>.scope`, con `MemoryMax=512M`, `MemorySwapMax=0`, `TasksMax=64` y `CPUQuota=100%`/vCPU.
  La prueba lee estos valores del scope vivo.
- Canal: virtio-console sobre un socket unix dentro de un directorio por trabajo (0700, en `$XDG_RUNTIME_DIR`). Las líneas tienen tope de 64 KiB y, si se excede, se corta.
  La identidad del trabajo la fija el supervisor en la línea de kernel (`icp.job=`), no el huésped.
- El auto-reporte del huésped (`net=lo, blk=none`) se registra y se comprueba, pero **no es autoridad**: la ausencia de red y disco la garantizan los flags de QEMU.
- Cancelación y expiración: `systemctl --user stop` del scope exacto creado por el backend, luego SIGKILL si hiciera falta. Funciona aunque el huésped no coopere (prueba `hang`).
- `reconcile()` busca VMs, directorios y scopes sobrantes de este proceso. Tras cada prueba y benchmark: **ninguno**.

## Mediciones (10 trabajos seguidos, `bun run sbx/sb1_bench.ts 10`, loadavg ~1.6)

| Métrica | p50 | p95 |
|---|---|---|
| Arranque en frío hasta READY | 770 ms | 914 ms |
| Ejecución GEN (ida y vuelta por el canal) | 5 ms | 12 ms |
| Limpieza (stop scope + borrar directorio) | 38 ms | 53 ms |
| Trabajo completo (`runNext`) | 818 ms | 970 ms |
| RSS pico de QEMU (VmHWM) | ~198 MB | ~200 MB |

Huésped con 256 MiB y 1 vCPU. La salida (`fake:<modelo>:<sha256(entrada)[0:16]> t0..`) se calcula **dentro** de la VM.
No hay modelo: el arranque domina el costo; con inferencia real habrá que medir otra vez (SB3).

## Lo que SB1 NO demuestra

- Que QEMU/KVM no tenga fugas: confiamos en su modelo de seguridad (configuración soportada, sin dispositivos extra), no lo probamos.
- Las pruebas negativas de SB2 (canarios de secretos, PID/CPU/disco agotados, dos inquilinos hostiles, entradas adversarias por el canal): **pendientes**.
- Aislamiento de canal lateral, confidencialidad frente al proveedor, cómputo honesto.
- Operación como servicio: el acceso a `/dev/kvm` viene de la ACL de sesión (ver `SB0_HOST.md`). Fuera de la sesión no funcionaría.
- Los `cgroup` limitan QEMU + RAM del huésped. Una salida de la VM seguiría limitada por el usuario `danny`, no por un usuario dedicado: no hay jailer todavía.

## Siguiente gate: SB2, pide aprobación

Pruebas negativas autorizadas sobre esta misma VM, con datos sintéticos:
- canarios de secretos en el host, que no deben aparecer;
- agotamiento de memoria, PIDs, CPU y salida en el huésped;
- líneas hostiles y oversize por el canal;
- caída del huésped a mitad de trabajo;
- dos inquilinos concurrentes;
- verificar que no queden procesos, scopes ni directorios huérfanos.

Por separado hay una decisión de producto pendiente: usuario dedicado o jailer para QEMU.
