// download.js: (1) LDL = menyimpan file ke perangkat dengan benar di semua platform, (2) LProg = kartu progres yang diam/stabil.
//
// Masalah lama: simpan file lewat <a download> + blob: URL. Di iPhone (PWA) dan WebView aplikasi (Capacitor) atribut `download`
// diabaikan, sehingga layar malah pindah ke halaman gambar (blob:). LDL.save memilih jalur yang benar per platform:
//   aplikasi native (Capacitor) -> langsung ke galeri HP (plugin Media) atau Documents/MIKA bila plugin Media belum dipasang
//   iPhone/iPad (browser & PWA) -> lembar Share ("Save Image" = masuk Photos, "Save to Files")
//   Android / desktop           -> <a download> biasa (masuk folder Download; Android otomatis memasukkannya ke galeri)
(()=>{
const NAT=()=>{try{return!!(window.Capacitor&&Capacitor.isNativePlatform&&Capacitor.isNativePlatform())}catch(e){return false}};
const plug=n=>{try{return(window.MikaPlugins&&window.MikaPlugins[n])||(window.Capacitor&&Capacitor.Plugins&&Capacitor.Plugins[n])||null}catch(e){return null}};
const IOS=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
const MIME={jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",gif:"image/gif",webp:"image/webp",heic:"image/heic",heif:"image/heif",avif:"image/avif",bmp:"image/bmp",svg:"image/svg+xml",mp4:"video/mp4",m4v:"video/mp4",mov:"video/quicktime",webm:"video/webm","3gp":"video/3gpp",mkv:"video/x-matroska",zip:"application/zip"};
const ext=n=>(String(n||"").split(".").pop()||"").toLowerCase();
// Tipe MIME harus benar; kalau blob bertipe kosong/octet-stream, peramban bisa membukanya sebagai halaman alih-alih menyimpannya.
const norm=(b,name)=>{const t=b.type&&b.type!="application/octet-stream"?b.type:(MIME[ext(name)]||b.type||"application/octet-stream");return b.type===t?b:new Blob([b],{type:t})};
const b64=b=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(",")[1]||"");r.onerror=()=>no(r.error);r.readAsDataURL(b)});
const L=window.LDL={};
L.native=NAT;
L.hasGallery=()=>NAT()&&!!plug("Media");

// ---- Galeri HP (hanya aplikasi native + plugin @capacitor-community/media) ----
const AL={};
async function albumId(name){const M=plug("Media");if(AL[name])return AL[name];
 const find=async()=>((await M.getAlbums()).albums||[]).find(a=>a.name===name);
 let a=await find();if(!a){await M.createAlbum({name});a=await find()}
 if(!a)throw Object.assign(new Error("Couldn't create the album “"+name+"”"),{code:"album"});
 return AL[name]=a.identifier}
async function toGallery(blob,name,album){
 const M=plug("Media"),F=plug("Filesystem"),base=name.replace(/\.[^.]+$/,"");
 if(M&&/^(image|video)\//.test(blob.type)){
  const alb=album||"MIKA",id=await albumId(alb);
  if(blob.type.startsWith("image/"))await M.savePhoto({path:"data:"+blob.type+";base64,"+await b64(blob),albumIdentifier:id,fileName:base});
  else{ // video: dipindah lewat file sementara supaya tidak membuat string base64 raksasa di jalur plugin
   if(!F)throw Object.assign(new Error("Filesystem plugin is missing"),{code:"plugin"});
   const tmp="mika_"+Date.now()+"_"+name.replace(/[^\w.-]/g,"_");
   await F.writeFile({path:tmp,data:await b64(blob),directory:"CACHE"});
   try{const u=await F.getUri({path:tmp,directory:"CACHE"});await M.saveVideo({path:u.uri,albumIdentifier:id,fileName:base})}
   finally{F.deleteFile({path:tmp,directory:"CACHE"}).catch(()=>{})}}
  return{kind:"saved",msg:"Saved to your gallery · "+alb}}
 if(F){await F.writeFile({path:"MIKA/"+name,data:await b64(blob),directory:"DOCUMENTS",recursive:true});return{kind:"saved",msg:"Saved to Documents/MIKA"}}
 return null}

