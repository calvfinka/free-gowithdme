#!/usr/bin/env bash
# Pasang agen WiFi sebagai layanan. Jalankan dari folder gateway: sudo bash install.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Jalankan dengan: sudo bash install.sh"; exit 1; }
cd "$(dirname "$0")"

[ -f .env ] || { cp .env.example .env; echo ">> .env belum ada. Isi dulu: nano .env  (lalu jalankan installer lagi)"; exit 1; }
grep -q 'ISI_DARI_FILE' .env && { echo ">> GATEWAY_SECRET di .env belum diisi. Edit: nano .env"; exit 1; }

# 1. Node 20+
need_node=1
if command -v node >/dev/null 2>&1; then
  [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] && need_node=0
fi
if [ $need_node = 1 ]; then
  echo ">> Memasang Node 20..."
  apt-get update -y && apt-get install -y curl ca-certificates
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
NODE_BIN="$(command -v node)"

# 2. Bebaskan port 53 kalau dipakai systemd-resolved (Ubuntu/Debian tertentu)
if systemctl is-active --quiet systemd-resolved 2>/dev/null; then
  mkdir -p /etc/systemd/resolved.conf.d
  printf '[Resolve]\nDNSStubListener=no\n' > /etc/systemd/resolved.conf.d/wifigw.conf
  systemctl restart systemd-resolved
  ln -sf /run/systemd/resolve/resolv.conf /etc/resolv.conf
fi

# 3. Pasang file
id wifigw >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin wifigw
mkdir -p /opt/wifi-gateway
cp agent.mjs /opt/wifi-gateway/agent.mjs
cp .env /opt/wifi-gateway/.env
chown -R root:wifigw /opt/wifi-gateway
chmod 750 /opt/wifi-gateway; chmod 640 /opt/wifi-gateway/.env

# 4. Layanan
sed "s|NODE_BIN|$NODE_BIN|" wifi-gateway.service > /etc/systemd/system/wifi-gateway.service
systemctl daemon-reload
systemctl enable wifi-gateway
systemctl restart wifi-gateway
sleep 2
systemctl --no-pager --lines=8 status wifi-gateway || true
echo
echo "Selesai. Lihat log langsung: sudo journalctl -u wifi-gateway -f"
