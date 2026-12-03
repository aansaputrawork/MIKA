// Adapter: menyediakan API window.claude.use("user"|"db"|"assets"|"downloads") di atas Supabase,
// sehingga seluruh logika UI MIKA Photos yang lama tetap berjalan tanpa diubah.
(()=>{const C=window.MIKA_CONFIG||window.LUMEN_CONFIG||{};
window.MIKA_CONFIG=C;
if(!C.SUPABASE_URL||!C.SUPABASE_ANON_KEY){window.claude=null;return}
const sb=supabase.createClient(C.SUPABASE_URL,C.SUPABASE_ANON_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,flowType:"pkce"}});
window.sb=sb;let uid,SP;const R={},L={},TM={},RT=new Set(),META=new Map();
const OR="mika_orphans",LEGACY_OR="lumen_orphans";
function recoveryRows(){
 const read=key=>{
  const rows=JSON.parse(localStorage.getItem(key)||"[]");
  if(!Array.isArray(rows))throw new Error("Invalid recovery queue");
  return rows;
 };
 const rows=read(OR);
 if(localStorage.getItem(LEGACY_OR)==null)return rows;
 const legacy=read(LEGACY_OR);
 const byOwnerAndId=new Map([...legacy,...rows].map(row=>[JSON.stringify([row.user_id,row.id]),row]));
 const merged=[...byOwnerAndId.values()];
 // Keep the old journal if saving the renamed copy fails.
 try{
  localStorage.setItem(OR,JSON.stringify(merged));
  localStorage.removeItem(LEGACY_OR);
 }catch(_){}
 return merged;
}
const orph=()=>{try{return uid?recoveryRows().filter(row=>row.user_id===uid):[]}catch(_){return[]}};
const setOr=rows=>{
 if(!uid)return;
 const others=recoveryRows().filter(row=>row.user_id!==uid);
 localStorage.setItem(OR,JSON.stringify([...others,...rows.filter(row=>row.user_id===uid)]));
};
const login=()=>MikaLogin.show(sb); // UI ada di login.js; autentikasi tetap Supabase (signInWithPassword/signUp)
let authGeneration=0, observedOwner, reloading=false;
function ses(){
 if(reloading)return Promise.reject(new Error("Session changed"));
 if(SP)return SP;
 const generation=authGeneration;
 const pending=sb.auth.getSession().then(async ({data,error})=>{
  if(error)throw error;
  if(generation!==authGeneration)throw new Error("Session changed");
  const session=data.session||await login();
  if(generation!==authGeneration||(observedOwner!==undefined&&observedOwner!==session.user.id))throw new Error("Session changed");
  uid=session.user.id;
  return session;
 }).catch(error=>{if(SP===pending)SP=null;throw error});
 return SP=pending;
}
sb.auth.onAuthStateChange((event,session)=>{
  const previousOwner=observedOwner;
  observedOwner=session?.user.id??null;
  if(reloading)return;
  if((event==="SIGNED_OUT"&&(uid||SP))||(observedOwner&&(uid||previousOwner)&&(uid||previousOwner)!==observedOwner)){
    authGeneration++;reloading=true;signedCache.clear();META.clear();SP=null;uid=null;
    Object.keys(R).forEach(k=>delete R[k]);
    Object.keys(L).forEach(k=>delete L[k]);
    Object.values(TM).forEach(clearTimeout);
    RT.clear();
    setTimeout(()=>{history.replaceState(history.state,"","#home");location.reload()},0);
  }else if(session&&uid===observedOwner){SP=Promise.resolve(session)}
});