// ---- Web ----
const canShare=files=>!!(navigator.share&&navigator.canShare&&navigator.canShare({files}));
async function share(files){
 try{await navigator.share({files});return{kind:"shared"}}
 catch(e){
  if(e&&e.name=="AbortError")return{kind:"cancelled"};
  // Safari menolak share bila sudah terlalu lama sejak ketukan terakhir (file besar sedang disiapkan). Minta satu ketukan lagi.
  if(e&&e.name=="NotAllowedError"&&typeof toast=="function"){toast("Ready to save",{l:"Save",f:()=>navigator.share({files}).catch(()=>{})});return{kind:"pending"}}
  return null}}
function anchor(blob,name){
 const u=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=u;a.download=name;a.rel="noopener";a.style.display="none";document.body.append(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(u),6e4);
 return{kind:"saved",msg:"Saved to Downloads"}}

// Simpan satu file. Mengembalikan {kind:"saved"|"shared"|"pending"|"cancelled", msg?}
L.save=async(blob,name,o={})=>{
 blob=norm(blob,name);
 if(NAT()){const r=await toGallery(blob,name,o.album);if(r)return r}
 const f=new File([blob],name,{type:blob.type});
 if(IOS&&canShare([f])){const r=await share([f]);if(r)return r}
 return anchor(blob,name)};

// Banyak file sekaligus. Mengembalikan null bila platform ini lebih baik memakai ZIP (desktop/Android).
L.canMany=()=>NAT()||IOS;
L.saveMany=async(items,o={})=>{ // items: [{blob,name,album?}]
 if(NAT()){let n=0;for(const it of items){await o.beforeSave?.();const r=await L.save(it.blob,it.name,{album:it.album||o.album});if(r.kind=="saved")n++}return{kind:"saved",msg:`Saved ${n} file${n==1?"":"s"}${L.hasGallery()?" to your gallery":""}`}}
 if(IOS){const fs=items.map(it=>{const b=norm(it.blob,it.name);return new File([b],it.name,{type:b.type})});
  if(canShare(fs)){const r=await share(fs);if(r)return r}}
 return null};

