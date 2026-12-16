#!/usr/bin/env bash
# SB4: build the personality guest (EXPERIMENTAL, local only). Reuses the SB1 kernel (sha256-checked against
# the SB1 manifest) and adds ONE initramfs carrying two fixed personalities:
#   linux-minimal : static musl build of sbx/personality/apiprobe.c (baseline)
#   win-compat    : WINS winrun32 (MIT, Zig i386 PE loader, built here from a pinned WINS commit) running the
#                   PE32 build of the same apiprobe.c. Wine is NOT in the guest (~1.2 GB; see docs/icp/SB4_PERSONALIDAD.md).
# The buyer never sends a program: the guest runs only these files. Output stays OUTSIDE the repo.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
SB1=${ISYMARKET_SBX_DIR:-$HOME/.local/share/isymarket-sbx/sb1}
OUT=${ISYMARKET_SBX4_DIR:-$HOME/.local/share/isymarket-sbx/sb4}
WINS=${WINS_REPO:-$HOME/Development/ISyCo Git/WINS}
WINS_COMMIT=${WINS_COMMIT:-0d56719c5365f15ca0e621932c2411f0b7a00593}  # SB6: DRM-free (a0e7765 had the SteamDRM byte patch, H-02)
ZIG=${ZIG:-zig}
mkdir -p "$OUT"
# 1. kernel: same bytes as SB1
(cd "$SB1" && sha256sum -c --quiet <(grep ' vmlinuz$' MANIFEST.sha256))
cp "$SB1/vmlinuz" "$OUT/vmlinuz"
# 2. winrun32 from the pinned commit (git archive: the WINS working tree is not touched); shipped flags
#    from WINS tools/separation_gate.sh. --image-base 0x2000000 is load-bearing there.
rm -rf "$OUT/wins-src" && mkdir -p "$OUT/wins-src"
git -C "$WINS" archive "$WINS_COMMIT" native | tar -x -C "$OUT/wins-src"
git -C "$WINS" show "$WINS_COMMIT:LICENSE" > "$OUT/WINS-LICENSE"
(cd "$OUT/wins-src/native" && "$ZIG" build-exe winrun32.zig -target x86-linux-gnu.2.39 -mcpu=i386 \
   -O ReleaseFast -lc -dynamic --image-base 0x2000000 --name winrun32 -femit-bin="$OUT/winrun32")
rm -rf "$OUT/wins-src"
# 3. the probe, twice from one source
ZL=$("$ZIG" env | sed -n 's/.*lib_dir[^"]*"\([^"]*\)".*/\1/p' | head -1)
"$ZIG" cc -target x86-windows-gnu -O2 -fno-builtin -nostdlib -isystem "$ZL/libc/include/any-windows-any" \
  -Wl,--entry=entry -Wl,--subsystem,console "$HERE/personality/apiprobe.c" -lkernel32 -o "$OUT/apiprobe32.exe"
rm -f "$OUT/apiprobe32.pdb"
"$ZIG" cc -target x86_64-linux-musl -O2 -static -s "$HERE/personality/apiprobe.c" -o "$OUT/apiprobe-linux"
# 4. initramfs: busybox + agent + both personalities + i386 glibc for winrun32 (ldd-resolved, read from the host)
R=$(mktemp -d "$OUT/rootfs.XXXX")
mkdir -p "$R"/{bin,dev,proc,sys,tmp,lib,opt/wins,opt/probe}
cp "$(command -v busybox)" "$R/bin/busybox"
install -m 0755 "$HERE/guest/init_personality" "$R/init"
install -m 0755 "$OUT/winrun32" "$R/opt/wins/winrun32"
install -m 0644 "$OUT/apiprobe32.exe" "$R/opt/probe/apiprobe32.exe"
install -m 0755 "$OUT/apiprobe-linux" "$R/opt/probe/apiprobe-linux"
for lib in $(ldd "$OUT/winrun32" | awk '/=>/ {print $3} /ld-linux/ {print $1}' | grep '^/'); do
  mkdir -p "$R$(dirname "$lib")"; cp -L "$lib" "$R$lib"
done
find "$R" -exec touch -h -d @0 {} +
(cd "$R" && find . -print0 | LC_ALL=C sort -z | cpio --null -o -H newc -R 0:0 --reproducible 2>/dev/null | gzip -n -9 > "$OUT/initramfs-personality.cpio.gz")
(cd "$R" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum) > "$OUT/ROOTFS.sha256"
rm -rf "$R"
cd "$OUT"
sha256sum vmlinuz initramfs-personality.cpio.gz winrun32 apiprobe32.exe apiprobe-linux WINS-LICENSE | tee MANIFEST.sha256
{ echo "busybox $(busybox | head -1)"; echo "wins_commit=$WINS_COMMIT"; echo "zig $("$ZIG" version)";
  echo "glibc_i386 $(dpkg-query -W -f='${Version}' libc6:i386)"; } > MANIFEST.txt
