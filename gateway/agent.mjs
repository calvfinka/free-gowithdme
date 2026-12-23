// Agen gateway WiFi v2 (Node 20+, tanpa dependensi). Jalankan: sudo node --env-file=.env agent.mjs
// Selain pembatas DNS + login, agen ini melaporkan perangkat tersambung ke Supabase tiap 10 detik (wifi_gateway_sync)
// dan menjalankan aturan dari Panel Admin > WiFi Gratis (blokir perangkat/domain, domain tambahan, batas idle).
import dgram from "node:dgram";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseLeases, parseStations, matchDomain, countDomain, nxdomain, buildDevices } from "./lib.mjs";

const E = process.env, list = (s) => (s || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
const cleanList = (a) => (Array.isArray(a) ? a : []).map((x) => String(x || "").toLowerCase().trim()).filter((x) => /^[a-z0-9]([a-z0-9.-]{0,98}[a-z0-9])?$/.test(x)).slice(0, 500);
const C = {
  sb: E.SUPABASE_URL, key: E.SUPABASE_ANON_KEY, secret: E.GATEWAY_SECRET,
  portalIp: E.PORTAL_IP, portalUrl: E.PORTAL_URL || "https://free.gowithdme.com",
  upstream: E.UPSTREAM_DNS || "1.1.1.1", idleMs: (+E.IDLE_MINUTES || 10) * 60000,
  allowIps: list(E.ALWAYS_ALLOW_IPS),
  iface: E.WIFI_IFACE || "wlan0", leasesFile: E.LEASES_FILE || "/var/lib/misc/dnsmasq.leases",
  wall: list(E.WALLED_GARDEN || "free.gowithdme.com,gowithdme-proxy.calvfinka.workers.dev,dme-ai.calvfinka.workers.dev,gowithdme.com,dme.my.id,supabase.co,cdn.jsdelivr.net,accounts.google.com,gstatic.com,googleapis.com,gmail.com,google.com,googleusercontent.com,yahoo.com,yimg.com,outlook.com,live.com,office.com,office365.com,microsoft.com,microsoftonline.com,msftauth.net"),
  // dari Panel Admin (diperbarui tiap sinkronisasi):
  logDomains: true, blockMacs: new Set(), blockDomains: [], allowDomains: [],
};
if (!C.sb || !C.key || !C.secret || !C.portalIp) { console.error("Isi .env dulu (lihat .env.example)"); process.exit(1); }

// alamat cek internet Android: sengaja TIDAK digratiskan agar popup login muncul
const probes = ["connectivitycheck.gstatic.com", "connectivitycheck.android.com", "clients3.google.com"];
const clients = new Map(); // ip -> { code, exp, last, seen, dns, blocked, domains, rx0, tx0 }
const started = Date.now();
let leases = { byMac: new Map(), byIp: new Map() }, stations = [];
const pendEnded = [], pendEvents = [];
const newCode = () => randomBytes(8).toString("hex");
const fresh = () => ({ code: newCode(), exp: 0, last: 0, seen: 0, dns: 0, blocked: 0, domains: new Map(), rx0: null, tx0: null });
const get = (ip) => { let c = clients.get(ip); if (!c) clients.set(ip, (c = fresh())); return c; };
const open = (c) => c.exp > Date.now();
const log = (...a) => console.log(new Date().toISOString(), ...a);
const macOf = (ip) => leases.byIp.get(ip) || "";
const isBlocked = (ip) => { const m = macOf(ip); return !!m && C.blockMacs.has(m); };
function ev(kind, ip, c, detail) { if (pendEvents.length < 300) pendEvents.push({ kind, code: c && c.code, mac: macOf(ip), ip, detail: detail || {} }); }

function parse(b) {
  let o = 12; const l = [];
  while (b[o]) { const n = b[o++]; l.push(b.toString("latin1", o, o + n)); o += n; }
  return { name: l.join(".").toLowerCase(), type: b.readUInt16BE(o + 1), end: o + 5 };
}

const sock = dgram.createSocket("udp4");
function forward(msg, r) {
  const u = dgram.createSocket("udp4"), t = setTimeout(() => u.close(), 4000);
  u.on("message", (a) => { sock.send(a, r.port, r.address); clearTimeout(t); u.close(); });
  u.send(msg, 53, C.upstream);
}
sock.on("message", (msg, r) => {
  try {
    if (msg.length < 17) return;
    const q = parse(msg), c = get(r.address), now = Date.now();
    c.seen = now;
    const always = C.allowIps.includes(r.address);
    // perangkat diblokir admin, atau domain diblokir admin: jawab NXDOMAIN
    if (!always && (isBlocked(r.address) || matchDomain(q.name, C.blockDomains))) {
      c.blocked++; return sock.send(nxdomain(msg, q.end), r.port, r.address);
    }
    const walled = !probes.includes(q.name) && (matchDomain(q.name, C.wall) || matchDomain(q.name, C.allowDomains));
    if (always || walled || open(c)) {
      if (open(c)) {
        c.last = now;
        // nama domain hanya dicatat untuk sesi yang sudah login dan menyetujui syarat (ringkasan per domain induk, tanpa waktu per permintaan)
        if (q.type === 1) { c.dns++; if (C.logDomains) countDomain(c.domains, q.name); }
      }
      return forward(msg, r);
    }
    const isA = q.type === 1, out = Buffer.alloc(q.end + (isA ? 16 : 0));
    msg.copy(out, 0, 0, q.end);
    out.writeUInt16BE(0x8180, 2); out.writeUInt16BE(1, 4); out.writeUInt16BE(isA ? 1 : 0, 6);
    out.writeUInt16BE(0, 8); out.writeUInt16BE(0, 10);
    if (isA) {
      let o = q.end;
      out.writeUInt16BE(0xc00c, o); out.writeUInt16BE(1, o + 2); out.writeUInt16BE(1, o + 4);
      out.writeUInt32BE(5, o + 6); out.writeUInt16BE(4, o + 10);
      C.portalIp.split(".").forEach((n, i) => (out[o + 12 + i] = +n));
    }
    sock.send(out, r.port, r.address);
  } catch (e) { /* abaikan paket rusak */ }
});
sock.bind(53, () => log("DNS aktif di :53, portal", C.portalIp));

http.createServer((req, res) => {
  const ip = (req.socket.remoteAddress || "").replace("::ffff:", ""), c = get(ip);
  if (!C.allowIps.includes(ip) && isBlocked(ip)) { res.writeHead(403, { "content-type": "text/plain; charset=utf-8" }); return res.end("Perangkat ini diblokir dari WiFi GoWithDME."); }
  if (open(c) || C.allowIps.includes(ip)) { res.writeHead(200, { "content-type": "text/plain" }); return res.end("Success"); }
  res.writeHead(302, { location: `${C.portalUrl}/?c=${c.code}`, "cache-control": "no-store" }); res.end();
}).listen(80, () => log("HTTP pengalih aktif di :80"));

const rpc = (fn, body) => fetch(`${C.sb}/rest/v1/rpc/${fn}`, {
  method: "POST", headers: { apikey: C.key, authorization: `Bearer ${C.key}`, "content-type": "application/json" }, body: JSON.stringify(body),
});
function reset(ip, c, why, kind) {
  log("putus", ip, why);
  pendEnded.push({ code: c.code, reason: why });
  ev(kind || "putus", ip, c, { alasan: why, dns: c.dns });
  Object.assign(c, fresh(), { seen: c.seen });
}

// ---- sesi: cek kode yang sudah disahkan di Supabase tiap 3 detik ----
setInterval(async () => {
  try {
    const codes = [...clients.values()].map((c) => c.code);
    if (!codes.length) return;
    const r = await rpc("wifi_gateway_poll", { p_secret: C.secret, p_codes: codes });
    if (!r.ok) return log("poll gagal", r.status);
    const m = new Map((await r.json()).map((x) => [x.code, Date.parse(x.expires_at)]));
    for (const [ip, c] of clients) {
      const e = m.get(c.code);
      if (e) {
        if (!c.exp) {
          if (isBlocked(ip)) {   // login sah, tetapi perangkatnya diblokir admin
            await rpc("wifi_gateway_end", { p_secret: C.secret, p_code: c.code }).catch(() => {});
            reset(ip, c, "perangkat diblokir", "ditolak"); continue;
          }
          log("masuk", ip); c.last = Date.now();
          const st = stations.find((s) => s.mac === macOf(ip)); c.rx0 = st ? st.rx : 0; c.tx0 = st ? st.tx : 0;
          ev("masuk", ip, c, {});
        }
        c.exp = e;
      } else if (c.exp) reset(ip, c, "sesi habis/diakhiri");
    }
  } catch (e) { log("poll error", e.message); }
}, 3000);

// ---- idle: putuskan yang diam terlalu lama ----
setInterval(async () => {
  for (const [ip, c] of clients) {
    if (open(c) && Date.now() - c.last > C.idleMs) {
      await rpc("wifi_gateway_end", { p_secret: C.secret, p_code: c.code }).catch(() => {});
      reset(ip, c, "idle, wajib login lagi", "idle");
    }
  }
  for (const [ip, c] of clients) if (!open(c) && c.seen < Date.now() - 864e5) clients.delete(ip);   // buang klien lama agar memori tidak membengkak
}, 30000);

// ---- perangkat tersambung: baca DHCP + kartu WiFi, lapor, lalu terapkan aturan admin ----
const run = (cmd, args) => new Promise((res) => execFile(cmd, args, { timeout: 3000 }, (e, out) => res(e ? "" : out)));
async function snapshot() {
  const [lt, st] = await Promise.all([readFile(C.leasesFile, "utf8").catch(() => ""), run("iw", ["dev", C.iface, "station", "dump"])]);
  leases = parseLeases(lt); stations = parseStations(st);
}
function apply(cfg) {
  if (!cfg || typeof cfg !== "object") return;
  if (+cfg.idle_minutes > 0) C.idleMs = +cfg.idle_minutes * 60000;
  C.logDomains = cfg.log_domains !== false;
  C.blockMacs = new Set((cfg.block_macs || []).map((x) => String(x).toLowerCase()));
  C.blockDomains = cleanList(cfg.block_domains);
  C.allowDomains = cleanList(cfg.allow_domains);
}
let first = true;
async function sync() {
  try {
    await snapshot();
    if (first) { first = false; ev("gateway_mulai", "", null, { versi: "2", iface: C.iface }); }
    const report = {
      v: 2, devices: buildDevices({ stations, leases, clients, now: Date.now(), logDomains: C.logDomains }),
      ended: pendEnded.slice(0, 100), events: pendEvents.slice(0, 100),
      stats: { uptime_s: Math.round((Date.now() - started) / 1000), clients: clients.size, node: process.version, iface: C.iface, versi: "2" },
    };
    const r = await rpc("wifi_gateway_sync", { p_secret: C.secret, p_report: report });
    if (!r.ok) return log("sync gagal", r.status, r.status === 404 ? "(jalankan supabase/wifi_admin.sql)" : "");
    pendEnded.splice(0, report.ended.length); pendEvents.splice(0, report.events.length);
    apply(await r.json());
  } catch (e) { log("sync error", e.message); }
}
setInterval(sync, 10000); sync();
setInterval(() => snapshot().catch(() => {}), 5000);
