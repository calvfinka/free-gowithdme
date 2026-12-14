#!/usr/bin/env bash
# Akses jarak jauh ke router & jaringan rumah lewat Tailscale (tanpa buka port di router).
# Jalankan di perangkat gateway: sudo bash install-remote.sh
# Subnet LAN dideteksi otomatis. Kalau salah: sudo LAN_SUBNET=192.168.1.0/24 bash install-remote.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Jalankan dengan: sudo bash install-remote.sh"; exit 1; }

UP="$(ip route show default | awk '{print $5; exit}')"
[ -n "$UP" ] || { echo ">> Tidak ada koneksi internet (kabel LAN ke modem belum terpasang?)"; exit 1; }
SUBNET="${LAN_SUBNET:-$(ip -4 route show dev "$UP" scope link | awk '$1 ~ /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/ {print $1; exit}')}"
[ -n "$SUBNET" ] || { echo ">> Subnet LAN tidak terdeteksi. Isi manual: sudo LAN_SUBNET=192.168.1.0/24 bash install-remote.sh"; exit 1; }
echo ">> Subnet rumah yang akan dibuka lewat Tailscale: $SUBNET"

# 1. Pasang Tailscale
if ! command -v tailscale >/dev/null 2>&1; then
  apt-get update -y && apt-get install -y curl ca-certificates
  curl -fsSL https://tailscale.com/install.sh | sh
fi

# 2. IP forwarding permanen (dibutuhkan untuk subnet router)
printf 'net.ipv4.ip_forward=1\n' > /etc/sysctl.d/99-wifigw-tailscale.conf
sysctl -p /etc/sysctl.d/99-wifigw-tailscale.conf >/dev/null

# 3. Tamu WiFi gratis tidak boleh menjangkau jaringan Tailscale (100.64.0.0/10)
if [ -f /etc/wifigw.nft ] && ! grep -q '100.64.0.0/10' /etc/wifigw.nft; then
  sed -i 's|169.254.0.0/16 } drop|169.254.0.0/16, 100.64.0.0/10 } drop|' /etc/wifigw.nft
  nft -f /etc/wifigw.nft
  echo ">> Aturan firewall tamu diperbarui"
fi

# 4. Aktifkan. --accept-dns=false: DNS gateway ini dipegang agent.mjs
systemctl enable --now tailscaled
tailscale up --advertise-routes="$SUBNET" --accept-dns=false --hostname=rumah-gateway

cat <<MSG

>> Selesai di sisi perangkat. 3 langkah terakhir (sekali saja):
   1. Buka https://login.tailscale.com/admin/machines
   2. Pada "rumah-gateway": menu ... > Edit route settings > centang $SUBNET.
      Lalu menu ... > Disable key expiry.
   3. Pasang aplikasi Tailscale di HP/laptop kakak, login akun yang sama.
Dari mana pun (4G, kantor), nyalakan Tailscale lalu buka alamat router
(mis. http://192.168.1.1) di browser.
MSG
