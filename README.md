# free.gowithdme.com — onboarding WiFi rumahan

Alur: HP tersambung ke WiFi terbuka → DNS agen mengarahkan ke portal → login akun GoWithDME → portal memanggil `wifi_authorize` → agen mendeteksi sesi dan membuka DNS untuk HP itu. Sesi habis setelah 120 menit atau idle 10 menit; konek ulang wajib login lagi.

## 1. Portal (GitHub Pages)
1. Push repo ini ke GitHub, aktifkan Pages (branch `main`, root).
2. DNS domain: `CNAME  free  →  <username>.github.io`. File `CNAME` sudah ada.
3. Supabase → Authentication → URL Configuration → Redirect URLs: tambah `https://free.gowithdme.com/**`.
4. Untuk tombol Google: pastikan provider Google aktif (sudah dipakai situs utama).

## 2. Agen gateway (perangkat yang selalu menyala di LAN rumah)
Raspberry Pi / mini PC / laptop lama dengan Node 20+. Beri IP tetap (DHCP reservation di router).
```
cd gateway && sudo node --env-file=.env agent.mjs
```
Isi `PORTAL_IP` dengan IP perangkat itu, dan `ALWAYS_ALLOW_IPS` dengan IP HP/laptop keluarga.

## 3. Router TP-Link
- Buat WiFi tamu/SSID terbuka (tanpa sandi) atau ubah SSID utama.
- DHCP → Primary DNS = IP agen, Secondary DNS dikosongkan.

## Batasan
Ini pembatas berbasis DNS: HP yang mengisi DNS manual (mis. 8.8.8.8) atau memakai DoH bisa melewatinya. Pembatas keras butuh router yang mendukung portal eksternal (TP-Link Omada) atau OpenWrt + openNDS.
Durasi sesi: ubah `ttl_minutes` di tabel `wifi_settings`.

## Pasang agen sebagai layanan (otomatis jalan saat menyala)
Di perangkat Linux (Raspberry Pi OS / Ubuntu / Debian):
```
cd gateway
nano .env          # pastikan PORTAL_IP, GATEWAY_SECRET, ALWAYS_ALLOW_IPS terisi
sudo bash install.sh
sudo journalctl -u wifi-gateway -f     # lihat log
sudo systemctl restart wifi-gateway    # setelah mengubah .env: salin ulang lewat install.sh
```

## Header & ekosistem gratis
Header berlogo GoWithDME (DME oranye `#E4501A`). Di HP: banner, form login, lalu kartu ekosistem berurutan. Di desktop (>=900px): form login menempel di kiri, kartu ekosistem di kanan. Kartu: situs utama, artis, blog, AI, search, browser, docs, template, developer, plus chip halaman situs utama dan tombol ke `gowithdme.com/id/sitemap`. Tidak ada kueri Supabase di footer. Walled garden agen mencakup `gowithdme.com` dan semua subdomainnya. Subdomain admin sengaja tidak ditampilkan.

## Konfirmasi email & persetujuan
- Walled garden bawaan kini juga membuka Gmail, Yahoo, dan Outlook agar pendaftar baru bisa membuka email konfirmasi sebelum WiFi aktif. Email domain lain (mis. email kantor) belum tercakup: tambahkan lewat `WALLED_GARDEN` di `.env` (nilai itu MENGGANTI daftar bawaan, jadi salin seluruh daftar dari `agent.mjs`). Setelah mengubah agent, jalankan ulang `sudo bash install.sh`.
- Form login mewajibkan centang persetujuan Syarat dan Privasi (tautan ke situs utama). Pastikan halaman privasi gowithdme.com menyebut pencatatan email dan waktu sambung WiFi.