// Session-scoped signed URL cache: metadata changes must not reload unchanged media.
const signedCache=new Map();
let signedOwner="";
async function sign(rows,raw){
 if(signedOwner!==uid){signedCache.clear();signedOwner=uid}
 const owner=uid,now=Date.now(),P=new Set(),M=Object.create(null);
 raw.forEach(r=>{
  if(r.storage_path)P.add(r.storage_path);
  if(r.data?.tid)P.add(r.data.tid);
 });
 const missing=[];
 for(const path of P){
  const entry=signedCache.get(path);
  if(entry&&entry.expires>now+300000)M[path]=entry.url;
  else missing.push(path);
 }
 for(let start=0;start<missing.length;start+=200){
  if(uid!==owner)throw new Error("Account changed");
  const {data,error}=await sb.storage.from("photos").createSignedUrls(missing.slice(start,start+200),86400);
  if(error)throw error;
  (data||[]).forEach(x=>{
   if(x.signedUrl){M[x.path]=x.signedUrl;if(uid===owner&&signedOwner===owner)signedCache.set(x.path,{url:x.signedUrl,expires:now+86400000})}
  });
 }
 for(const [path,entry] of signedCache)if(entry.expires<=now)signedCache.delete(path);
 rows.forEach((x,i)=>{
  const r=raw[i];
  x.doc.th=r.data.tid?M[r.data.tid]||"":"";
  x.doc.sp=r.storage_path?"supabase":r.google_drive_file_id?"drive":"";
  // Older builds stored a Supabase+Drive backup in google_drive_file_id.
  // Prefer the dedicated backup_drive_file_id, but keep legacy rows readable.
  const backupId=r.backup_drive_file_id||(r.storage_path?r.google_drive_file_id:"");
  x.doc.bs=r.storage_path?(backupId?"done":(r.backup_status||"none")):"none";
  x.doc.bid=backupId||"";
  x.doc.gid=r.google_drive_file_id||"";
  x.doc.cid=r.drive_conn_id||"";
  x.doc.url=r.storage_path?(M[r.storage_path]||""):x.doc.th;
 });
}