// ===================== Kartu progres yang stabil =====================
// Satu elemen yang dibuat sekali lalu hanya diperbarui isinya (tidak dibuat ulang seperti toast). Bar bergerak lewat transform+transition,
// angka dibatasi ±8x/detik, persentase tidak pernah mundur selama satu pekerjaan.
function progressCard(className=""){
const P={};
let el,raf=0,floor=0,hide=0,last=0,V={title:"",sub:"",pct:0,ind:false};
const q=s=>el&&el.querySelector(s);
const mk=()=>{if(el&&el.isConnected)return el;el=document.createElement("div");el.className=className?"lprog "+className:"lprog";el.setAttribute("role","status");el.setAttribute("aria-live","polite");
 el.innerHTML='<div class=lp-h><b class=lp-t></b><span class=lp-p></span></div><div class=lp-s></div><div class=lp-bar><i></i></div><div class=lp-controls hidden></div>';document.body.append(el);return el};
const flush=()=>{raf=0;last=Date.now();if(!el)return;q(".lp-t").textContent=V.title;q(".lp-s").textContent=V.sub;
 q(".lp-p").textContent=V.ind?"":Math.round(V.pct)+"%";el.classList.toggle("ind",!!V.ind);q(".lp-bar i").style.transform="scaleX("+(V.ind?1:V.pct/100)+")"};
const sched=()=>{if(raf)return;const w=Math.max(0,240-(Date.now()-last));raf=setTimeout(()=>requestAnimationFrame(flush),w)};
P.controls=actions=>{
 if(!el&&!actions)return;
 mk();
 const bar=q(".lp-controls");
 bar.replaceChildren();bar.hidden=!actions;
 el.classList.toggle("interactive",!!actions);
 if(!actions)return;
 const button=(text,onClick)=>{
  const control=document.createElement("button");
  control.className="chip";control.type="button";control.textContent=text;control.onclick=onClick;
  bar.append(control);
 };
 if(actions.label){
  button(actions.label,actions.run);
  button("Dismiss",()=>P.hide());
 }else{
  button(actions.paused?"Resume":"Pause",actions.onPause);
  button("Cancel",actions.onCancel);
 }
};
P.start=(title,sub="")=>{clearTimeout(hide);clearTimeout(raf);raf=0;floor=0;V={title,sub,pct:0,ind:false};mk();P.controls(null);el.classList.remove("done","err","out");flush();requestAnimationFrame(()=>el&&el.classList.add("in"))};
// o: {title, sub, pct (0-100), ind (true = tanpa persentase)}
P.set=o=>{if(!el)return;if(o.pct!=null){o.pct=Math.max(floor,Math.min(100,+o.pct||0));floor=o.pct}Object.assign(V,o);sched()};
const end=(cls,title,sub,ms,action)=>{if(!el)mk();P.controls(action);clearTimeout(raf);raf=0;clearTimeout(hide);V.title=title;V.sub=sub||"";V.ind=false;if(cls=="done")V.pct=100;flush();el.classList.add(cls,"in");
 if(action)return;
 hide=setTimeout(()=>{if(!el)return;el.classList.add("out");setTimeout(()=>{if(el&&el.classList.contains("out")){el.remove();el=null}},400)},ms)};
P.done=(title,sub,action)=>end("done",title,sub,2600,action);
P.fail=(title,sub,action)=>end("err",title,sub,6000,action);
P.hide=()=>{if(!el)return;clearTimeout(hide);clearTimeout(raf);raf=0;el.remove();el=null};
return P;
}
window.LProg=progressCard();
const progress=progressCard("download-progress");
let download,zipScript;
const loadZip=()=>window.JSZip?Promise.resolve():zipScript||=(new Promise((resolve,reject)=>{
 const script=document.createElement("script");
 script.src="https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js";
 script.onload=resolve;
 script.onerror=()=>{script.remove();reject(new Error("Couldn't load ZIP support"))};
 document.head.append(script);
})).catch(error=>{zipScript=null;throw error});

