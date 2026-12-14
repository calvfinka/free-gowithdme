// Agen gateway WiFi (Node 20+, tanpa dependensi). Jalankan: sudo node --env-file=.env agent.mjs
import dgram from "node:dgram";
import http from "node:http";
import { randomBytes } from "node:crypto";

const E = process.env, list = (s) => (s || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
const C = {
  sb: E.SUPABASE_URL, key: E.SUPABASE_ANON_KEY, secret: E.GATEWAY_SECRET,
  portalIp: E.PORTAL_IP, portalUrl: E.PORTAL_URL || "https://free.gowithdme.com",
  upstream: E.UPSTREAM_DNS || "1.1.1.1", idleMs: (+E.IDLE_MINUTES || 10) * 60000,
  allowIps: list(E.ALWAYS_ALLOW_IPS),
  wall: list(E.WALLED_GARDEN || "free.gowithdme.com,gowithdme.com,supabase.co,cdn.jsdelivr.net,accounts.google.com,gstatic.com,googleapis.com,gmail.com,google.com,googleusercontent.com,yahoo.com,yimg.com,outlook.com,live.com,office.com,office365.com,microsoft.com,microsoftonline.com,msftauth.net"),
};
if (!C.sb || !C.key || !C.secret || !C.portalIp) { console.error("Isi .env dulu (lihat .env.example)"); process.exit(1); }

// alamat cek internet Android: sengaja TIDAK digratiskan agar popup login muncul
const probes = ["connectivitycheck.gstatic.com", "connectivitycheck.android.com", "clients3.google.com"];
const clients = new Map(); // ip -> { code, exp, last }
const newCode = () => randomBytes(8).toString("hex");
const get = (ip) => { let c = clients.get(ip); if (!c) clients.set(ip, (c = { code: newCode(), exp: 0, last: 0 })); return c; };
const open = (c) => c.exp > Date.now();
const log = (...a) => console.log(new Date().toISOString(), ...a);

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
    const q = parse(msg), c = get(r.address);
    const walled = !probes.includes(q.name) && C.wall.some((d) => q.name === d || q.name.endsWith("." + d));
    if (C.allowIps.includes(r.address) || walled || open(c)) {
      if (open(c)) c.last = Date.now();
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
  if (open(c) || C.allowIps.includes(ip)) { res.writeHead(200, { "content-type": "text/plain" }); return res.end("Success"); }
  res.writeHead(302, { location: `${C.portalUrl}/?c=${c.code}`, "cache-control": "no-store" }); res.end();
}).listen(80, () => log("HTTP pengalih aktif di :80"));

const rpc = (fn, body) => fetch(`${C.sb}/rest/v1/rpc/${fn}`, {
  method: "POST", headers: { apikey: C.key, authorization: `Bearer ${C.key}`, "content-type": "application/json" }, body: JSON.stringify(body),
});
function reset(ip, c, why) { log("putus", ip, why); c.code = newCode(); c.exp = 0; c.last = 0; }

setInterval(async () => {
  try {
    const codes = [...clients.values()].map((c) => c.code);
    if (!codes.length) return;
    const r = await rpc("wifi_gateway_poll", { p_secret: C.secret, p_codes: codes });
    if (!r.ok) return log("poll gagal", r.status);
    const m = new Map((await r.json()).map((x) => [x.code, Date.parse(x.expires_at)]));
    for (const [ip, c] of clients) {
      const e = m.get(c.code);
      if (e) { if (!c.exp) { log("masuk", ip); c.last = Date.now(); } c.exp = e; }
      else if (c.exp) reset(ip, c, "sesi habis/diakhiri");
    }
  } catch (e) { log("poll error", e.message); }
}, 3000);

setInterval(async () => {
  for (const [ip, c] of clients) {
    if (open(c) && Date.now() - c.last > C.idleMs) {
      await rpc("wifi_gateway_end", { p_secret: C.secret, p_code: c.code }).catch(() => {});
      reset(ip, c, "idle, wajib login lagi");
    }
  }
}, 30000);
