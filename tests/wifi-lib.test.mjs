// Jalankan: node tests/wifi-lib.test.mjs — memeriksa fungsi murni agen gateway. Tanpa dependensi.
import assert from "node:assert";
import { baseDomain, matchDomain, parseLeases, parseStations, countDomain, topN, nxdomain, buildDevices, isMac } from "../gateway/lib.mjs";
let n = 0; const t = (name, fn) => { try { fn(); n++; console.log("ok  " + name); } catch (e) { console.error("GAGAL " + name + "\n  " + e.message); process.exitCode = 1; } };

t("baseDomain: subdomain dipangkas, akhiran dua tingkat dijaga", () => {
  assert.equal(baseDomain("rr3---sn-abc.googlevideo.com"), "googlevideo.com");
  assert.equal(baseDomain("www.tokopedia.com."), "tokopedia.com");
  assert.equal(baseDomain("m.detik.co.id"), "detik.co.id");
  assert.equal(baseDomain("localhost"), "localhost");
  assert.equal(baseDomain(""), "");
});
t("matchDomain: sama persis atau subdomain, bukan akhiran huruf", () => {
  assert.ok(matchDomain("a.b.example.com", ["example.com"])); assert.ok(matchDomain("example.com", ["example.com"]));
  assert.ok(!matchDomain("notexample.com", ["example.com"])); assert.ok(!matchDomain("example.com.evil.io", ["example.com"]));
});
t("parseLeases: mac huruf kecil, nama * dikosongkan, baris rusak diabaikan", () => {
  const l = parseLeases("1700000000 AA:BB:CC:DD:EE:01 10.42.0.11 Galaxy-A14 01:aa\n1700000001 aa:bb:cc:dd:ee:02 10.42.0.12 * *\nrusak\n1 zz 10.42.0.13 x y");
  assert.equal(l.byMac.size, 2); assert.equal(l.byMac.get("aa:bb:cc:dd:ee:01").ip, "10.42.0.11");
  assert.equal(l.byMac.get("aa:bb:cc:dd:ee:02").hostname, ""); assert.equal(l.byIp.get("10.42.0.12"), "aa:bb:cc:dd:ee:02");
});
t("parseStations: baca byte, sinyal, lama tersambung", () => {
  const txt = "Station aa:bb:cc:dd:ee:01 (on wlan0)\n\tinactive time:\t120 ms\n\trx bytes:\t1000\n\ttx bytes:\t52000\n\tsignal:  \t-55 [-55] dBm\n\tconnected time:\t340 seconds\nStation AA:BB:CC:DD:EE:02 (on wlan0)\n\trx bytes:\t5\n";
  const s = parseStations(txt);
  assert.equal(s.length, 2); assert.deepEqual([s[0].rx, s[0].tx, s[0].signal, s[0].connected_s, s[0].inactive_ms], [1000, 52000, -55, 340, 120]);
  assert.equal(s[1].mac, "aa:bb:cc:dd:ee:02"); assert.equal(s[1].signal, null); assert.deepEqual(parseStations(""), []);
});
t("countDomain & topN: hitung per domain induk, urut menurun, dibatasi", () => {
  const m = new Map(); ["a.x.com", "b.x.com", "y.co.id", "x.com"].forEach((d) => countDomain(m, d));
  assert.deepEqual(topN(m, 5), [["x.com", 3], ["y.co.id", 1]]); assert.equal(topN(m, 1).length, 1);
  const big = new Map(); for (let i = 0; i < 600; i++) countDomain(big, `s${i}.dom${i}.com`); assert.equal(big.size, 400);
});
t("nxdomain: header benar, pertanyaan disalin", () => {
  const q = Buffer.from("123401000001000000000000076578616d706c6503636f6d0000010001", "hex"), end = q.length;
  const r = nxdomain(q, end);
  assert.equal(r.readUInt16BE(0), 0x1234); assert.equal(r.readUInt16BE(2), 0x8183); assert.equal(r.readUInt16BE(4), 1); assert.equal(r.readUInt16BE(6), 0); assert.equal(r.length, end);
});
t("buildDevices: sesi terbuka dihitung sejak baseline, yang belum login tanpa kode", () => {
  const now = Date.now(), leases = parseLeases("1 aa:bb:cc:dd:ee:01 10.42.0.11 hpA x\n1 aa:bb:cc:dd:ee:02 10.42.0.12 hpB x");
  const dm = new Map([["x.com", 3]]);
  const clients = new Map([["10.42.0.11", { code: "abcdef0123456789", exp: now + 60000, last: now, dns: 7, blocked: 1, domains: dm, rx0: 100, tx0: 1000, seen: now }],
    ["10.42.0.12", { code: "zzz", exp: 0, last: 0, dns: 2, blocked: 0, domains: new Map(), seen: now }]]);
  const stations = [{ mac: "aa:bb:cc:dd:ee:01", rx: 600, tx: 5000, signal: -50, connected_s: 90, inactive_ms: 10 }, { mac: "aa:bb:cc:dd:ee:02", rx: 9, tx: 9, signal: -70, connected_s: 5, inactive_ms: 0 }];
  const d = buildDevices({ stations, leases, clients, now });
  assert.equal(d[0].rx, 500); assert.equal(d[0].tx, 4000); assert.equal(d[0].code, "abcdef0123456789"); assert.equal(d[0].hostname, "hpA"); assert.deepEqual(d[0].top, [["x.com", 3]]); assert.equal(d[0].dns_blocked, 1);
  assert.equal(d[1].code, null); assert.equal(d[1].rx, 0); assert.deepEqual(d[1].top, []);
  // counter kartu direset saat sambung ulang: baseline ikut turun, tidak negatif
  const d2 = buildDevices({ stations: [{ ...stations[0], rx: 50, tx: 80 }], leases, clients, now }); assert.equal(d2[0].rx, 50); assert.equal(d2[0].tx, 80);
});
t("buildDevices: tanpa kartu WiFi, klien dari DNS yang baru terlihat tetap dilaporkan; yang lama tidak", () => {
  const now = Date.now(), leases = parseLeases("1 aa:bb:cc:dd:ee:03 10.42.0.13 laptop x\n1 aa:bb:cc:dd:ee:04 10.42.0.14 lama x");
  const clients = new Map([["10.42.0.13", { code: "c", exp: 0, dns: 1, blocked: 0, domains: new Map(), seen: now - 1000 }], ["10.42.0.14", { code: "d", exp: 0, dns: 1, blocked: 0, domains: new Map(), seen: now - 900000 }]]);
  const d = buildDevices({ stations: [], leases, clients, now }); assert.equal(d.length, 1); assert.equal(d[0].mac, "aa:bb:cc:dd:ee:03"); assert.equal(d[0].signal, null);
});
t("isMac", () => { assert.ok(isMac("aa:bb:cc:dd:ee:ff")); assert.ok(!isMac("AA:BB:CC:DD:EE:FF")); assert.ok(!isMac("x")); });
console.log(n + " pengujian lolos");
