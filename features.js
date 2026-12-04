// Fitur tambahan: kuota paket, pengelompokan otomatis (AI di browser), duplikat, perangkat, Wi-Fi saja, deep link native.
(()=>{
const LQ=window.LQ={cap:0,max:0,plan:""},LF=window.LF={aiFail:0};
const lib=src=>new Promise((ok,no)=>{const s=document.createElement("script");s.src=src;s.onload=ok;s.onerror=no;document.head.append(s)});
const J="https://cdn.jsdelivr.net/npm/";let M=null;
const loadAI=()=>M||(M=(async()=>{await lib(J+"@tensorflow/tfjs@4.22.0/dist/tf.min.js");
 await Promise.all([lib(J+"@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js"),lib(J+"@tensorflow-models/mobilenet@2.1.1/dist/mobilenet.min.js")]);
 return{det:await cocoSsd.load({base:"lite_mobilenet_v2"}),net:await mobilenet.load({version:2,alpha:1})}})().catch(e=>{M=null;throw e}));
const ANIMAL=new Set(["bird","cat","dog","horse","sheep","cow","elephant","bear","zebra","giraffe"]);
const ARCH=/castle|palace|church|mosque|monastery|triumphal arch|dome|lighthouse|bridge|viaduct|obelisk|stupa|library|cinema|barn|boathouse|bell cote|greenhouse|patio|fountain|water tower|bookshop|restaurant|prison|planetarium|altar|totem|megalith|street sign|traffic light|turnstile/i;
const TRAVEL=/seashore|sandbar|pier|boat|ship|liner|airliner|gondola|canoe|catamaran|trimaran|schooner|yawl|balloon|minibus|streetcar|trolleybus|school bus|locomotive|bullet train|passenger car|backpack|tent|sleeping bag|paddle|speedboat|aircraft carrier|jeep|cab\b|moped|motor scooter|snowmobile|ski\b/i;
const NAT=/valley|volcano|alp\b|cliff|geyser|coral reef|promontory|lakeside|daisy|flower|rapeseed|corn\b|acorn|buckeye|fungus|agaric|stinkhorn|earthstar|bolete|mushroom|lady's slipper|hay\b|fish|shark|ray\b|bee\b|butterfly|beetle|spider|snake|lizard|frog|turtle|crab|jellyfish|owl|eagle|parrot|duck|goose|swan|penguin|monkey/i;
// Urutan keputusan: orang (People) -> hewan -> bangunan -> perjalanan -> alam -> Other. Video selalu Motion.
async function autoCat(f){if(f.type.startsWith("video"))return"Motion";if(!f.type.startsWith("image"))return"Other";
 try{const m=await loadAI(),bm=await createImageBitmap(f),k=Math.min(1,320/Math.max(bm.width,bm.height)),c=document.createElement("canvas");c.width=Math.max(1,Math.round(bm.width*k));c.height=Math.max(1,Math.round(bm.height*k));c.getContext("2d").drawImage(bm,0,0,c.width,c.height);bm.close();
  const ds=(await m.det.detect(c,10)).filter(o=>o.score>.5);
  if(ds.some(o=>o.class==="person"))return"People";
  if(ds.some(o=>ANIMAL.has(o.class)))return"Nature";
  for(const r of await m.net.classify(c,3)){if(r.probability<.15)continue;if(ARCH.test(r.className))return"Architecture";if(TRAVEL.test(r.className))return"Travel";if(NAT.test(r.className))return"Nature"}
  return"Other"}catch(e){LF.aiFail=1;return"Other"}}
window.autoCat=autoCat;
// Sidik jari cepat untuk deteksi duplikat: SHA-256 dari 4 MB pertama + ukuran file (aman untuk video besar).
window.fpOf=async f=>{try{const b=await crypto.subtle.digest("SHA-256",await f.slice(0,4194304).arrayBuffer());return[...new Uint8Array(b)].slice(0,12).map(x=>x.toString(16).padStart(2,"0")).join("")+"-"+f.size}catch(e){return""}};
window.netOK=()=>{const c=navigator.connection;return!(S.prefs&&S.prefs.wifi&&c&&c.type=="cellular")};
LF.init=async()=>{
 try{const{data}=await sb.from("user_accounts").select("plan_id,quota_override,plans(name,storage_bytes,max_file_bytes)").maybeSingle();
  if(data&&data.plans){LQ.cap=data.quota_override||data.plans.storage_bytes;LQ.max=data.plans.max_file_bytes;LQ.plan=data.plans.name;render()}}catch(e){}
};
LF.regroupRun=async x=>{
 const l=S.photos.filter(p=>!isVid(p)&&(x=="all"||!p.cat||p.cat=="Other"));if(!l.length)return toast("No photos to categorize");
 LF.aiFail=0;let n=0;for(const p of l){try{toast(`Categorizing ${++n}/${l.length}…`);const b=await(await fetch(p.th||p.url)).blob(),c=await autoCat(new File([b],p.name,{type:"image/jpeg"}));
  if(LF.aiFail){toast("Failed: couldn't load the AI model. Check your connection.");return}if(c&&c!=p.cat)await save(null,p.id,{...p,cat:c},"photos")}catch(e){}}
 toast("Categorization complete")};
LF.regroup=()=>sheet(`<h3 style="margin-top:0">Auto-categorize</h3><div class=mu style="font-size:12px;margin-bottom:6px">AI runs on your device and your photos are never sent to another server. The model (~15 MB) downloads once.</div><button class=o data-x=other>Only "Other" photos</button><button class=o data-x=all>All photos (overwrites manual choices)</button>`,LF.regroupRun);
LF.dup=()=>{const g=new Map();S.photos.forEach(p=>{const k=p.hash||p.name+"|"+p.size;(g.get(k)||g.set(k,[]).get(k)).push(p)});
 const d=[...g.values()].filter(a=>a.length>1);if(!d.length)return toast("No duplicate photos");
 const extra=d.flatMap(a=>[...a].sort((x,y)=>(x.up||x.date)-(y.up||y.date)).slice(1));
 sheet(`<h3 style="margin-top:0">${d.length} duplicate group${d.length>1?"s":""}</h3><div class=mas style="columns:3">${d.map(a=>isVid(a[0])?"":`<img src="${T(a[0])}" style="opacity:1">`).join("")}</div><button class=o data-x=go>Move ${extra.length} cop${extra.length>1?"ies":"y"} to Recently Deleted</button>`,x=>{if(x=="go")delPhotos(extra)})};
document.addEventListener("click",e=>{const b=e.target.closest("[data-lf]");if(b&&LF[b.dataset.lf])LF[b.dataset.lf]()});
// Aplikasi native (Capacitor): login Google kembali lewat deep link com.mika.cloud.staging://login-callback?code=...
const cap=window.Capacitor;if(cap&&cap.isNativePlatform&&cap.isNativePlatform()){window.LOGIN_REDIRECT="com.mika.cloud.staging://login-callback";
 let exchanging=false;
 cap.Plugins.App.addListener("appUrlOpen",async({url})=>{
  let callback;
  try{callback=new URL(url)}catch(_){return}
  if(callback.protocol!=="com.mika.cloud.staging:"||callback.hostname!=="login-callback"||exchanging)return;
  const code=callback.searchParams.get("code");
  if(!code&&!callback.searchParams.has("error"))return;
  exchanging=true;
  try{
   if(!code)throw new Error("Google sign-in cancelled");
   const {data,error}=await sb.auth.exchangeCodeForSession(code);
   if(error||!data?.session)throw error||new Error("No session was returned");
   try{await cap.Plugins.Browser.close()}catch(_){}
   location.reload();
  }catch(_){
   try{await cap.Plugins.Browser.close()}catch(_){}
   if(typeof toast==="function")toast("Failed to finish Google sign-in. Please try again.");
  }finally{exchanging=false}
 });
}
})();
