#!/usr/bin/env bash
# Build the SB1 guest: Ubuntu-signed kernel (apt download, no install) + busybox initramfs.
# Output goes OUTSIDE the repo (public repo; ~17 MB kernel): $ISYMARKET_SBX_DIR (default ~/.local/share/isymarket-sbx/sb1).
set -euo pipefail
OUT=${ISYMARKET_SBX_DIR:-$HOME/.local/share/isymarket-sbx/sb1}
PKG=linux-image-7.0.0-44-generic
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT/dl"
cd "$OUT/dl"
ls ${PKG}_*.deb >/dev/null 2>&1 || apt-get download "$PKG"
DEB=$(ls ${PKG}_*.deb | head -1)
WANT=$(apt-cache show "$PKG" | sed -n 's/^SHA256: //p' | head -1)
GOT=$(sha256sum "$DEB" | cut -d' ' -f1)
[ "$WANT" = "$GOT" ] || { echo "kernel .deb sha256 mismatch: $GOT != $WANT" >&2; exit 1; }
rm -rf "$OUT/x" && mkdir -p "$OUT/x" && dpkg-deb -x "$DEB" "$OUT/x"
cp "$OUT"/x/boot/vmlinuz-* "$OUT/vmlinuz"
build_initrd() { # $1 = agent script, $2 = output name
  local R; R=$(mktemp -d "$OUT/rootfs.XXXX")
  mkdir -p "$R"/{bin,dev,proc,sys,tmp}
  cp "$(command -v busybox)" "$R/bin/busybox"
  install -m 0755 "$1" "$R/init"
  # Reproducible-ish archive: fixed mtimes, sorted names, numeric owner 0.
  find "$R" -exec touch -h -d @0 {} +
  (cd "$R" && find . -print0 | LC_ALL=C sort -z | cpio --null -o -H newc -R 0:0 --reproducible 2>/dev/null | gzip -n -9 > "$OUT/$2")
  rm -rf "$R"
}
build_initrd "$HERE/guest/init" initramfs.cpio.gz
build_initrd "$HERE/guest/init_hostile" initramfs-hostile.cpio.gz   # SB2 tests only
rm -rf "$OUT/x"
cd "$OUT"
sha256sum vmlinuz initramfs.cpio.gz initramfs-hostile.cpio.gz "dl/$DEB" | tee MANIFEST.sha256
{ echo "busybox $(busybox | head -1)"; echo "kernel_deb_sha256_apt=$WANT"; } > MANIFEST.txt
