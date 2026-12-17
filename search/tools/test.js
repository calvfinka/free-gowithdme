#!/usr/bin/env node
/* Uji mesin pencari + penasihat lokal tanpa browser: `node tools/test.js` (dari folder repo). Tanggal dikunci agar hasil stabil. */
const fs=require("fs"),path=require("path"),assert=require("assert");
const root=path.resolve(__dirname,"..");process.chdir(root);
const RD=Date,NOW=new RD("2026-12-14T10:00:00+07:00");
global.Date=class extends RD{constructor(...a){if(a.length)super(...a);else super(NOW.getTime())}static now(){return NOW.getTime()}};
global.window=global;global.sessionStorage={getItem(){return null},setItem(){}};
global.SX_CONFIG={SITE:"https://gowithdme.com",EVENTS_SOURCE:"static",BLOG_URL:"https://blog.gowithdme.com",EVENTS_URL:"x",POSTS_URL:"x",BLOG_INDEX_URL:"x",CACHE_MIN:5,AI_ENDPOINT:""};
global.fetch=async u=>/^data\//.test(u)?{ok:true,json:async()=>JSON.parse(fs.readFileSync(u,"utf8"))}:{ok:false,status:404};
for(const f of ["js/engine.js","js/answer.js"])(0,eval)(fs.readFileSync(f,"utf8"));
const T=[];const t=(n,f)=>T.push([n,f]);
const S=q=>SX.explain(q,"all"),ymd="2026-12-14";
t("kota tidak bocor lewat salah-ketik (bandung != badung)",()=>{const r=S("konser terdekat di bandung bulan ini").results;assert(r.length&&r.every(d=>/bandung/i.test(d.meta.join(" ")+d.title)),"ada hasil non-Bandung")});
t("kota wajib cocok saat kata dilonggarkan (surabaya)",()=>{const e=S("konser di surabaya minggu ini");assert(e.results.length&&e.results.every(d=>/surabaya/i.test(d.meta[0])));assert.strictEqual(e.level,1)});
t("rentang 'akhir tahun' dipotong mulai hari ini",()=>{const r=S("festival musik akhir tahun 2026").results;assert(r.length&&r.every(d=>(d.end||d.date)>=ymd),"ada acara yang sudah lewat")});
t("tahun 2026 tidak jadi kata kunci",()=>assert.deepStrictEqual(SX.terms("konser desember 2026"),["konser"]));
t("'tahun depan' dipahami",()=>{const r=S("konser tahun depan").results;assert(r.length>10&&r.every(d=>d.date>="2027-01-01"))});
t("filter gratis hanya label harga gratis & belum lewat",()=>{const r=S("event gratis").results;assert(r.length>=2&&r.every(d=>/gratis|free/i.test(d.price)&&(d.end||d.date)>=ymd))});
t("salah ketik tetap ketemu",()=>assert(S("konsr").results.length>50));
t("tidak ada hasil -> level -1, teks kosong",()=>{const e=S("xyzzyqq");assert.strictEqual(e.results.length,0);assert.strictEqual(e.level,-1);assert.strictEqual(SXAnswer.local("xyzzyqq",[],"down").text,"")});
t("pertanyaan gunung pemula teratas blog pemula",()=>assert(/pemula/i.test(S("gunung apa yang cocok untuk pemula").results[0].title)));
t("penasihat: tabel + tidak mengarang + sel aman dari pipa",()=>{const r=S("konser bulan ini").results.slice(0,5).map(x=>({...x,title:x.title+" | x"}));const tx=SXAnswer.advise("konser bulan ini",r,S("konser bulan ini"));assert(/\| Nama \|/.test(tx)&&!/\| x \[/.test(tx))});
t("penasihat: jelaskan pelonggaran kota",()=>{const q="konser di surabaya minggu ini",e=S(q);const tx=SXAnswer.advise(q,e.results,e);assert(/paling dekat/.test(tx)&&/Surabaya/.test(tx))});
t("performa: 20 pencarian < 1 dtk",()=>{const a=RD.now();for(let i=0;i<20;i++)S("konser bandung bulan ini");assert(RD.now()-a<1000)});
(async()=>{await SX.load();let bad=0;
 for(const [n,f] of T){try{await f();console.log("  ok   "+n)}catch(e){bad++;console.log("  GAGAL "+n+"\n        "+(e.message||e).split("\n")[0])}}
 console.log(`\n${T.length-bad}/${T.length} lulus`);process.exit(bad?1:0)})();