async function load(n){
 const owner=uid;if(!owner)throw new Error("Authentication required");
 const data=[];
 let cursor;
 for(;;){
  let query=sb.from(n).select("*").eq("user_id",owner).order("id").limit(500);
  if(cursor!==undefined)query=query.gt("id",cursor);
  const {data:page,error}=await query;
  if(error)throw error;
  if(uid!==owner)throw new Error("Account changed");
  if(!page.length)break;
  data.push(...page);
  cursor=page.at(-1).id;
  if(page.length<500)break;
 }
 const rows=data.map(r=>({
  id:r.id,
  doc:n=="photos"?{...r.data}:r.data
 }));
 if(uid!==owner)throw new Error("Account changed");
 if(n=="photos")await sign(rows,data);
 if(uid!==owner)throw new Error("Account changed");
 R[n]=rows;
 (L[n]||[]).forEach(f=>f(rows));
 return rows;
}
const rl=n=>{clearTimeout(TM[n]);TM[n]=setTimeout(()=>load(n).catch(()=>{}),250)};
function watch(n,f,er){(L[n]=L[n]||[]).push(f);if(R[n])f(R[n]);else load(n).catch(er||(()=>{}));
if(!RT.has(n)){RT.add(n);sb.channel("mika_"+n).on("postgres_changes",{event:"*",schema:"public",table:n},()=>rl(n)).subscribe()}return()=>{}}
async function writeDetails(run){
 const request=new AbortController();
 const error=new Error("Saving to MIKA library timed out.");
 let timer;
 const deadline=new Promise((_,reject)=>{
  timer=setTimeout(()=>{request.abort(error);reject(error)},15000);
 });
 try{return await Promise.race([run(request.signal),deadline])}
 finally{clearTimeout(timer)}
}
const drivePromotion=(query,source)=>query.is("deleted_at",null).is("storage_path",null).eq("google_drive_file_id",source);
async function put(n,id,d,driveOrigin){
 if(n==="settings" && id.startsWith("album-cover:")){
  const {error}=await sb.from(n).upsert({id,user_id:uid,data:d},{onConflict:"user_id,id"});
  if(error)throw error;
  rl(n);
  return;
 }
 let data=d,cols={};

 if(n=="photos"){
  const{url,th,sp,bs,bid,gid,cid,...rest}=d;
  data=rest;

  const m=META.get(d.aid);
  if(m){
   const cloud=m.prov=="supabase";
   cols={
    storage_provider:cloud?"supabase":"drive",
    storage_path:cloud?d.aid:null,
    google_drive_file_id:cloud?null:(m.did||null),
    backup_drive_file_id:cloud?(m.did||null):null,
    backup_status:cloud?(m.bs||(m.did?"done":"none")):"none",
    drive_conn_id:m.cid||null,
    mime_type:d.type||null,
    file_size:d.size||null,
    original_file_name:d.name||null
   };
  }
 }

 const owner=uid;
 if(!owner)throw new Error("Account changed");
 const recoverable=n==="photos"&&!!META.get(d.aid)&&!!(cols.storage_path||cols.google_drive_file_id);
 if(recoverable&&META.get(d.aid)?.sha256)data={...data,sha256:META.get(d.aid).sha256};
 const row={id,user_id:owner,data,...cols};
 if(recoverable){setOr([...orph().filter(x=>x.id!==id),driveOrigin?{...row,_driveOrigin:driveOrigin}:row])}
 try{
  await writeDetails(async signal=>{
   if((await sb.auth.getSession()).data.session?.user.id!==owner||uid!==owner)throw new Error("Account changed");
   if(signal.aborted)throw signal.reason;
   let update=sb.from(n).update({data,...cols}).eq("id",id).eq("user_id",owner);
   if(driveOrigin)update=drivePromotion(update,driveOrigin);
   const {data:updated,error}=await update.select("id").abortSignal(signal);
   if(error)throw error;
   if(uid!==owner)throw new Error("Account changed");
   if(signal.aborted)throw signal.reason;
   if(!updated.length){
    if(driveOrigin)throw new Error("Drive entry changed before the Cloud copy was saved");
    const {error:insertError}=await sb.from(n).insert(row).abortSignal(signal);
    if(insertError)throw insertError;
   }
   if(uid!==owner)throw new Error("Account changed");
  });
  if(recoverable)setOr(orph().filter(x=>x.id!==id));
 }catch(e){
  if(recoverable){const err=new Error("File uploaded; metadata pending recovery");err.code="metadata_pending";err.cause=e;throw err}
  throw e;
 }
 if(d.aid)META.delete(d.aid);
 rl(n);
 if(cols.backup_status==="pending")window.LDrive?.requestBackup?.();
}
const coll=n=>({doc:id=>({set:d=>put(n,id,d),async delete(){const{error}=await sb.from(n).delete().eq("id",id).eq("user_id",uid);if(error)throw error;rl(n)},
 onSnapshot:(cb,er)=>watch(n,rows=>{const r=rows.find(x=>x.id===id);cb({data:()=>r?r.doc:undefined})},er)}),
 onSnapshot:(cb,er)=>watch(n,rows=>cb({docs:rows.map(r=>({id:r.id,data:()=>r.doc}))}),er)});
const DB={doc:()=>({collection:coll}),collection:coll};

const BIG=6291456;

