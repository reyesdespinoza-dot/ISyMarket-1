# SB0 — capacidades de virtualización del host (solo lectura)

Fecha: 2026-12-11 10:41 CDMX. Método: comandos de lectura (`ls -l`, `getfacl`, `lsmod`, `/proc/cpuinfo`,
`command -v`, `free`, `df`, `/sys/...`). **No se instaló nada, no se cambiaron grupos ni permisos, no se
arrancó ninguna VM.** Salida cruda: `evidence/icp_g1_20261211/sb0_host_probe.txt` (hash en `SHA256SUMS.txt`).

## Resultado: KVM DISPONIBLE (con condiciones)

| Comprobación | Resultado |
|---|---|
| CPU | AMD Ryzen 5 8645HS, 12 hilos, flag `svm` presente en los 12 |
| Módulos | `kvm_amd` + `kvm` cargados; `nested=1` |
| `/dev/kvm` | `root:kvm 0660` + ACL `user:danny:rw-`. Lectura y escritura OK para el usuario actual |
| Grupo `kvm` | el usuario **no** pertenece; el acceso viene de la ACL de sesión (uaccess de logind) |
| `kvm-ok` | "KVM acceleration can be used" |
| `/dev/vhost-vsock` | existe, `root:kvm 0660`, **sin** ACL para el usuario ⇒ **vsock NO disponible** sin cambiar permisos |
| QEMU | `qemu-system-x86_64` 8.2.2 (Ubuntu) + `qemu-img` instalados |
| Firecracker / jailer / cloud-hypervisor / crosvm / libvirt | **ausentes** |
| bwrap / wine | presentes (`wine64` ausente como nombre aparte) |
| RAM | 15.9 GB total, ~6.7 GB disponibles en el momento de la sonda; swap 20 GB |
| Disco `/` | ~12.9 GB libres de 502 GB |
| cgroup | v2 |
| IOMMU | 31 grupos (no se evaluó aislamiento de la GPU; VFIO queda fuera de alcance) |
| GPU | NVIDIA RTX 4050 Laptop, 6 GB. **No se pasará al huésped** (compose §4) |

## Consecuencias para SB1

1. **QEMU/KVM es el único VMM disponible hoy sin instalar nada.** Firecracker requiere instalación y aprobación.
2. El acceso a KVM depende de la ACL de sesión: un servicio que corra fuera de la sesión gráfica (systemd de sistema, cron)
   **no** lo tendrá. Para un supervisor real haría falta una decisión de permisos que Danny debe tomar.
3. Sin vsock, el canal broker↔huésped de SB1 tendría que ser virtio-serial / chardev con marcos (framed), o
   pedir acceso a `/dev/vhost-vsock` (cambio de permisos ⇒ requiere aprobación).
4. Disco libre (~12.9 GB) y RAM libre (~6.7 GB) limitan SB1 a una imagen mínima (decenas o cientos de MB) y huéspedes de
   ≤512 MB. Cualquier run debe ir bajo `systemd-run --user -p MemoryMax=...` (regla de memoria del host).
5. Personalidad Windows (P1/P2): solo después de una frontera Linux validada; Wine en el host **no** es frontera.

## Próximo gate (SB1) — no ejecutado, pide aprobación

Arrancar con QEMU/KVM un huésped Linux mínimo desechable (overlay `qcow2` sobre base inmutable, `-nic none`,
sin 9p/virtiofs, sin USB/clipboard, `-sandbox on` (seccomp de QEMU), chardev serial con marcos, bajo cgroup de usuario),
ejecutar una tarea benigna fija y destruirlo; medir arranque en frío, RSS y tiempo de limpieza. Requiere descargar o
construir una imagen de huésped: **no se hizo**.
