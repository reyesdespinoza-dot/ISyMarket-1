#!/bin/busybox sh
# NOTE: the username in the dmesg grep below was redacted to <user> for publication; the run used the real login name.
# SB5 AUDITOR test-only guest. Never production. Modes via icp.mode (set by the auditor test, not a buyer).
/bin/busybox --install -s /bin
mount -t proc proc /proc
mount -t sysfs sys /sys
mount -t devtmpfs dev /dev
arg() { sed -n "s/.*$1=\([A-Za-z0-9._:-]*\).*/\1/p" /proc/cmdline; }
JOB=$(arg icp.job); MODE=$(arg icp.mode)
CH=/dev/hvc0
i=0; while [ ! -c $CH ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done
exec 3<>$CH
stty raw -echo -onlcr <&3 2>/dev/null || stty -F $CH raw -echo -onlcr
echo "ICP1 READY $JOB net=$(ls /sys/class/net | tr '\n' ',') blk=none kernel=$(uname -r)" >&3
reply() { echo "ICP1 OK $JOB $2 $3 $(printf '%s' "$1" | base64 -w0)" >&3; }
while read -r magic op job maxout b64 <&3; do
  case "$MODE" in
    serialflood) (while :; do cat /bin/busybox > /dev/ttyS0; done) & sleep 600 ;;
    inflate) reply "x" 9007199254740991 1 ;;
    overflow) reply "x" 99999999999999999999 1 ;;
    sees)
      cmd=$(cat /proc/cmdline)
      fw=$(ls /sys/firmware/qemu_fw_cfg/by_name 2>/dev/null | tr '\n' ',')
      fwopt=$(find /sys/firmware/qemu_fw_cfg/by_name -name raw 2>/dev/null | sed 's#/sys/firmware/qemu_fw_cfg/by_name/##' | tr '\n' ',')
      dmi=$(for f in sys_vendor product_name product_version board_name bios_vendor bios_version chassis_vendor product_serial product_uuid; do printf '%s=%s;' $f "$(cat /sys/class/dmi/id/$f 2>/dev/null)"; done)
      cpu=$(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2)
      flags=$(grep -m1 '^flags' /proc/cpuinfo | wc -w)
      hyp=$(grep -c hypervisor /proc/cpuinfo)
      ports=$(ls /dev | grep -E '^(hvc|vport|ttyS)' | tr '\n' ',')
      vports=$(ls /sys/class/virtio-ports 2>/dev/null | tr '\n' ',')
      host=$(dmesg 2>/dev/null | grep -ci -e <user> -e /home/)
      home=$(grep -c /home/ /proc/cmdline)
      reply "cmdline=$cmd|fw_cfg=$fw|fw_cfg_files=$fwopt|dmi=$dmi|cpu=$cpu|cpu_flags=$flags|hypervisor_flag=$hyp|ports=$ports|virtio_ports=$vports|dmesg_home_hits=$host|cmdline_home=$home" 0 0 ;;
    *) echo "ICP1 ERR $JOB bad_mode" >&3 ;;
  esac
done
poweroff -f
