# free.gowithdme.com — onboarding WiFi rumahan

> **Tanpa router ke-2:** ikuti `PANDUAN-TANPA-ROUTER-KEDUA.txt` (`gateway/install-hotspot.sh`). Bagian router TP-Link di bawah tidak diperlukan.

Alur: HP tersambung ke WiFi terbuka → DNS agen mengarahkan ke portal → login akun GoWithDME → portal memanggil `wifi_authorize` → agen mendeteksi sesi dan membuka DNS untuk HP itu. Sesi habis setelah 120 menit atau idle 10 menit; konek ulang wajib login lagi.

## 1. Portal (GitHub Pages)
1. Push repo ini ke GitHub, aktifkan Pages (branch `main`, root).
2. DNS domain: `CNAME  free  →  <username>.github.io`. File `CNAME` sudah ada.
3. (Tidak perlu lagi menambah Redirect URL baru: login memakai gowithdme.com/id/login yang sudah terdaftar.)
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

## Alur login (versi login situs utama)
Portal tidak lagi punya form sendiri. Tombol "Login untuk akses gratis" membuka `gowithdme.com/id/login?next=wifi?c=KODE`. Setelah login (Passkey, Google, email, dst.), `auth.js` mengarahkan ke `gowithdme.com/id/wifi?c=KODE`, halaman tulisan tangan di repo utama (`id/wifi.html`) yang memanggil `wifi_authorize`. Agen gateway lalu membuka DNS untuk IP HP itu. Akun tetap login di gowithdme.com.
Catatan: tombol login Facebook/Discord/GitHub/Spotify dan WhatsApp butuh domain luar yang TIDAK ada di walled garden, jadi sebelum WiFi aktif tombol itu gagal. Pakai Passkey, Google, atau email. Membuka domain itu berarti situsnya ikut gratis tanpa login.

## Panel Admin: pantau, tindakan, iklan (v2)
Lihat `UPDATE-V2.txt` untuk urutan pasang. Ringkasnya: `supabase/wifi_admin.sql` (tabel + fungsi), `gateway/agent.mjs` + `gateway/lib.mjs` (melapor tiap 10 detik lewat `wifi_gateway_sync` dan menjalankan aturan admin), dan tab **WiFi Gratis** di repo admin (Langsung, Riwayat, Aturan, Iklan; khusus pemilik).
- Perangkat terdeteksi dari `iw dev wlan0 station dump` (MAC, sinyal, byte) dan DHCP `/var/lib/misc/dnsmasq.leases` (IP, nama HP). Variabel opsional `WIFI_IFACE`, `LEASES_FILE`.
- Tindakan admin lewat database: putuskan = mengakhiri sesi (agen memutus dalam ±3 detik), blokir MAC/domain = dikirim ke agen pada sinkronisasi berikutnya (±10 detik), blokir akun juga menolak `wifi_authorize` (galat `blocked`).
- Iklan portal: tabel `wifi_ads`, tempat `top` dan `login`, dibaca portal dari view `wifi_ads_live`, hitungan tayang/klik lewat `wifi_ad_event` (Do Not Track dihormati).
- Uji: `node tests/wifi-lib.test.mjs`.

## Akses gratis: Search + Browser
Lihat PANDUAN-GRATIS-BROWSER-SEARCH.txt (halaman /gratis/, /search/, /browser/ dan Worker proxy).
