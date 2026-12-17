/* Tab AI: jawaban dari Worker AI (mode "search") atau, bila gagal/kosong, ringkasan lokal berupa tabel hasil teratas. */
(function(){
const C=window.SX_CONFIG;
const SAFE=/^https:\/\/(?:blog\.)?gowithdme\.com\/[A-Za-z0-9\-._~\/?=#%&]*$/;
const fmt=d=>d?new Date(d+"T00:00:00").toLocaleDateString("id-ID",{day:"numeric",month:"short",year:"numeric"}):"";
const cell=s=>String(s||"").replace(/[|\n\r]/g," ").trim();
// Worker AI hanya menerima tautan gowithdme.com: tulisan blog dikirim dengan tautan lama (gowithdme.com/blog/...), lalu dipetakan balik ke blog.gowithdme.com.
const BLOG=(C.BLOG_URL||"https://blog.gowithdme.com")+"/";
const toWorker=u=>u.startsWith(BLOG)?C.SITE+"/blog/"+u.slice(BLOG.length):u;
const toSrc=r=>({title:r.title,type:r.type,date:r.date||"",meta:(r.meta||[]).slice(0,3),desc:(r.desc||"").slice(0,220),url:r.url,img:r.img||""});

const TODAY=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const cap=s=>s?s.charAt(0).toUpperCase()+s.slice(1):s;
const range=(a,b)=>a&&b&&a!==b?`${fmt(a)} – ${fmt(b)}`:a?`mulai ${fmt(a)}`:"";
const money=m=>(m||[]).find(x=>/rp|gratis|free/i.test(x))||"";
/* Penasihat lokal: dipakai saat AI mati/habis jatah, dan sebagai jaring pengaman. Hanya memakai data hasil pencarian, tanpa mengarang. */
function advise(q,res,ex){
 const lvl=ex?ex.level:2,locs=(ex&&ex.locs)||[],top=res.slice(0,5);
 const where=locs.length?" di "+locs.map(cap).join(", "):"";
 const when=ex&&ex.from?range(ex.from,ex.to):"";
 const kinds=[...new Set(top.map(r=>r.type))];
 const up=res.filter(r=>r.date&&(r.end||r.date)>=TODAY()&&r.type!=="blog"&&r.type!=="page");
 let intro;
 if(lvl===1)intro=`Belum ada yang cocok persis dengan “${cell(q)}”, jadi ini yang paling dekat${where}${when?" ("+when+")":""}.`;
 else if(lvl===0)intro=`Belum ada hasil${where}${when?" pada "+when:""}. Berikut yang paling dekat dari kota lain, jadi cek lokasinya dulu.`;
 else intro=`Ditemukan **${res.length} hasil** di GoWithDME untuk “${cell(q)}”${when?" ("+when+")":""}. Berikut yang paling cocok.`;
 const hasPrice=top.some(r=>money(r.meta));
 const head=hasPrice?"| Nama | Tanggal | Lokasi | Harga |\n|---|---|---|---|":"| Nama | Tanggal | Lokasi |\n|---|---|---|";
 const rows=top.map((r,i)=>{
  const tgl=r.type==="blog"||r.type==="page"?"–":(r.end&&r.end>r.date?range(r.date,r.end):fmt(r.date))||"–";
  return `| ${cell(r.title)} [${i+1}] | ${tgl} | ${cell(r.meta[0])||"–"} |${hasPrice?` ${cell(money(r.meta))||"–"} |`:""}`});
 const tips=[];
 const first=top.findIndex(r=>up.includes(r));
 if(first>=0&&lvl>=1){const r=top[first];tips.push(`Terdekat dari hari ini: **${cell(r.title)}** [${first+1}]${r.meta[0]?` di ${cell(r.meta[0])}`:""}.`)}
 else if(first>=0&&up.length>1){const r=top[first];tips.push(`Yang paling dekat jadwalnya: **${cell(r.title)}** [${first+1}] pada ${fmt(r.date)}.`)}
 if(top.some(r=>r.type==="gunung"))tips.push("Untuk pendakian, cek tingkat kesulitan, ketinggian, dan aturan basecamp di halaman sumber sebelum membayar.");
 if(top.some(r=>r.type==="event"))tips.push("Harga dan stok tiket bisa berubah; pastikan di halaman resmi penyelenggara.");
 if(ex&&ex.free)tips.push("Gratis di sini berarti label harga di data tercatat gratis; tetap cek syarat daftar atau tiket masuk.");
 if(lvl<=0||kinds.every(k=>k==="blog"||k==="page"))tips.push("Coba kata yang lebih umum, atau lihat tab Semua dan Blog untuk panduan terkait.");
 const text=`${intro}\n\n## Hasil teratas\n${head}\n${rows.join("\n")}\n\n${tips.map(t=>"- "+t).join("\n")}`.trim();
 return text;
}
function local(q,res,why){
 const top=res.slice(0,5);
 if(!top.length)return {text:"",sources:[],ai:false,why:why||""};
 let ex=null;try{ex=window.SX&&SX.explain?SX.explain(q,"all"):null}catch(_){}
 return {text:advise(q,res,ex),sources:top.map(toSrc),ai:false,why:why||""};
}
/* Konteks tambahan untuk Worker: tanggal hari ini, jumlah hasil, filter yang terbaca, dan apakah hasil dilonggarkan. Worker lama mengabaikan field ini. */
function intentOf(q,res){
 let ex=null;try{ex=window.SX&&SX.explain?SX.explain(q,"all"):null}catch(_){}
 return {today:TODAY(),total:res.length,level:ex?ex.level:2,from:ex&&ex.from||"",to:ex&&ex.to||"",free:!!(ex&&ex.free),locs:(ex&&ex.locs)||[]};
}
const ckey=q=>"sx_ai:"+TODAY()+":"+q.toLowerCase().slice(0,120);
function cached(q){try{const c=JSON.parse(sessionStorage.getItem(ckey(q))||"null");if(c&&Date.now()-c.t<C.AI_CACHE_MIN*6e4)return c.v}catch(_){}return null}
function keep(q,v){try{sessionStorage.setItem(ckey(q),JSON.stringify({t:Date.now(),v}))}catch(_){}}

async function answer(q,res){
 const hit=cached(q);if(hit)return hit;
 if(!C.AI_ENDPOINT)return local(q,res,"off");
 const ctx=res.slice(0,6).map(toSrc),back=new Map(ctx.map(x=>[toWorker(x.url),x.url]));
 const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),C.AI_TIMEOUT_MS||25000);
 try{
  const r=await fetch(C.AI_ENDPOINT,{method:"POST",headers:{"Content-Type":"application/json"},signal:ctl.signal,
   body:JSON.stringify({mode:"search",history:[{role:"user",content:q.slice(0,200)}],intent:intentOf(q,res),ctx:ctx.map(({img,...x})=>({...x,url:toWorker(x.url)}))})});
  if(r.status===429){let ra=+r.headers.get("Retry-After")||0;try{const j=await r.json();ra=+j.retryAfter||ra}catch(_){}
   return Object.assign(local(q,res,"quota"),{retryAfter:ra})}
  if(!r.ok)throw 0;
  const j=await r.json();if(!j||!j.text)throw 0;
  // Sumber dipercaya hanya jika tautannya milik gowithdme.com; gambar diambil dari hasil lokal dengan URL yang sama.
  const img=new Map(res.map(x=>[x.url,x.img||""]));
  const sources=(Array.isArray(j.sources)?j.sources:ctx).filter(s=>s&&typeof s.url==="string"&&SAFE.test(s.url))
   .map(s=>{const url=back.get(s.url)||s.url;return {title:String(s.title||""),type:String(s.type||""),date:String(s.date||""),meta:Array.isArray(s.meta)?s.meta.slice(0,3).map(String):[],desc:String(s.desc||""),url,img:img.get(url)||""}});
  const v={text:String(j.text),sources,ai:true};keep(q,v);return v;
 }catch(_){return local(q,res,ctl.signal.aborted?"slow":"down")}
 finally{clearTimeout(timer)}
}
window.SXAnswer={answer,advise,local};
})();