const tusEndpoint=()=>{
 const url=new URL(C.SUPABASE_URL+"/storage/v1/upload/resumable");
 if(/^[a-z]{20}\.supabase\.co$/.test(url.hostname))url.hostname=url.hostname.replace(".supabase.co",".storage.supabase.co");
 return url.href;
};
const tusUp=(key,f,onProgress,signal,attempt)=>new Promise(res=>{
 sb.auth.getSession().then(({data:{session:s}})=>{
  if(!s||!key.startsWith(s.user.id+"/"))throw new Error("Invalid upload owner");
  if(signal?.aborted)throw signal.reason||new DOMException("Upload stopped","AbortError");
  let timer,finished=false,resumeError,savedUrl=attempt.tusUrl;
  const finish=error=>{
   if(finished)return;
   finished=true;
   clearTimeout(timer);
   signal?.removeEventListener("abort",abort);
   removeEventListener("offline",offline);
   res({error});
  };
  const stop=error=>{finish(error);Promise.resolve(u.abort()).catch(()=>{})};
  const abort=()=>stop(signal.reason||new DOMException("Upload stopped","AbortError"));
  const offline=()=>stop(off());
  const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>stop(new Error("Upload stopped responding. Retry to resume the same file.")),60000)};
  const report=(sent,total,confirmed=false)=>{
   if(finished||!Number.isFinite(sent)||!Number.isFinite(total)||total<=0)return;
   const loaded=Math.min(total,Math.max(attempt.tusReported||0,sent));
   attempt.tusReported=loaded;
   const pct=Math.round(loaded/total*100);
   onProgress?.(confirmed&&sent>=total?100:Math.min(99,pct),loaded,total);
  };
  const u=new tus.Upload(f,{
   endpoint:tusEndpoint(),
   uploadUrl:attempt.tusUrl||null,
   retryDelays:[1000,3000,8000],
   headers:{authorization:"Bearer "+s.access_token,"x-upsert":"false"},
   uploadDataDuringCreation:true,
   removeFingerprintOnSuccess:true,
   chunkSize:BIG,
   fingerprint:async()=>JSON.stringify(["mika-tus-v2",s.user.id,key,f.name,f.type,f.size,f.lastModified]),
   metadata:{bucketName:"photos",objectName:key,contentType:f.type||"application/octet-stream",cacheControl:"3600"},
   onUploadUrlAvailable:()=>{attempt.tusUrl=u.url},
   onBeforeRequest:async()=>{
    reset();
    if(attempt.tusUrl&&attempt.tusUrl!==savedUrl){
     await f._mikaQueue?.checkpoint(attempt);
     savedUrl=attempt.tusUrl;
    }
    if(finished)throw new DOMException("Upload stopped","AbortError");
   },
   onAfterResponse:(request,response)=>{
    if(request.getMethod()!=="HEAD")return;
    const status=response.getStatus();
    if(status===423||status===429||status>=500){
     resumeError=Object.assign(new Error("Upload server is busy. Retry to resume the same file."),{status});
     // Throw before tus-js-client can replace this session with a new upload.
     throw resumeError;
    }
    if(status<200||status>=300){
     resumeError=Object.assign(new Error(status===404||status===410
      ?"The upload session expired. Select the file again to start a new upload."
      :"Couldn't resume the upload. Try signing in again."),{status,code:status===404||status===410?"upload_expired":undefined});
     throw resumeError;
    }
    resumeError=null;
    const offset=response.getHeader("Upload-Offset"),length=response.getHeader("Upload-Length");
    if(offset!==null&&length!==null)report(Number(offset),Number(length),true);
   },
   onShouldRetry:error=>{
    const status=resumeError?.status??error.originalResponse?.getStatus()??0;
    if(status===409&&error.originalRequest?.getMethod()==="POST")return false;
    return navigator.onLine&&(status<400||status>=500||[409,423,429].includes(status));
   },
   onProgress:(sent,total)=>{reset();report(sent,total)},
   onChunkComplete:(_,sent,total)=>{reset();report(sent,total,true)},
   onError:error=>finish(resumeError||error),
   onSuccess:()=>finish(null),
  });
  signal?.addEventListener("abort",abort,{once:true});
  addEventListener("offline",offline,{once:true});
  reset();
  (attempt.tusUrl||attempt.skipTusHistory?Promise.resolve([]):u.findPreviousUploads()).then(history=>{
   if(finished)return;
   const previous=history.find(entry=>entry.metadata?.objectName===key&&entry.metadata?.bucketName==="photos"&&entry.size===f.size);
   if(previous)u.resumeFromPreviousUpload(previous);
   u.start();
  }).catch(finish);
 }).catch(error=>res({error}));
});

