/* Mesin pencari: ambil data, normalisasi, beri skor. Tanpa dependensi. */
(function(){
const C=window.SX_CONFIG;
const norm=s=>(s||"").toString().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9\s]/g," ").replace(/\s+/g," ").trim();
const strip=h=>(h||"").replace(/<[^>]+>/g," ").replace(/&[a-z#0-9]+;/g," ").replace(/\s+/g," ").trim();
const PAGES=[
 ["Beranda GoWithDME","","Portal info konser, festival, dan naik gunung","beranda home utama"],
 ["Semua event","id/event","Kalender semua acara","event acara kalender"],
 ["Naik gunung","id/gunung","Pendakian, open trip, checklist packing, patungan","gunung pendakian hiking open trip packing"],
 ["Cari teman jalan","id/teman","Ajakan barengan nonton konser atau mendaki","teman barengan ajakan"],
 ["Komunitas","id/komunitas","Forum dan grup per kota","komunitas forum grup"],
 ["Ajukan event atau open trip","id/ajukan","Kirim event untuk ditinjau admin","ajukan submit tambah event"],
 ["Bantuan dan FAQ","id/bantuan","Pertanyaan umum dan kontak","bantuan faq kontak"],
 ["Paling sering manggung","id/paling-sering-manggung","Peringkat artis dan band paling sering manggung minggu ini","artis band manggung peringkat ranking raja panggung populer"],
 ["Developers dan API","id/developers","API data event dan paling sering manggung untuk developer","developer api data integrasi"],
 ["GoWithDME AI (Dea)","https://ai.gowithdme.com/","Asisten AI untuk tanya event, gunung, dan rencana trip","ai dea chatbot asisten tanya rencana trip"],
 ["Temp Mail GoWithDME","https://tempmail.gowithdme.com/","Email sementara gratis, terima kode verifikasi tanpa daftar","tempmail temp mail email sementara sekali pakai inbox verifikasi otp"],
 ["Blog GoWithDME","https://blog.gowithdme.com/","Berita, ulasan, dan tips konser, festival, dan gunung","blog berita artikel ulasan tips"],
 ["Template Blogger","https://template.gowithdme.com/","Template Blogger siap pakai, preview dan unduh setelah login","template blogger tema download unduh gwm drama"],
 ["GWM Search","https://search.gowithdme.com/","Mesin pencari seluruh ekosistem GoWithDME","search pencarian cari"]
];
const abs=u=>!u?"":/^https?:\/\//i.test(u)?u:C.SITE+"/"+String(u).replace(/^\/+/,"");
function build(events,posts,pages,artists,places){
 const d=[];const site=C.SITE;
 (events||[]).filter(e=>!e.status||e.status==="published").forEach(e=>{
  const city=typeof e.city==="object"&&e.city?e.city.name:(e.city||"");
  const hike=e.category==="naikgunung";
  const known=!pages||pages.has(e.slug);
  d.push({type:hike?"gunung":"event",cat:e.category,title:e.title,
   desc:e.description||"",url:known?`${site}/id/e/${e.slug}`:`${site}/id/${hike?"gunung":"event"}?e=${encodeURIComponent(e.slug||e.id)}`,img:abs(e.poster_url),
   date:e.event_date||"",end:e.end_date||"",meta:[city,e.venue,e.price_label,e.mountain,e.altitude_mdpl?e.altitude_mdpl+" mdpl":"",e.difficulty].filter(Boolean),
   extra:[e.genre,e.lineup,e.organizer,e.mountain,e.title_en,city,e.category].filter(Boolean).join(" "),boost:+e.boost_score||0,price:e.price_label||""});
 });
 (posts||[]).forEach(p=>d.push({type:"blog",cat:p.category,title:p.title,
  desc:strip(p.body).slice(0,400),url:`${C.BLOG_URL||"https://blog.gowithdme.com"}/${p.category}/${p.slug}`,img:"",date:(p.published_at||"").slice(0,10),
  meta:[p.category],extra:(p.tags||[]).toString()+" "+strip(p.body).slice(0,3000),boost:0}));
 (artists||[]).forEach(a=>{const nm=a.nama_panggung||a.name;if(!nm||!a.slug)return;
  d.push({type:"artis",cat:a.kind==="band"?"band":"",title:nm,desc:a.bio_singkat||"",url:(C.ARTIST_URL||"https://artis.gowithdme.com/{slug}").replace("{slug}",encodeURIComponent(a.slug)),img:"",date:"",
   meta:[a.genre,a.kota_asal,a.label].filter(Boolean),extra:[a.name,a.nama_asli,(a.aliases||[]).join(" "),a.genre,a.kota_asal].filter(Boolean).join(" "),boost:a.kind==="band"?2:0})});
 (places||[]).forEach(p=>{if(!p.name)return;
  d.push({type:"tempat",cat:p.category||"",title:p.name,desc:p.description||"",url:p.maps_url||p.source_url||`${site}/id/`,img:"",date:"",
   meta:[p.city,p.area,p.address].filter(Boolean),extra:[p.category,(p.tags||[]).join(" "),p.city,p.area].filter(Boolean).join(" "),boost:0})});
 PAGES.forEach(p=>d.push({type:"page",title:p[0],desc:p[2],url:/^https?:/.test(p[1])?p[1]:`${site}/${p[1]}`,img:"",date:"",meta:[],extra:p[3],boost:0}));
 d.forEach(x=>{x.nt=norm(x.title);x.nb=norm(x.desc+" "+x.meta.join(" ")+" "+x.extra);x.ws=[...new Set((x.nt+" "+x.nb.slice(0,1500)).split(" "))];});
 return d;
}
const COLS="id,title,title_en,slug,category,city_id,venue,event_date,end_date,price_label,description,description_en,poster_url,ticket_url,created_at,genre,lineup,organizer,mountain,altitude_mdpl,difficulty,duration,boost_score,cities(name)";
async function fetchJSON(u,headers){const r=await fetch(u,{cache:"no-cache",headers});if(!r.ok)throw new Error(r.status);const v=await r.json();if(!Array.isArray(v))throw new Error("format");return v}
const cacheGet=key=>{try{const c=JSON.parse(sessionStorage.getItem(key)||"null");if(c&&Date.now()-c.t<C.CACHE_MIN*6e4)return c.v}catch(_){}return null};
const cachePut=(key,v)=>{try{sessionStorage.setItem(key,JSON.stringify({t:Date.now(),v}))}catch(_){}};
async function getJSON(url,local,key){
 const c=cacheGet(key);if(c)return c;
 for(const u of [url,local]){try{const v=await fetchJSON(u);cachePut(key,v);return v}catch(_){}}
 return [];
}
/* Event: Supabase langsung (sama dengan situs utama), cadangan events.json situs utama, lalu salinan lokal.
   events.json situs utama juga dipakai untuk tahu event mana yang sudah punya halaman statis /id/e/<slug>. */
const live=()=>fetchJSON(C.SUPABASE_URL+"/rest/v1/events?select="+COLS+"&status=eq.published&order=event_date.asc",
 {apikey:C.SUPABASE_ANON_KEY,Authorization:"Bearer "+C.SUPABASE_ANON_KEY}).then(r=>r.map(x=>{if(x.cities){x.city=x.cities.name}delete x.cities;return x}));
async function getEvents(){
 const c=cacheGet("sx_ev2");if(c)return c;
 const canLive=!!(C.SUPABASE_URL&&C.SUPABASE_ANON_KEY),stat=()=>fetchJSON(C.EVENTS_URL).catch(()=>fetchJSON("data/events.json"));
 const order=canLive&&C.EVENTS_SOURCE!=="static"?[live,stat]:canLive?[stat,live]:[stat];
 const pg=fetchJSON(C.EVENTS_URL).then(r=>new Set(r.map(x=>x.slug))).catch(()=>null);
 for(const f of order){try{const rows=await f();let pages=await pg;
   if(!pages){const day=Date.now()-864e5;pages=new Set(rows.filter(x=>!x.created_at||Date.parse(x.created_at)<day).map(x=>x.slug))}
   const v={rows,pages:[...pages]};cachePut("sx_ev2",v);return v}catch(_){}}
 return {rows:[],pages:null};
}
/* Blog: indeks blog.gowithdme.com/index.json ({posts:[{k:"kategori/alamat",t,c,d,x}]}) jadi daftar utama (tulisan baru ikut),
   isi lengkap dicocokkan dari posts.json situs utama untuk pencarian yang lebih dalam. Indeks gagal -> pakai posts.json saja. */
/* Blog langsung dari Supabase (tabel blog_posts, hanya status=published, anon boleh baca). Tulisan baru tercari seketika. */
const BCOLS="title,slug,category,published_at,tags,body";
const liveBlog=()=>fetchJSON(C.SUPABASE_URL+"/rest/v1/blog_posts?select="+BCOLS+"&status=eq.published&order=published_at.desc&limit=1000",
 {apikey:C.SUPABASE_ANON_KEY,Authorization:"Bearer "+C.SUPABASE_ANON_KEY}).then(r=>r.filter(p=>p.slug&&p.title).map(p=>({...p,body:String(p.body||"").slice(0,4000)})));
async function getPosts(){
 if(C.SUPABASE_URL&&C.SUPABASE_ANON_KEY&&C.EVENTS_SOURCE!=="static"){
  const c=cacheGet("sx_bl");if(c)return c;
  try{const v=await liveBlog();if(v.length){cachePut("sx_bl",v);return v}}catch(_){}
 }
 return getPostsStatic();
}
async function getPostsStatic(){
 const old=await getJSON(C.POSTS_URL,"data/posts.json","sx_po");
 let idx=cacheGet("sx_bi");
 if(!idx){for(const u of [C.BLOG_INDEX_URL,"data/blog-index.json"]){if(!u)continue;
   try{const r=await fetch(u,{cache:"no-cache"});if(!r.ok)continue;const j=await r.json();if(j&&Array.isArray(j.posts)&&j.posts.length){idx=j.posts;cachePut("sx_bi",idx);break}}catch(_){}}}
 if(!idx)return old;
 const body=new Map((old||[]).map(p=>[p.category+"/"+p.slug,p]));
 return idx.map(i=>{const [cat,slug]=String(i.k).split("/"),o=body.get(i.k);
  return {category:i.c||cat,slug:slug||"",title:i.t,published_at:i.d,body:o?o.body:i.x,tags:o?o.tags:[]}}).filter(p=>p.slug&&p.title);
}
/* Artis (status aktif) + alias, dan tempat (active), langsung dari Supabase; gagal = kosong, tidak mengganggu yang lain. */
const SBH=()=>({apikey:C.SUPABASE_ANON_KEY,Authorization:"Bearer "+C.SUPABASE_ANON_KEY});
async function getArtists(){
 if(!(C.SUPABASE_URL&&C.SUPABASE_ANON_KEY))return [];
 const c=cacheGet("sx_ar");if(c)return c;
 try{const [rows,al]=await Promise.all([
   fetchJSON(C.SUPABASE_URL+"/rest/v1/artists?select=id,name,slug,kind,nama_panggung,nama_asli,genre,kota_asal,bio_singkat,label&status=eq.aktif&limit=2000",SBH()),
   fetchJSON(C.SUPABASE_URL+"/rest/v1/artist_alias?select=artist_id,nama_lain&limit=5000",SBH()).catch(()=>[])]);
  const m={};al.forEach(x=>{(m[x.artist_id]=m[x.artist_id]||[]).push(x.nama_lain)});
  const v=rows.map(r=>({...r,aliases:m[r.id]||[]}));cachePut("sx_ar",v);return v}catch(_){return []}
}
async function getPlaces(){
 if(!(C.SUPABASE_URL&&C.SUPABASE_ANON_KEY))return [];
 const c=cacheGet("sx_pl");if(c)return c;
 try{const v=await fetchJSON(C.SUPABASE_URL+"/rest/v1/places?select=name,category,city,area,address,tags,description,maps_url,source_url&active=eq.true&limit=2000",SBH());cachePut("sx_pl",v);return v}catch(_){return []}
}
let SYN={},DOCS=null,VOC=new Map(),LOC=new Set();
const GEO=new Set("kota kabupaten kab utara selatan barat timur tengah raya".split(" "));
async function load(){
 if(DOCS)return DOCS;
 const [ev,po,sy,ar,pl]=await Promise.all([getEvents(),getPosts(),getJSON("data/synonyms.json","data/synonyms.json","sx_sy"),getArtists(),getPlaces()]);
 SYN=sy||{};DOCS=build(ev.rows,po,ev.pages&&new Set(ev.pages),ar,pl);
 VOC=new Map();DOCS.forEach(d=>d.ws.forEach(w=>VOC.set(w,(VOC.get(w)||0)+1)));
 LOC=new Set();DOCS.forEach(d=>{if((d.type==="event"||d.type==="gunung"||d.type==="tempat")&&d.meta[0])norm(d.meta[0]).split(" ").forEach(w=>{if(w.length>2&&!GEO.has(w))LOC.add(w)})});
 return DOCS;
}
function lev1(a,b){
 if(Math.abs(a.length-b.length)>1)return false;let i=0,j=0,e=0;
 while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;continue}if(++e>1)return false;
  if(a.length>b.length)i++;else if(a.length<b.length)j++;else{i++;j++}}
 return e+(a.length-i)+(b.length-j)<=1;
}
function expand(tok){const s=new Set([tok]);for(const k in SYN){const g=[k,...SYN[k]].map(norm);if(g.includes(tok))g.forEach(x=>x.split(" ").forEach(w=>s.add(w)));}return [...s];}
const STOP=new Set("di ke dari yang untuk dan atau dengan pada ini itu apa siapa kapan dimana mana bagaimana gimana saja aja ada adalah apakah the a of in to for tolong cari carikan dong ya nih".split(" "));
const GEN=new Set(["event","acara"]);
const MN="januari februari maret april mei juni juli agustus september oktober november desember".split(" ");
const ymd=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const addD=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x};
/* Pahami "bulan ini", "terdekat", "desember 2026", dst. -> filter tanggal; sisanya jadi kata kunci. */
function intent(n){
 let s=" "+n+" ",from=null,to=null,near=false,free=false;const now=new Date(),t0=new Date(now.getFullYear(),now.getMonth(),now.getDate());
 const eat=(re,fn)=>{const m=s.match(re);if(m){s=s.replace(re," ");fn(m)}};
 eat(/ bulan ini /,()=>{from=ymd(t0);to=ymd(new Date(t0.getFullYear(),t0.getMonth()+1,0))});
 eat(/ bulan depan /,()=>{from=ymd(new Date(t0.getFullYear(),t0.getMonth()+1,1));to=ymd(new Date(t0.getFullYear(),t0.getMonth()+2,0))});
 eat(/ minggu ini /,()=>{from=ymd(t0);to=ymd(addD(t0,(7-t0.getDay())%7))});
 eat(/ hari ini /,()=>{from=to=ymd(t0)});
 eat(/ besok /,()=>{from=to=ymd(addD(t0,1))});
 eat(/ (akhir pekan|weekend) /,()=>{const w=t0.getDay();if(w===0)from=to=ymd(t0);else{const sat=addD(t0,6-w);from=ymd(sat);to=ymd(addD(sat,1))}});
 eat(/ akhir tahun /,()=>{from=ymd(new Date(t0.getFullYear(),11,1));to=ymd(new Date(t0.getFullYear(),11,31))});
 eat(new RegExp(" ("+MN.join("|")+")( \\d{4})? "),m=>{const mo=MN.indexOf(m[1]);let y=m[2]?+m[2]:t0.getFullYear();if(!m[2]&&mo<t0.getMonth())y++;from=ymd(new Date(y,mo,1));to=ymd(new Date(y,mo+1,0))});
 eat(/ tahun depan /,()=>{from=ymd(new Date(t0.getFullYear()+1,0,1));to=ymd(new Date(t0.getFullYear()+1,11,31))});
 eat(/ (gratis|free) /,()=>{free=true});
 eat(/ (terdekat|segera|mendatang|akan datang) /,()=>{near=true});
 const yr=s.match(/ (20\d\d) /);
 if(yr){s=s.replace(yr[0]," ");if(!from){from=yr[1]+"-01-01";to=yr[1]+"-12-31"}}
 /* rentang yang sudah berjalan (mis. "desember", "akhir tahun") dipotong mulai hari ini; acara lampau tidak dianggap "akan datang" */
 if(from&&from<ymd(t0)&&to&&to>=ymd(t0))from=ymd(t0);
 if(free&&!from)from=ymd(t0);
 if(near&&!from)from=ymd(t0);
 let toks=s.split(" ").filter(t=>t&&!STOP.has(t));
 /* "event"/"acara" hanya penanda jenis; jangan jadi syarat kata bila sudah ada kata inti, tanggal, atau filter gratis. */
 const core=toks.filter(t=>!GEN.has(t));if(core.length||from||free)toks=core;
 return {toks,from,to,near,free,q:toks.join(" ")};
}
const has=(str,t)=>t.length<4?(" "+str).includes(" "+t):str.includes(t);
/* Tingkat 2 = semua kata cocok. Tingkat 1 = separuh kata cocok TAPI kota wajib cocok. Tingkat 0 = kota dilepas (kota lain). */
function explain(q,tab){
 const it=intent(norm(q)),locs=it.toks.filter(t=>LOC.has(t));
 for(const lvl of [2,1,0]){if(lvl===1&&!locs.length&&it.toks.length<2)continue;if(lvl===0&&!locs.length)continue;
  const r=run(q,tab,lvl);if(r.length)return {results:r,level:lvl,locs,from:it.from,to:it.to,free:it.free}}
 return {results:[],level:-1,locs,from:it.from,to:it.to,free:it.free};
}
function search(q,tab){return explain(q,tab).results}
function run(q,tab,lvl){
 const it=intent(norm(q)),toks=it.toks,dated=!!it.from;
 if(!toks.length&&!dated&&!it.free)return [];
 const groups=toks.map(expand),locG=toks.map(t=>LOC.has(t));const today=ymd(new Date());const out=[];
 for(const d of DOCS||[]){
  if(tab&&tab!=="all"&&d.type!==tab)continue;
  if(dated){
   if(!d.date||d.type==="blog"||d.type==="page")continue;
   const end=d.end||d.date;
   if(end<it.from)continue;if(it.to&&d.date>it.to)continue;
  }
  if(it.free&&!(d.price&&/gratis|free/i.test(d.price)))continue;
  let sc=dated?1:0,hit=0,locMiss=false;
  if(toks.length&&d.nt.includes(it.q))sc+=12;
  groups.forEach((g,gi)=>{let best=0;
   for(const t of g){const w=t===g[0]?1:.6;
    if(has(d.nt,t))best=Math.max(best,(d.nt.split(" ").includes(t)?6:4)*w);
    else if(has(d.nb,t))best=Math.max(best,1.5*w);
    else if(t.length>=5&&!(VOC.get(t)>=2)&&d.ws.some(x=>lev1(t,x)))best=Math.max(best,2*w);}
   if(best){hit++;sc+=best}else if(locG[gi])locMiss=true});
  if(toks.length){
   const need=lvl===2?toks.length:Math.ceil(toks.length/2);
   if(!hit||hit<need)continue;
   if(lvl===1&&locMiss)continue;
   if(hit===toks.length)sc+=3;
  }
  if(d.date&&d.type!=="blog"&&!dated){const f=d.date>=today;sc+=f?2:-1;if(f){const days=(new Date(d.date)-new Date(today))/864e5;if(days<=30)sc+=1.5}}
  sc+=Math.min(d.boost,5)*.3;
  out.push({d,sc});
 }
 out.sort(dated?((a,b)=>(a.d.date<b.d.date?-1:a.d.date>b.d.date?1:b.sc-a.sc)):((a,b)=>b.sc-a.sc));
 return out.map(x=>x.d);
}
function suggest(q,max=6){
 const n=norm(q);if(n.length<2)return [];const seen=new Set(),r=[];
 for(const d of DOCS||[]){if(d.nt.includes(n)&&!seen.has(d.nt)){seen.add(d.nt);r.push(d.title);if(r.length>=max)break}}
 return r;
}
window.SX={load,search,explain,suggest,norm,intent:q=>intent(norm(q)),terms:q=>intent(norm(q)).toks};
})();
