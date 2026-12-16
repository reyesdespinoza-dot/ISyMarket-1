# SB4 — Personalidad de sistema operativo dentro de la frontera VM (EXPERIMENTAL)

Fecha: 2026-12-11. Rama local `docs/icp-g0-20261211`, sin push. No conectado a `src/api`, `src/worker` ni pagos.

## Qué es y qué no es

Una **personalidad** es el programa con el que el huésped responde a la operación tipada `GEN`. No es una
frontera de seguridad ni da privilegios: la frontera sigue siendo la de SB1/SB2 (KVM + QEMU `-sandbox on` +
scope systemd con MemoryMax 512M, sin swap, 64 tareas; sin red, sin disco, sin carpetas del host).

- **P0 `linux-minimal`** (línea base): `apiprobe.c` compilado estático para Linux (musl).
- **P1 `win-compat`**: el **mismo** `apiprobe.c` compilado como PE32 (solo `kernel32`, `-nostdlib`), ejecutado
  dentro de la VM por **WINS `winrun32`** (cargador PE i386 en Zig, licencia MIT), compilado desde el commit
  fijado de WINS `a0e77650e729081b789fd755c7b8ebf4ff863059` con los flags de `tools/separation_gate.sh`.
- **Oráculo Wine 9.0** (Ubuntu, LGPL): mismo `.exe`, en el **host**, dentro de bubblewrap (sin red, HOME/TMP en
  tmpfs, host de solo lectura, MemoryMax 2G). Es referencia diferencial, no personalidad.

La personalidad la elige el operador (`QemuBackend({ personality })` → `icp.personality=` en la línea de
comandos del kernel). El comprador no envía programas: su entrada `GEN` solo se usa para el encuadre; el huésped
ejecuta siempre el mismo binario fijo. Un valor fuera de la lista se rechaza antes de arrancar la VM.

## Por qué WINS y no Wine dentro de la VM

| Opción | Tamaño medido | Cabe en el huésped SB1 (RAM, sin disco, 256 MiB)? |
|---|---|---|
| WINS `winrun32` + glibc i386 (ld-linux, libc, libm) | 9.4 MB + 3.6 MB; initramfs total 5.4 MB comprimido | Sí |
| Wine 9.0 (`/usr/lib/x86_64-linux-gnu/wine` 639 MB + `/usr/lib/i386-linux-gnu/wine` 546 MB) | ~1.2 GB sin prefijo | No sin añadir un disco de solo lectura al huésped |

Wine en la VM queda **NOT_DEMONSTRATED**; el siguiente paso sería un disco virtio-blk de solo lectura con
overlay en RAM, que cambia la superficie de SB1 (hoy `blk=none`) y requiere repetir SB2.

## Programa de prueba (benigno)

`sbx/personality/apiprobe.c`, una sola salida JSON. Solo toca su propio archivo temporal y su memoria.

| Grupo | Win32 | Linux |
|---|---|---|
| version | `GetVersionExA`, `GetVersion` | `uname` |
| sysinfo | `GetSystemInfo`, `GlobalMemoryStatusEx` | `sysconf` |
| memory | `VirtualAlloc` 16 MiB + toque por página, `HeapAlloc` con ceros | `mmap`, `calloc` |
| tempfile | `GetTempPathA`, `CreateFileA`, `WriteFile`, `ReadFile`, `GetFileSize`, `DeleteFileA`, reapertura → error 2 | `open/write/read/unlink`, errno 2 |
| threads | 4 × `CreateThread`, `InterlockedExchangeAdd`, `WaitForSingleObject`, `GetExitCodeThread`, TIDs distintos | `pthread_create/join` |
| getprocaddress_unknown_is_null | `GetProcAddress` de un nombre inexistente debe dar NULL | — |

En Win32 todas las APIs (salvo 5 imports estáticos) se resuelven con `GetProcAddress`, así que una API ausente
aparece como `missing` en el informe en vez de abortar la carga.

## Resultado (3 corridas, `ICP_SB4=1`, 7/7 cada una)