const xhrUp=(key,f,onProgress,signal)=>new Promise(resolve=>{
 const s=sb.auth.getSession();
 s.then(({data:{session}})=>{
  if(!session||!key.startsWith(session.user.id+"/"))throw new Error("Invalid upload owner");
  if(signal?.aborted)throw signal.reason||new DOMException("Upload stopped","AbortError");
  const x=new XMLHttpRequest(),abort=()=>x.abort();
  const path=key.split("/").map(encodeURIComponent).join("/");
  x.open("POST",C.SUPABASE_URL+"/storage/v1/object/photos/"+path);
  x.setRequestHeader("Authorization","Bearer "+session.access_token);
  x.setRequestHeader("apikey",C.SUPABASE_ANON_KEY);
  x.setRequestHeader("Content-Type",f.type||"application/octet-stream");
  x.setRequestHeader("x-upsert","false");

  x.upload.onprogress=e=>{
   if(e.lengthComputable&&onProgress){
    onProgress(Math.round(e.loaded/e.total*100),e.loaded,e.total);
   }
  };

  x.onload=()=>{
   if(x.status>=200&&x.status<300)resolve({error:null});
   else{
    let msg=x.responseText||"Upload failed";
    try{msg=JSON.parse(msg).message||msg}catch(e){}
    resolve({error:Object.assign(new Error(msg),{status:x.status})});
   }
  };
  x.onerror=()=>resolve({error:off()});
  x.onabort=()=>resolve({error:signal?.reason||new Error("Upload cancelled")});
  x.ontimeout=()=>resolve({error:new Error("Upload timed out")});
  x.timeout=30*60*1000;
  x.onloadend=()=>signal?.removeEventListener("abort",abort);
  signal?.addEventListener("abort",abort,{once:true});
  x.send(f);
 }).catch(e=>resolve({error:e}));
});

const off=()=>Object.assign(new Error("You're offline. Check your connection and try again."),{code:"offline"});

