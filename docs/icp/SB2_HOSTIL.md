# SB2 — pruebas negativas contra la frontera QEMU/KVM de SB1 (aprobado por Danny 2026-12-11)

Estado: **experimento local con datos sintéticos.** El adversario es nuestra propia imagen de huésped de prueba;
no se atacó el host real ni a terceros. Sin red, sin dinero, sin GPU.
Código: `sbx/guest/init_hostile` (imagen `initramfs-hostile.cpio.gz`, **solo pruebas**; la imagen de producción
`initramfs.cpio.gz` ya no tiene ningún modo de mal comportamiento), `tests/icp_sb2_hostile.test.ts`, que solo corre con `ICP_SB2=1`.
Evidencia: `evidence/icp_sb2_20261211/` (hashes en `SHA256SUMS.txt`).

## Resultado: 10 de 10, estable en 3 corridas seguidas, sin sobrantes

| Prueba | Qué hace el huésped hostil | Resultado observado |
|---|---|---|
| probe | inspecciona lo que ve | red: solo `lo`. virtio: solo `0x0003` (consola). Sin discos (`blk=` vacío). Montajes: rootfs/proc/sys/dev. Canario del host: 0 archivos, 0 en cmdline. `wget` al gateway típico de QEMU: `noreach` |
| two tenants | dos VMs a la vez, cada una con su secreto | cada una ve solo su secreto; `other_tenant=none`; PIDs y scopes distintos; ambas destruidas |
| flood | escribe sin fin al canal sin salto de línea | corte a 64 KiB, FAILED en ~0.75 s, costo 0 |
| liar | responde con otro `job_id` | FAILED, costo 0 |
| bigout | salida de 40 KB > `output_bytes` (32 KiB) | FAILED `output_limit`, costo 0 |
| crash | panic del kernel huésped a mitad de trabajo | canal cerrado ⇒ FAILED en ~0.76 s (no espera al deadline), costo 0 |
| oom | huésped de 1 GiB llena su RAM; scope con `MemoryMax=512M` | el kernel mata **solo ese QEMU** (`CONSTRAINT_MEMCG`, anon-rss 522 364 kB ≤ 524 288 kB, ver `kernel_oom.txt`). systemd: `Result=oom-kill`. MemAvailable del host sin caída. FAILED, costo 0 |
| forkbomb | bomba de procesos dentro del huésped | queda dentro del kernel huésped: el scope del host tiene 4 tareas (límite 64). El trabajo termina EXPIRED en el deadline, costo 0 |
| cpu | 3 bucles ocupados; `CPUQuota=50%` | medido 0.503 núcleos durante 3 s |
| echo | entrada del comprador con `\n`, `ICP1 OK …`, `\r`, NUL, Unicode y emoji | no hay inyección de marcos (la entrada viaja en base64). La salida coincide con la entrada sin el NUL, que el shell del huésped descarta |

Después de cada prueba se comprueba que no queden scopes `icp-*` (incluidos los `failed`), directorios por trabajo ni procesos QEMU.

## Defectos que SB2 encontró y se corrigieron

1. **Scope `failed` huérfano.** Cuando el OOM del cgroup mata a QEMU, systemd deja el scope en estado `failed` aunque no
   tenga procesos, y `reconcile()` no lo veía. Quedó uno de una corrida temprana; se limpió con `reset-failed` sobre ese nombre exacto.
   Ahora `destroy()` siempre hace `reset-failed` de su propio scope.
2. **Carrera al cerrar.** El canal se cierra antes de que el proceso termine y systemd registre el veredicto. Primero leíamos
   `Result=success` y `exited_before_kill=false` en un OOM real. Ahora, si el canal se cerró solo, el supervisor espera
   hasta 2 s a que muera el QEMU antes de leer el veredicto. Si el corte fue nuestro por exceso de salida, no espera.
3. **Medición de memoria.** `VmRSS` incluye ~22 MB de páginas compartidas del binario de QEMU que no se cobran igual al
   cgroup. Se mide `RssAnon`. La prueba de que se alcanzó el tope es el OOM del kernel, no el muestreo.
4. **Imagen de producción con modo de prueba.** SB1 tenía `icp.mode=hang` en la imagen normal. Se separó en una imagen de prueba aparte.

## Lo que SB2 NO demuestra

- Que QEMU/KVM no tenga vulnerabilidades: el huésped hostil es un script, no un exploit. Confiamos en el modelo de seguridad de QEMU con configuración soportada.
- Superficie restante del huésped: la máquina `q35` trae controlador SATA AHCI (sin discos), puentes PCI y SMBus.
  **Recomendación:** probar `-machine microvm` (solo virtio-mmio) para reducirla.
- QEMU corre como el usuario `danny`: si alguien escapara del VMM, tendría los permisos de `danny`. Falta usuario dedicado o jailer. Es decisión de Danny.
- Canal lateral, confidencialidad frente al proveedor, cómputo honesto: igual que antes, no cubiertos.
- El acceso a `/dev/kvm` sigue dependiendo de la sesión gráfica (SB0).

## Siguiente gate: SB3, requiere aprobación

Dispositivo lógico de inferencia. Primero un broker fake y luego un runtime CPU aprobado, del lado del host y fuera
del huésped, con grant/lease/cuotas, caches separados por inquilino y sin GPU en el huésped. Antes conviene decidir el usuario dedicado para QEMU.