| Check | Linux (VM) | win-compat (VM) | Wine (host) | Nota |
|---|---|---|---|---|
| version | DEMONSTRATED | DEMONSTRATED | DEMONSTRATED | winrun32 dice NT 6.1.7601 (Windows 7 SP1); Wine dice 6.2.9200 (sin manifiesto). Cadena de identidad, no un kernel Windows. |
| sysinfo | DEMONSTRATED | **FABRICATED** | DEMONSTRATED | winrun32 afirma 4 CPU / 8192 MiB; el kernel del huésped midió 1 CPU / 202 MiB. |
| memory | DEMONSTRATED | DEMONSTRATED | DEMONSTRATED | |
| tempfile | DEMONSTRATED | DEMONSTRATED | DEMONSTRATED | winrun32 devuelve `/tmp/` (ruta POSIX, ignora `TMP`); Wine devuelve `C:\users\…\Temp\`. |
| threads | DEMONSTRATED | DEMONSTRATED | DEMONSTRATED | 4 hilos reales, códigos de salida y suma correctos. |
| getprocaddress_unknown_is_null | — | DEMONSTRATED | DEMONSTRATED | |

Medidas por VM: arranque hasta READY 767–887 ms; VmHWM de QEMU 220–225 MB; 0 archivos sobrantes en el
directorio del trabajo; `reconcile()` vacío y sin procesos QEMU tras cada prueba. Suite normal 398/398
(37 omitidas, opt-in); regresión SB1 4/4.

## Hallazgos

1. **El binario `WINS/bin/winrun32` (sin rastrear en git, del 2026-11-08) está desfasado respecto al código.**
   Con él: `GetProcAddress` de un nombre desconocido devuelve un stub en vez de NULL (llamarlo con `stdcall`
   corrompió la pila del probe), `GetTempPathA` no existe (tempfile FAILED) y `CreateThread` no ejecuta el
   hilo (suma 0). Salida cruda: `evidence/icp_sb4_20261211/stale_winrun32.txt`. Compilado desde `a0e7765`, ambas
   cosas funcionan. Por eso SB4 compila `winrun32` desde un commit fijado y no usa el binario suelto.
2. **winrun32 inventa la identidad de la máquina** (`GetSystemInfo`/`GlobalMemoryStatusEx` constantes). No es
   un problema de seguridad, pero un programa que dimensione hilos o memoria con esos valores pediría 4 CPU y
   8 GiB dentro de una VM de 1 CPU y ~200 MiB: el límite del scope lo contendría (SB2), el programa no.
3. **`GetTempPathA` de winrun32 ignora `TMP`** y escribe en `/tmp/` del huésped. Dentro de la VM desechable no
   sale de la frontera, pero el archivo no queda en el directorio del trabajo.
4. winrun32 escribe ~67 líneas de diagnóstico por ejecución en stderr (incluye volcados de SteamDRM): el agente
   solo devuelve el recuento, no el contenido.

## Matriz de afirmaciones

| Afirmación | Estado |
|---|---|
| Una VM SB1 ejecuta un PE32 propio bajo WINS `winrun32` y devuelve un recibo firmado | DEMONSTRATED (3/3) |
| 5 grupos de API benignos funcionan bajo winrun32 (version, memory, tempfile, threads, GetProcAddress) | DEMONSTRATED |
| `sysinfo` de winrun32 refleja la máquina real | REFUTED (valores fijos) |
| El comprador no puede elegir el programa ni la personalidad | DEMONSTRATED (entrada hostil → mismo programa; personalidad desconocida → rechazo antes de arrancar) |
| Wine dentro de la VM | NOT_DEMONSTRATED (no cabe sin disco; ver arriba) |
| PE64 / `winrun64` en la VM | NOT_DEMONSTRATED (`winrun64` enlaza libX11 y glibc x86-64; no probado) |
| Compatibilidad Windows general, Windows 10/11, GUI, red, registro | NOT_DEMONSTRATED; no se afirma |
| Windows real con licencia (P2) | NOT_DEMONSTRATED; no se usó ninguna imagen de Windows |
| La personalidad añade aislamiento | No aplica: la personalidad no es frontera |
| Usuario dedicado / jailer para QEMU | Pendiente (requiere sudo y aprobación) |

## Reproducir

```bash
bash sbx/build_personality.sh                      # fuera del repo: ~/.local/share/isymarket-sbx/sb4
bash sbx/personality/wine_oracle.sh ~/.local/share/isymarket-sbx/sb4 > /ruta/wine_oracle.json
ICP_SB4=1 ICP_SB4_ORACLE=/ruta/wine_oracle.json ICP_SB4_LOG=/ruta/vm_run.json \
  PEY_MODE=fixture bun test tests/icp_sb4_personality.test.ts
```

Evidencia: `evidence/icp_sb4_20261211/` (`SHA256SUMS.txt`). Los binarios (kernel, initramfs, winrun32, probes)
quedan fuera del repo; sus hashes están en `MANIFEST.sha256` y el contenido del initramfs en `ROOTFS.sha256`.
