#!/usr/bin/env bash
# SB4 Wine oracle (EXPERIMENTAL): runs the SAME apiprobe32.exe under the host's Wine as a differential reference
# (WINS treats Wine as its oracle). NOT a personality and NOT inside the VM: Wine is ~1.2 GB and the SB1 guest is
# RAM-only with no disk. Isolation here is bubblewrap (no network, tmpfs HOME/TMP, read-only host) + a memory cap.
# Prints the probe JSON line on stdout. Usage: wine_oracle.sh <dir-with-apiprobe32.exe>
set -euo pipefail
D=$(cd "$1" && pwd)
timeout 180 systemd-run --user --scope -q -p MemoryMax=2G -p MemorySwapMax=0 \
  bwrap --unshare-all --die-with-parent --ro-bind / / --tmpfs /tmp --tmpfs /home --tmpfs /run/user \
  --ro-bind "$D" /tmp/probe --dev /dev --proc /proc \
  --setenv HOME /home/sbx --setenv USER sbx --setenv LOGNAME sbx --setenv WINEPREFIX /tmp/pfx --setenv WINEDEBUG -all \
  --unsetenv DISPLAY --unsetenv WAYLAND_DISPLAY \
  sh -c 'mkdir -p /home/sbx && cp /tmp/probe/apiprobe32.exe /tmp/ && cd /tmp && wine /tmp/apiprobe32.exe' 2>/dev/null \
  | grep '^{"probe":"apiprobe/v0"' | tail -1