const MAX_HASH_BYTES=32*1024*1024;
const digest=async buffer=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",buffer)),byte=>byte.toString(16).padStart(2,"0")).join("");
async function storedObject(bucket,key){
 const slash=key.lastIndexOf("/"),name=key.slice(slash+1);
 const result=await bucket.list(key.slice(0,slash),{search:name,limit:100}).catch(()=>null);
 return result?.error?null:result?.data?.find(object=>object.name===name);
}
async function matchesStoredFile(bucket,key,object,file,sha256,signal){
 if(!sha256||Number(object.metadata?.size)!==file.size)return false;
 const {data,error}=await bucket.createSignedUrl(key,60);
 if(error)throw error;
 if(!data?.signedUrl)throw new Error("Couldn't verify the existing cloud file.");
 const response=await fetch(data.signedUrl,{signal});
 if(!response.ok)throw new Error("Couldn't verify the existing cloud file.");
 const bytes=await response.arrayBuffer();
 return bytes.byteLength===file.size&&await digest(bytes)===sha256;
}
const uploads=new WeakMap();
const AS={
 async upload(f,onProgress,signal,{sign=true}={}){
  if(!navigator.onLine)throw off();
  const session=await ses(),owner=session.user.id;
  if(!f||!Number.isSafeInteger(f.size)||f.size<=0)throw new Error("Empty or invalid file");
  if(!/^image\/|^video\//i.test(f.type||""))throw new Error("Unsupported media type");
  const checkOwner=async()=>{if(uid!==owner||(await sb.auth.getSession()).data.session?.user.id!==owner)throw new Error("Account changed during upload")};
  await checkOwner();
  // Bound memory use: WebCrypto digest requires a complete buffer.
  let sha256="";
  if(!f._th&&f.size<=MAX_HASH_BYTES&&globalThis.crypto?.subtle){
   try{sha256=await digest(await f.arrayBuffer())}catch(e){console.warn("Media checksum unavailable",e)}
  }
  await checkOwner();

  const mode=(f._th||f._forceSupabase)?"supabase":(f._mode||window.MIKA_MODE||"supabase"); // f._mode: dipakai backup otomatis/impor agar tidak bergantung pada pilihan global

  const selected=f._conn??window.MIKA_DRIVE??"";
  const conn=mode==="supabase"?"":window.LDrive?.uploadConnection?.(selected)||selected;
  const keyByMode=JSON.stringify([owner,mode,conn]);
  const previous=uploads.get(f)||f._mikaQueue?.job.attempt;
  let previousScope;
  if(mode==="supabase"&&f._mikaQueue?.job.automatic&&previous?.scope){
   try{previousScope=JSON.parse(previous.scope)}catch(_){}
  }
  // Both modes upload the same Cloud original. Reuse its checkpoint when an
  // automatic job is resumed after its Drive destination was switched off.
  const downgrade=previousScope?.[0]===owner&&previousScope?.[1]==="both";
  const attempt=previous?.scope===keyByMode||downgrade?previous:{scope:keyByMode,drive:{}};
  attempt.scope=keyByMode;
  uploads.set(f,attempt);
  if(signal?.aborted)throw signal.reason||new DOMException("Upload stopped","AbortError");

  if(mode==="drive"){
   const did=attempt.completed||await LDrive.up(f,onProgress,{
    signal,conn,attempt:attempt.drive,remember:()=>f._mikaQueue?.checkpoint(attempt),
   });
   await checkOwner();
   attempt.completed=did;
   await f._mikaQueue?.checkpoint(attempt);
   META.set(did,{prov:"drive",did,bs:"done",cid:attempt.drive.conn,sha256});
   return{id:did,url:"",sizeBytes:f.size};
  }

  const big=!f._th&&f.size>BIG&&window.tus;
  const directory=`${owner}/${f._th?"thumbs/":""}`;
  const filename=f.name.replace(/[^\w.-]/g,"_");
  const freshKey=()=>directory+(globalThis.crypto?.randomUUID?.()||Date.now()+"_"+Math.random().toString(36).slice(2))+"_"+filename;
  let key=attempt.key||=(big?`${directory}${f.lastModified}_${f.size}_${filename}`:freshKey());
  const bucket=sb.storage.from("photos");
  if(!attempt.completed){
   const interrupted=attempt.started;
   attempt.started=true;
   await f._mikaQueue?.checkpoint(attempt);
   const transfer=()=>big?tusUp(key,f,onProgress,signal,attempt):xhrUp(key,f,onProgress,signal);
   const {error}=await transfer();
   if(error){
    if(signal?.aborted)throw signal.reason||new DOMException("Transfer stopped","AbortError");
    if(!navigator.onLine)throw off();
    const status=error.status??error.originalResponse?.getStatus();
    if(status!==409&&!interrupted)throw error;
    const existing=await storedObject(bucket,key);
    if(!existing){
     if(error.code==="upload_expired"&&f._mikaQueue){
      delete attempt.tusUrl;
      delete attempt.tusReported;
      attempt.skipTusHistory=true;
      await f._mikaQueue.checkpoint(attempt);
      throw new Error("The upload session expired. Retry to send the queued file again.");
     }
     throw error;
    }
    let matches;
    // The original TUS key is shared by files with the same name, size and date.
    if(big&&!attempt.unique)matches=await matchesStoredFile(bucket,key,existing,f,sha256,signal);
    else matches=interrupted&&Number(existing.metadata?.size)===f.size;
    if(matches){
     await checkOwner();
     const {data:rows,error:lookup}=await sb.from("photos").select("id,deleted_at")
      .eq("user_id",owner).eq("storage_path",key).limit(1);
     if(lookup)throw lookup;
     if(rows?.length)throw Object.assign(new Error(rows[0].deleted_at
      ?"This file is in Recently Deleted. Recover it to use it again."
      :"This file is already in your MIKA library."),{code:"already_uploaded"});
    }else{
     if(status!==409)throw error;
     // A different object at this location must keep its original bytes.
     key=attempt.key=freshKey();
     attempt.unique=true;
     delete attempt.tusUrl;
     delete attempt.tusReported;
     await f._mikaQueue?.checkpoint(attempt);
     const retry=await transfer();
     if(retry.error)throw retry.error;
    }
   }
   attempt.completed=key;
   await f._mikaQueue?.checkpoint(attempt);
  }
  await checkOwner();
  let url="";
  if(!f._th)META.set(key,{prov:"supabase",bs:mode==="both"?"pending":"none",cid:mode==="both"?conn||null:null,sha256});
  if(sign)try{url=(await bucket.createSignedUrl(key,3600)).data?.signedUrl||""}catch(_){}
  return{id:key,url,sizeBytes:f.size};

 },

 async delete(id){
  if(id&&id.includes("/")){
   const session=await ses();if(!uid||session.user.id!==uid||!id.startsWith(uid+"/"))throw new Error("Invalid storage ownership");
   const{error}=await sb.storage.from("photos").remove([id]);
   if(error)throw error;
  }
 }
};

const DL={save:async({filename,data,album})=>window.LDL?LDL.save(data,filename,{album}):(()=>{const a=document.createElement("a"),u=URL.createObjectURL(data);a.href=u;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),6e4);return{kind:"saved",msg:"Saved to Downloads"}})()}; // jalur sebenarnya ada di download.js
window.claude={use:async n=>{const s=await ses();if(n=="user")return{id:async()=>s.user.id,me:async()=>({name:s.user.user_metadata?.name||"",email:s.user.email})};return{db:DB,assets:AS,downloads:DL}[n]||null}};
window.LSB={async freshMediaURL(p){const owner=uid,key=p.aid;if(!owner||typeof key!=="string"||!key.startsWith(owner+"/"))throw new Error("Invalid media path");const {data,error}=await sb.storage.from("photos").createSignedUrl(key,3600);if(error)throw error;if(uid!==owner)throw new Error("Account changed");if(!data?.signedUrl)throw new Error("Media URL unavailable");signedCache.set(key,{url:data.signedUrl,expires:Date.now()+3600000});p.url=data.signedUrl;return p.url},reload:n=>load(n),loaded:n=>!!R[n],docs:n=>(R[n]||[]).map(r=>({...r.doc,id:r.id})),meta:(k,v)=>META.set(k,v),orphans:()=>orph().length,
 promoteDrivePhoto:(id,data,source)=>put("photos",id,data,source),
 async hasPhoto(id){
  const owner=uid;
  if(!owner)throw new Error("Authentication required");
  const {data,error}=await sb.from("photos").select("id").eq("user_id",owner).eq("id",id).maybeSingle();
  if(error)throw error;
  if(uid!==owner)throw new Error("Account changed");
  return !!data;
 },
 async retryOrphans(id){
  const owner=uid;
  if(!owner)throw new Error("Authentication required");
  let recovered=0;
  for(const {_driveOrigin,...row} of orph().filter(row=>!id||row.id===id)){
   if(uid!==owner)throw new Error("Account changed");
   let verify=false;
   if(_driveOrigin){
    const {id:photoId,user_id:photoOwner,...fields}=row;
    const {data,error}=await drivePromotion(sb.from("photos").update(fields).eq("id",photoId).eq("user_id",photoOwner),_driveOrigin).select("id");
    if(error)continue;
    verify=!data.length;
   }else{
    const {error}=await sb.from("photos").insert(row);
    if(error&&error.code!=="23505")continue;
    verify=!!error;
   }
   if(verify){
    const {data,error:check}=await sb.from("photos").select("id,storage_path,google_drive_file_id").eq("user_id",owner).eq("id",row.id).maybeSingle();
    if(check||!data||data.storage_path!==(row.storage_path||null)||data.google_drive_file_id!==(row.google_drive_file_id||null))continue;
   }
   if(uid!==owner)throw new Error("Account changed");
   setOr(orph().filter(record=>record.id!==row.id));
   if(row.data?.aid)META.delete(row.data.aid);
   recovered++;
  }
  await load("photos");
  if(recovered)window.LDrive?.requestBackup?.();
  return recovered;
 },
 async logout(){await sb.auth.signOut();location.reload()}};
})();
