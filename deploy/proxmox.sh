#!/usr/bin/env bash
# Run on the Proxmox host. Makes one container named zer0 and installs ZER0 in it.
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/Ichilka/ZER0/main/deploy/proxmox.sh)"
# If that container exists, ZER0 inside it is updated. Nothing else on the host is changed.
# To update a container that this script did not make: CTID=105 bash proxmox.sh
# Options: CTID, IP (like 192.168.1.33/24, else DHCP), GATEWAY, STORAGE, TEMPLATES, BRIDGE, CORES, MEMORY (MB), DISK (GB). Example: STORAGE=local-zfs bash proxmox.sh
set -euo pipefail
command -v pct >/dev/null && [ "$(id -u)" = 0 ] || { echo "Run this as root on the Proxmox host."; exit 1; }
PACKAGE="${PACKAGE:-$PWD/zer0.tar.gz}"
STORAGE="${STORAGE:-local-lvm}" TEMPLATES="${TEMPLATES:-local}" BRIDGE="${BRIDGE:-vmbr0}"
CORES="${CORES:-4}" MEMORY="${MEMORY:-4096}" DISK="${DISK:-24}"
# The name alone is not enough: another container could be called zer0 too.
found="$(grep -lE '^tags:.*\bzer0-app\b' /etc/pve/lxc/*.conf 2>/dev/null | head -1 || true)"
if [ -n "${CTID:-}" ] && [ -f "/etc/pve/lxc/$CTID.conf" ]; then
  pct exec "$CTID" -- test -d /opt/zer0/app || { echo "Container $CTID exists but ZER0 isn't running in it. Nothing was changed."; exit 1; }
  found="/etc/pve/lxc/$CTID.conf"
fi
NET="name=eth0,bridge=$BRIDGE,ip=${IP:-dhcp}${GATEWAY:+,gw=$GATEWAY}"

echo "Proxmox: $(pveversion)"
echo "Processor: $(lscpu | sed -n 's/^Model name: *//p' | head -1), $(nproc) threads, AVX2: $(grep -qw avx2 /proc/cpuinfo && echo yes || echo no)"
echo "Memory: $(free -h | awk '/^Mem:/ {print $2 " total, " $7 " free"}')"
if [ -n "$found" ]; then
  CTID="$(basename "$found" .conf)"
  echo "This updates ZER0 in container $CTID. Your notes and chats stay."
else
  CTID="${CTID:-$(pvesh get /cluster/nextid)}"
  pvesm status --storage "$STORAGE" >/dev/null || { echo "Storage $STORAGE not found. Choose one from: pvesm status"; exit 1; }
  echo "This makes container $CTID (zer0): Debian 13, unprivileged, $CORES cores, $MEMORY MB memory, $DISK GB on $STORAGE, network $BRIDGE, address ${IP:-by DHCP}, starts with the server."
fi
read -r -p "Continue? Type yes: " ok
[ "$ok" = yes ] || { echo "Nothing was changed."; exit 0; }

if [ -z "$found" ]; then
  pveam update >/dev/null || echo "Part of the template list did not refresh. Going on with what is there."
  template="$(pveam available --section system | awk '$2 ~ /^debian-13-standard_.*_amd64\.tar\./ {print $2}' | sort -V | tail -1)"
  [ -n "$template" ] || { echo "No Debian 13 template. Update Proxmox first."; exit 1; }
  pveam list "$TEMPLATES" | grep -q "$template" || pveam download "$TEMPLATES" "$template"
  pct create "$CTID" "$TEMPLATES:vztmpl/$template" --hostname zer0 --tags zer0-app --unprivileged 1 --features nesting=1,keyctl=1 \
    --cores "$CORES" --memory "$MEMORY" --swap 1024 --rootfs "$STORAGE:$DISK" --net0 "$NET" --onboot 1 --timezone host --dev0 /dev/net/tun
fi
[ "$(pct status "$CTID")" = "status: running" ] || pct start "$CTID"
for _ in $(seq 30); do pct exec "$CTID" -- getent hosts deb.debian.org >/dev/null 2>&1 && break; sleep 2; done
pct exec "$CTID" -- sh -c 'apt-get update -qq && apt-get install -y -qq curl ca-certificates >/dev/null && curl -fsSL https://raw.githubusercontent.com/Ichilka/ZER0/main/install.sh | bash'
# So ZER0 can show commands with your container's number in them.
pct exec "$CTID" -- sh -c "sed -i '/^ZER0_CTID=/d' /etc/zer0.env && echo ZER0_CTID=$CTID >> /etc/zer0.env && systemctl restart zer0"
echo
echo "Next, one at a time:"
echo "  pct exec $CTID -- zer0 connect"
echo "  pct exec $CTID -- zer0 code"
