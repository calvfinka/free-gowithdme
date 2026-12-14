#!/usr/bin/env bash
# Mode TANPA router ke-2: perangkat ini memancarkan WiFi gratis sendiri.
# Internet masuk lewat kabel LAN ke modem. Jalankan: sudo bash install-hotspot.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Jalankan dengan: sudo bash install-hotspot.sh"; exit 1; }
cd "$(dirname "$0")"
IF="${WIFI_IFACE:-wlan0}"
SSID="${SSID:-GoWithDME Free}"

[ -f .env ] || { cp .env.example .env; echo ">> Isi dulu: nano .env (lalu jalankan lagi)"; exit 1; }
grep -q 'ISI_DARI_FILE' .env && { echo ">> GATEWAY_SECRET di .env belum diisi"; exit 1; }
grep -q '^PORTAL_IP=10.42.0.1$' .env || { echo ">> Di .env, PORTAL_IP harus 10.42.0.1"; exit 1; }
[ -e "/sys/class/net/$IF" ] || { echo ">> Kartu WiFi $IF tidak ada. Cek: ip link, lalu WIFI_IFACE=nama sudo -E bash install-hotspot.sh"; exit 1; }
UP="$(ip route show default | awk '{print $5; exit}')"
[ -n "$UP" ] && [ "$UP" != "$IF" ] || { echo ">> Colok dulu kabel LAN ke modem (internet tidak boleh lewat $IF)"; exit 1; }

apt-get update -y
apt-get install -y hostapd dnsmasq nftables iw rfkill
iw list | grep -qE '^\s*\* AP$' || { echo ">> Kartu WiFi ini tidak mendukung mode AP"; exit 1; }

# Lepaskan kartu WiFi dari pengelola jaringan bawaan
if systemctl is-active --quiet NetworkManager; then
  mkdir -p /etc/NetworkManager/conf.d
  printf '[keyfile]\nunmanaged-devices=interface-name:%s\n' "$IF" > /etc/NetworkManager/conf.d/wifigw.conf
  systemctl reload NetworkManager
fi
if [ -f /etc/dhcpcd.conf ] && ! grep -q "^denyinterfaces $IF" /etc/dhcpcd.conf; then
  echo "denyinterfaces $IF" >> /etc/dhcpcd.conf
  systemctl restart dhcpcd 2>/dev/null || true
fi

cat > /etc/hostapd/hostapd.conf <<CONF
interface=$IF
driver=nl80211
ssid=$SSID
country_code=ID
hw_mode=g
channel=6
ieee80211n=1
wmm_enabled=1
auth_algs=1
ap_isolate=1
CONF
[ -f /etc/default/hostapd ] && sed -i 's|^#\?DAEMON_CONF=.*|DAEMON_CONF="/etc/hostapd/hostapd.conf"|' /etc/default/hostapd

# dnsmasq hanya DHCP (port=0), DNS dipegang agent.mjs
cat > /etc/dnsmasq.d/wifigw.conf <<CONF
port=0
interface=$IF
bind-interfaces
dhcp-range=10.42.0.10,10.42.0.200,255.255.255.0,1h
dhcp-option=option:router,10.42.0.1
dhcp-option=option:dns-server,10.42.0.1
CONF

# Aturan jaringan: NAT, paksa DNS ke gateway, tamu tidak bisa ke jaringan rumah
cat > /etc/wifigw.nft <<CONF
table inet wifigw
delete table inet wifigw
table inet wifigw {
  chain pre { type nat hook prerouting priority dstnat;
    iifname "$IF" udp dport 53 redirect to :53
  }
  chain post { type nat hook postrouting priority srcnat;
    ip saddr 10.42.0.0/24 oifname != "$IF" masquerade
  }
  chain fwd { type filter hook forward priority filter;
    iifname "$IF" meta nfproto ipv6 drop
    iifname "$IF" ip daddr { 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, 100.64.0.0/10 } drop
    iifname "$IF" meta l4proto { tcp, udp } th dport { 53, 853 } drop
  }
  chain in { type filter hook input priority filter;
    iifname "$IF" udp dport { 53, 67 } accept
    iifname "$IF" tcp dport 80 accept
    iifname "$IF" drop
  }
}
CONF

cat > /etc/systemd/system/wifigw-net.service <<CONF
[Unit]
Description=Jaringan hotspot WiFi gratis
After=network.target
Before=hostapd.service dnsmasq.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/bin/env rfkill unblock wifi
ExecStart=/usr/bin/env ip link set $IF up
ExecStart=/usr/bin/env ip addr replace 10.42.0.1/24 dev $IF
ExecStart=/usr/bin/env sysctl -w net.ipv4.ip_forward=1
ExecStart=/usr/bin/env nft -f /etc/wifigw.nft

[Install]
WantedBy=multi-user.target
CONF

systemctl daemon-reload
systemctl unmask hostapd
systemctl enable wifigw-net hostapd dnsmasq

# Pasang agen (Node, DNS, pengalih) selagi belum mengubah WiFi
bash ./install.sh

systemctl restart wifigw-net
systemctl restart hostapd dnsmasq
echo
echo ">> Selesai. WiFi \"$SSID\" seharusnya sudah muncul."
