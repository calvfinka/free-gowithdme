// Fungsi murni untuk agen gateway (tanpa jaringan/berkas), diuji di tests/wifi-lib.test.mjs.

const MAC = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;
export const isMac = (s) => MAC.test(String(s || ""));

// Akhiran dua tingkat yang umum di Indonesia dan beberapa negara lain, supaya "shopee.co.id" tidak terpotong jadi "co.id".
const SLD = new Set(["co.id", "or.id", "ac.id", "go.id", "web.id", "my.id", "sch.id", "biz.id", "net.id", "mil.id", "desa.id", "co.uk", "com.au", "co.jp", "com.sg", "com.my", "co.nz", "co.in", "com.br"]);

/* Nama domain induk (untuk ringkasan "situs yang dibuka"): rr3---sn.googlevideo.com -> googlevideo.com */
export function baseDomain(name) {
  const l = String(name || "").toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  if (l.length <= 2) return l.join(".");
  return l.slice(SLD.has(l.slice(-2).join(".")) ? -3 : -2).join(".");
}

/* Cocok bila name sama dengan domain atau subdomainnya */
export const matchDomain = (name, list) => list.some((d) => name === d || name.endsWith("." + d));

/* /var/lib/misc/dnsmasq.leases: "<kedaluwarsa> <mac> <ip> <nama atau *> <id klien>" -> Map mac -> {ip, hostname} dan ip -> mac */
export function parseLeases(text) {
  const byMac = new Map(), byIp = new Map();
  for (const line of String(text || "").split("\n")) {
    const p = line.trim().split(/\s+/);
    if (p.length < 4 || !isMac(p[1].toLowerCase())) continue;
    const mac = p[1].toLowerCase(), host = p[3] === "*" ? "" : p[3].slice(0, 60);
    byMac.set(mac, { ip: p[2], hostname: host });
    byIp.set(p[2], mac);
  }
  return { byMac, byIp };
}

/* Keluaran `iw dev wlan0 station dump`. rx = diterima dari HP (unggah), tx = dikirim ke HP (unduh). */
export function parseStations(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text || "").split("\n")) {
    const m = raw.match(/^Station\s+([0-9a-fA-F:]{17})/);
    if (m) { cur = { mac: m[1].toLowerCase(), rx: 0, tx: 0, signal: null, connected_s: 0, inactive_ms: 0 }; out.push(cur); continue; }
    if (!cur) continue;
    const kv = raw.match(/^\s+([a-z ]+):\s+(-?\d+)/);
    if (!kv) continue;
    const v = +kv[2];
    if (kv[1] === "rx bytes") cur.rx = v;
    else if (kv[1] === "tx bytes") cur.tx = v;
    else if (kv[1] === "signal") cur.signal = v;
    else if (kv[1] === "connected time") cur.connected_s = v;
    else if (kv[1] === "inactive time") cur.inactive_ms = v;
  }
  return out;
}

/* Hitung satu nama untuk ringkasan klien. Batas 400 nama agar memori tetap kecil. */
export function countDomain(map, name) {
  const b = baseDomain(name);
  if (!b) return;
  if (map.has(b)) map.set(b, map.get(b) + 1);
  else if (map.size < 400) map.set(b, 1);
}
export const topN = (map, n = 30) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, c]) => [k, c]);

/* Balasan NXDOMAIN untuk pertanyaan DNS (domain diblokir / perangkat diblokir) */
export function nxdomain(msg, qEnd) {
  const out = Buffer.alloc(qEnd);
  msg.copy(out, 0, 0, qEnd);
  out.writeUInt16BE(0x8183, 2);
  out.writeUInt16BE(1, 4); out.writeUInt16BE(0, 6); out.writeUInt16BE(0, 8); out.writeUInt16BE(0, 10);
  return out;
}

/* Susun daftar perangkat untuk dilaporkan ke Supabase.
   stations: hasil parseStations; leases: hasil parseLeases; clients: Map ip -> {code, exp, last, dns, blocked, domains(Map), rx0, tx0}
   Perangkat tanpa kartu WiFi (mode non-hotspot) tetap dilaporkan bila baru terlihat di DNS (seen dalam 5 menit). */
export function buildDevices({ stations, leases, clients, now, logDomains = true }) {
  const rows = [], used = new Set();
  const make = (mac, ip, st) => {
    const c = ip ? clients.get(ip) : null, open = !!(c && c.exp > now);
    let rx = st ? st.rx : 0, tx = st ? st.tx : 0;
    if (open && st) {   // hitung hanya sejak sesi login dibuka; sambung ulang WiFi mengosongkan penghitung kartu
      if (c.rx0 == null || rx < c.rx0) c.rx0 = 0;
      if (c.tx0 == null || tx < c.tx0) c.tx0 = 0;
      rx -= c.rx0; tx -= c.tx0;
    }
    return {
      mac, ip: ip || "", hostname: (mac && leases.byMac.get(mac)?.hostname) || "",
      signal: st ? st.signal : null, connected_s: st ? st.connected_s : 0, inactive_ms: st ? st.inactive_ms : 0,
      rx: open ? Math.max(0, rx) : 0, tx: open ? Math.max(0, tx) : 0,
      code: open ? c.code : null, exp: open ? new Date(c.exp).toISOString() : null,
      dns: c ? c.dns : 0, dns_blocked: c ? c.blocked : 0, top: open && logDomains && c.domains ? topN(c.domains) : [],
    };
  };
  for (const st of stations) {
    used.add(st.mac);
    rows.push(make(st.mac, leases.byMac.get(st.mac)?.ip || "", st));
  }
  for (const [ip, c] of clients) {
    const mac = leases.byIp.get(ip);
    if (!mac || used.has(mac) || !(c.seen > now - 300000)) continue;
    used.add(mac);
    rows.push(make(mac, ip, null));
  }
  return rows;
}