L.download=async items=>{
 if(!items.length)return false;
 if(download){toast("A download is already in progress");return false}
 const job={paused:false,cancelled:false};
 download=job;
 const checkpoint=async()=>{
  while(job.paused&&!job.cancelled)await new Promise(resolve=>{job.wake=resolve});
  if(job.cancelled)throw new DOMException("Download cancelled","AbortError");
 };
 const controls=()=>progress.controls({paused:job.paused,onPause:()=>{
  job.paused=!job.paused;
  if(job.paused)job.controller?.abort();
  else job.wake?.();
  progress.set({sub:job.paused?"Download paused":"Resuming…",ind:false});
  controls();
 },onCancel:()=>{
  job.cancelled=true;
  job.controller?.abort();
  job.wake?.();
  progress.controls(null);
  progress.set({sub:"Stopping download…",ind:false});
 }});
 progress.start(items.length===1?"Downloading file":`Downloading ${items.length} files`,items[0].name);
 controls();
 try{
  const transfer=NAT()&&window.Capacitor?.isPluginAvailable?.("MikaVideoTransfer")&&plug("Media")?plug("MikaVideoTransfer"):null;
  if(transfer&&items.length<=40&&items.some(item=>item.nativeVideo)){
   for(const [index,item] of items.entries()){
    await checkpoint();
    if(item.nativeVideo){
     const id=crypto.randomUUID();
     const album=item.album||"MIKA";
     let listener;
     try{
      listener=await transfer.addListener("progress",event=>{
       if(event.id===id&&!job.paused&&!job.cancelled&&event.total>0)
        progress.set({ind:false,pct:(index+Math.min(event.loaded/event.total,1)*.9)/items.length*100});
      });
      let uri="";
      while(!uri){
       await checkpoint();
       const controller=new AbortController();
       job.controller=controller;
       let stopping;
       const stop=()=>{stopping=transfer.stop({id,retain:job.paused&&!job.cancelled}).catch(()=>{})};
       try{
        progress.set({sub:item.name,ind:true});
        const url=await item.nativeVideo();
        if(controller.signal.aborted)continue;
        if(!url)throw new Error("Video URL unavailable");
        controller.signal.addEventListener("abort",stop,{once:true});
        const result=await transfer.download({id,url,name:item.name});
        if(!controller.signal.aborted){
         uri=result.uri;
         if(!uri)throw new Error("Downloaded video unavailable");
        }
        else await transfer.discard({id});
       }catch(error){if(!controller.signal.aborted)throw error}
       finally{
        controller.signal.removeEventListener("abort",stop);
        await stopping;
        job.controller=null;
       }
      }
      await checkpoint();
      progress.controls(null);
      progress.set({sub:"Saving file…",ind:false});
      await plug("Media").saveVideo({path:uri,albumIdentifier:await albumId(album),fileName:item.name.replace(/\.[^.]+$/,"")});
      if(index+1<items.length)controls();
     }finally{
      await listener?.remove().catch(()=>{});
      await transfer.discard({id}).catch(()=>{});
     }
    }else{
     let blob;
     while(!blob){
      await checkpoint();
      const controller=new AbortController();
      job.controller=controller;
      try{blob=await item.read({signal:controller.signal})}
      catch(error){if(!controller.signal.aborted)throw error}
      finally{job.controller=null}
     }
     await checkpoint();
     await L.save(blob,item.name,{album:item.album});
    }
    progress.set({ind:false,pct:(index+1)/items.length*100});
   }
   progress.done(items.length===1?"Saved to your gallery":`Saved ${items.length} files to your gallery`);
   return true;
  }
  const files=[];
  for(const [index,item] of items.entries()){
   let blob;
   while(!blob){
    await checkpoint();
    const transfer=new AbortController();
    job.controller=transfer;
    progress.set({sub:item.name,ind:true});
    try{
     blob=await item.read({signal:transfer.signal,onProgress:(loaded,total)=>{
      if(!transfer.signal.aborted&&total)progress.set({ind:false,pct:(index+Math.min(loaded/total,1))/items.length*90});
     }});
    }catch(error){if(!transfer.signal.aborted)throw error}
    finally{job.controller=null}
   }
   files.push({...item,blob});
   progress.set({ind:false,pct:(index+1)/items.length*90});
  }
  await checkpoint();
  let result;
  if(files.length===1){
   progress.controls(null);
   progress.set({sub:"Saving file…"});
   const [file]=files;
   result=await L.save(file.blob,file.name,{album:file.album});
  }else{
   if(L.canMany()&&files.length<=40){
    progress.set({sub:"Saving files…"});
    if(!NAT())progress.controls(null);
    result=await L.saveMany(files,{beforeSave:checkpoint});
   }
   if(!result){
    controls();
    progress.set({sub:"Preparing ZIP…",ind:true});
    await loadZip();
    await checkpoint();
    const zip=new JSZip();
    files.forEach((file,index)=>zip.file(String(index+1).padStart(3,"0")+"_"+file.name,file.blob));
    const archive=await zip.generateAsync({type:"blob",compression:"STORE"});
    await checkpoint();
    progress.controls(null);
    result=await L.save(archive,`photos-${files.length}.zip`);
   }
  }
  if(result.kind==="pending"){progress.hide();return false}
  if(result.kind==="cancelled"){progress.done("Download cancelled");return false}
  progress.done(result.msg||"Download ready");
  return result.kind==="saved"||result.kind==="shared";
 }catch(error){
  if(job.cancelled)progress.done("Download cancelled");
  else progress.fail("Couldn't download",error.message||"Try again");
  return false;
 }finally{download=null}
};
})();
