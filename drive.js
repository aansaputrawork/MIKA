// Google Drive: pemanggil Edge Function, upload resumable, UI pengaturan, indikator.
(()=>{const C=window.MIKA_CONFIG||{};if(!window.sb)return;
const FN=(C.FUNCTIONS_URL||C.SUPABASE_URL+"/functions/v1").replace(/\/drive\/?$/,"")+"/drive"; // FUNCTIONS_URL boleh berakhiran /drive atau tidak
const MSG={offline:"You're offline. Check your connection and try again.",not_connected:"Google Drive isn't connected. Connect it in Profile → Google Drive.",token_expired:"Your Google Drive session has expired. Reconnect it in Profile.",quota:"Your Google Drive is full. Free up some space and try again.",folder_missing:"The destination folder wasn't found. Choose another folder in Profile.",upload_failed:"Upload to Google Drive failed.",no_thumb:"No preview available.",unauthorized:"Your session has expired. Please sign in again.",cloud_quota:"MIKA Cloud storage quota reached.",too_large:"The file exceeds your plan's file size limit.",not_media:"The selected item is not a photo or video.",error:"Something went wrong."};
const E=(c,m)=>Object.assign(new Error(m&&m!==c?m:(MSG[c]||c)),{code:c});
const D=window.LDrive={st:null,busy:false,uf:0,ff:[],lastErr:"",lastCid:"",retryOptions:null};
const hdr=async()=>{
 const {data,error}=await sb.auth.getSession();
 if(error||!data?.session)throw E("unauthorized");
 return {"Content-Type":"application/json",Authorization:"Bearer "+data.session.access_token,apikey:C.SUPABASE_ANON_KEY};
};
async function raw(action,body={},signal){
 if(!navigator.onLine)throw E("offline");
 const headers=await hdr();
 try{return await fetch(FN,{method:"POST",headers,body:JSON.stringify({action,...body}),signal})}
 catch(e){if(signal?.aborted)throw signal.reason||new DOMException("Transfer stopped","AbortError");throw E("offline")}
}
async function call(action,body,signal){const r=await raw(action,body,signal),j=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(E(j.code||"error",j.message),{status:r.status});return j}

const stalled=()=>E("offline","Connection interrupted. Retry to continue the Drive backup.");
const unconfirmed=()=>E("drive_stalled","Google Drive has not confirmed any more bytes. Tap Retry to continue.");
async function transferStep(run,signal){
 const controller=new AbortController(),abort=()=>controller.abort();
 if(signal?.aborted)throw signal.reason||new DOMException("Transfer stopped","AbortError");
 signal?.addEventListener("abort",abort,{once:true});
 addEventListener("offline",abort,{once:true});
 const timeout=setTimeout(abort,30000);
 const interrupted=new Promise((_,reject)=>{
  controller.signal.addEventListener("abort",()=>reject(signal?.reason||stalled()),{once:true});
 });
 try{return await Promise.race([run(controller.signal),interrupted])}
 finally{clearTimeout(timeout);signal?.removeEventListener("abort",abort);removeEventListener("offline",abort)}
}

function sendDriveChunk(url,file,start,end,resumable,onProgress,signal){
 if(signal?.aborted)throw signal.reason||new DOMException("Upload stopped","AbortError");
 return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();
  let idle;
  const stop=()=>xhr.abort();
  const reset=()=>{clearTimeout(idle);idle=setTimeout(stop,30000)};
  const finish=(error,result)=>{
   clearTimeout(idle);
   signal?.removeEventListener("abort",stop);removeEventListener("offline",stop);
   if(error)reject(error);else resolve(result);
  };
  xhr.open("PUT",url);
  xhr.setRequestHeader("Content-Type",file.type||"application/octet-stream");
  if(resumable)xhr.setRequestHeader("Content-Range",`bytes ${start}-${end-1}/${file.size}`);
  xhr.upload.onprogress=event=>{
   reset();
   if(event.lengthComputable)onProgress?.(Math.round((start+event.loaded)/file.size*100),start+event.loaded,file.size);
  };
  xhr.onload=()=>{
   if(xhr.status===308&&resumable)return finish(null,{});
   if(xhr.status>=200&&xhr.status<300){
    try{const id=JSON.parse(xhr.responseText).id;if(id)return finish(null,{id})}catch(_){}
   }
   if(resumable&&(xhr.status===404||xhr.status===410))return finish(null,{expired:true});
   finish(xhr.status===0||xhr.status>=500?stalled():E(/quota/i.test(xhr.responseText||"")?"quota":xhr.status===401?"token_expired":"upload_failed"));
  };
  xhr.onerror=()=>finish(stalled());
  xhr.onabort=()=>finish(signal?.aborted?(signal.reason||new DOMException("Upload stopped","AbortError")):stalled());
  signal?.addEventListener("abort",stop,{once:true});
  addEventListener("offline",stop,{once:true});
  reset();
  try{xhr.send(resumable?file.slice(start,end):file)}catch(error){finish(error)}
 });
}

D.up=async (file,onProgress,{signal,conn,backup=false,attempt={},remember}={})=>{
 const request=(action,body)=>transferStep(stepSignal=>call(action,body,stepSignal),signal);
 const mime=file.type||"application/octet-stream";
 if(!attempt.id){
  try{
   const reserved=await request("reserve_upload",{conn_id:conn});
   if(!reserved.file_id||!reserved.conn_id)throw E("upload_failed");
   Object.assign(attempt,{id:reserved.file_id,conn:reserved.conn_id});
   await remember?.(attempt);
  }catch(e){
   if(e.code!=="bad_request")throw e;
  }
 }
 const status=()=>request("upload_status",{conn_id:attempt.conn,upload_url:attempt.url,proof:attempt.proof,size:file.size});
 const clear=async()=>{delete attempt.url;delete attempt.proof;await remember?.(attempt)};
 for(let session=0;session<2;session++){
  let offset=0;
  if(attempt.url&&attempt.proof){
   const previous=await status();
   if(previous.file_id)return previous.file_id;
   if(previous.expired)await clear();
   else offset=previous.offset;
  }
  if(!attempt.url){
   const result=await request("init_upload",{name:file.name,mime,size:file.size,conn_id:attempt.conn??conn,file_id:attempt.id,backup});
   D.lastCid=result.conn_id||"";
   attempt.conn=D.lastCid;
   if(result.file_id)return result.file_id;
   if(!result.uploadUrl)throw E("upload_failed");
   if(!result.proof)return (await sendDriveChunk(result.uploadUrl,file,0,file.size,false,onProgress,signal)).id;
   Object.assign(attempt,{url:result.uploadUrl,proof:result.proof});
   await remember?.(attempt);
  }
  const chunk=4*1024*1024;
  for(;;){
   if(!Number.isSafeInteger(offset)||offset<0||offset>=file.size)throw E("upload_failed");
   let result;
   try{
    result=await sendDriveChunk(attempt.url,file,offset,Math.min(offset+chunk,file.size),true,onProgress,signal);
   }catch(error){
    if(error.code!=="offline"||!navigator.onLine||signal?.aborted)throw error;
    // The browser can lose the response even after Drive stores the chunk.
   }
   if(result?.id)return result.id;
   if(result?.expired){await clear();break}
   const progress=await status();
   if(progress.file_id)return progress.file_id;
   if(progress.expired){await clear();break}
   if(progress.offset<=offset)throw unconfirmed();
   offset=progress.offset;
  }
 }
 throw stalled();
};

let statusVersion=0,autoChange,autoBackupTask;
D.refresh=async()=>{
 const version=++statusVersion;
 let status;
 try{status=await transferStep(signal=>call("status",{},signal))}
 catch(e){status={...D.st,err:e.code||"offline"}}
 if(version!==statusVersion)return false;
 D.st=status;rr();
 return !status.err;
};
D.albumDrives=()=>live().map(d=>({...d}));
D.listAlbum=(connId,parentId="root",pageToken="",flatFolders=false)=>call("list_gallery",{conn_id:connId,parent_id:parentId,page_token:pageToken,flat_folders:flatFolders});
D.albumThumb=async(connId,fileId)=>{const r=await raw("import_thumb",{conn_id:connId,file_id:fileId});if(!r.ok)throw E("error","Couldn't load the Google Drive thumbnail");return r.blob()};
D.createAlbumFolder=(connId,parentId,name)=>call("create_gallery_folder",{conn_id:connId,parent_id:parentId,name});
D.renameAlbumFolder=(connId,fileId,name)=>call("rename_gallery_folder",{conn_id:connId,file_id:fileId,name});
D.trashAlbumFolder=(connId,fileId)=>call("trash_gallery_folder",{conn_id:connId,file_id:fileId});

D.init=()=>{const q=new URLSearchParams(location.search),r=q.get("drive");if(r){history.replaceState(null,"",location.pathname+location.hash);toast(r=="connected"?"Google Drive connected":"Couldn't connect Google Drive ("+(q.get("reason")||"error")+")")}if(q.get("share")){history.replaceState(null,"",location.pathname+location.hash);toast("Receiving shared files…")}sb.auth.getSession().then(({data:{session}})=>{D.uid=session&&session.user.id;D.refresh().then(()=>setTimeout(D.tick,1500))});if(LSB.orphans())D.orphanWarn()};
D.orphanWarn=()=>toast("Media uploaded, but saving its details failed.",{l:"Retry",f:async()=>{try{toast("Recovered: "+await LSB.retryOrphans())}catch(e){toast("Failed: "+e.message)}}});
// ---- Banyak akun Google Drive ----
const drives=()=>{const s=D.st;if(!s)return[];if(s.drives)return s.drives;return s.connected?[{id:"",email:s.email,status:s.status,folder_id:s.folder_id,folder_name:s.folder_name,auto_backup:s.auto_backup,is_default:true}]:[]};
const live=()=>drives().filter(d=>d.status=="connected"),ok=()=>live().length>0,dflt=()=>drives().find(d=>d.is_default)||drives()[0];
const automaticDrive=()=>{
 const d=dflt();
 return !autoChange&&!D.st?.err&&d?.status==="connected"&&d.auto_backup===true?d:null;
};
const canAutoBackup=(conn,enabled=automaticDrive())=>!!enabled&&(!conn||conn===enabled.id);
D.canAutoBackup=canAutoBackup;
D.uploadConnection=id=>id||dflt()?.id||"";
const dr=id=>drives().find(d=>d.id==id)||dflt();
window.getBlob=async (p,{signal,onProgress}={})=>{
 let response;
 if(p.sp==="drive"){
  const cid=p.gconn||p.cid||p.drive_conn_id||"",fid=p.aid||p.gid||p.source_drive_id;
  if(!fid)throw E("error","Google Drive file ID is missing");
  response=await raw("import_download",{conn_id:cid,file_id:fid},signal);
  if(!response.ok){
   const error=await response.json().catch(()=>({}));
   throw E(error.code||"error",error.message||"Couldn't download this file from Google Drive");
  }
 }else{
  const {freshMediaURL}=window.LSB||{};
  const url=p.url||(freshMediaURL?await freshMediaURL(p):"");
  if(!url)throw E("error","MIKA Cloud file URL is unavailable");
  response=await fetch(url,{signal});
  if([400,401,403].includes(response.status)&&freshMediaURL&&!signal?.aborted){
   response=await fetch(await freshMediaURL(p),{signal});
  }
  if(!response.ok)throw E("error","Couldn't read the file from MIKA Cloud ("+response.status+")");
 }
 let blob;
 if(onProgress&&response.body){
  const reader=response.body.getReader(),chunks=[];
  const total=Number(response.headers.get("content-length"))||Number(p.size)||0;
  let loaded=0;
  try{
   for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    chunks.push(value);loaded+=value.byteLength;onProgress(loaded,total);
   }
  }finally{reader.releaseLock()}
  blob=new Blob(chunks,{type:response.headers.get("content-type")||p.type||""});
 }else blob=await response.blob();
 if(!blob.size)throw E("error","The download returned an empty file");
 return blob;
};
// URL yang bisa diputar <video>. Video di Supabase: signed URL biasa. Video yang hanya ada di Google Drive: URL stream bertanda tangan
// dari Edge Function (mendukung Range, jadi bisa seek). Di-cache sampai mendekati kedaluwarsa (6 jam).
const VS={};
window.vidSrc=async p=>{if(p.sp!="drive"&&p.url)return p.url;const id=p.aid||p.gid;if(!id)throw E("error","Video file not found");
 const key=JSON.stringify([D.uid,p.gconn||p.cid||p.drive_conn_id||"",id]);const h=VS[key];if(h&&h.e>Date.now())return h.u;
 const j=await call("stream_url",{conn_id:p.gconn||p.cid||p.drive_conn_id||"",file_id:id,mime:p.type||""});if(!j.url)throw E("error");VS[key]={u:j.url,e:Date.now()+5*36e5};return j.url};
window.readStoredVideoLocation=async(p,signal)=>{
 const cloud=p.sp!=="drive",refresh=window.LSB?.freshMediaURL;
 let url=cloud?(p.url||await refresh?.(p)):await vidSrc(p);
 let refreshed=false;
 if(signal.aborted)return {};
 if(!url)throw new Error("Video URL unavailable");
 let failure;
 const location=await PhotoMetadata.readVideoLocation(Number(p.size),async(start,end)=>{
  try{
   const options={headers:{Range:`bytes=${start}-${end-1}`},signal};
   let response=await fetch(url,options);
   if(cloud&&refresh&&!refreshed&&[400,401,403].includes(response.status)){
    await response.body?.cancel();
    refreshed=true;url=await refresh(p);
    response=await fetch(url,options);
   }
   const range=response.headers.get("content-range");
   const length=Number(response.headers.get("content-length"));
   if(response.status!==206||(range&&!range.startsWith(`bytes ${start}-${end-1}/`))||(length&&length!==end-start)){
    await response.body?.cancel();
    throw new Error("Video metadata requires byte ranges");
   }
   return await response.arrayBuffer();
  }catch(error){failure=error;throw error}
 },signal);
 if(failure)throw failure;
 return location;
};
window.lBadge=p=>p.sp=="drive"?'<i class=lb>Drive</i>':p.bs=="done"?'<i class=lb>S + Drive</i>':p.bs=="failed"?'<i class="lb f">Backup failed</i>':p.bs==="pending"?'<i class=lb>Backup pending</i>':"";
window.lLoc=p=>p.sp=="drive"?" · Google Drive":p.bs=="done"?" · Supabase + Drive":p.bs=="failed"?" · Supabase (Drive backup failed)":p.sp=="supabase"?" · Supabase":"";
window.storagePicker=()=>{const enabled=automaticDrive(),o=ok(),L=live();
 const dc=L.length>1?`<label class=mu>Google Drive account</label><select id=dc style="margin-bottom:10px">${L.map(x=>`<option value="${esc(x.id)}" ${x.is_default?"selected":""}>${esc(x.email||"")}</option>`).join("")}</select>`:"";
 return `<label class=mu>Storage</label><select id=sm style="margin-bottom:6px"><option value=supabase>MIKA Cloud${enabled?" (automatic backup is ON)":""}</option><option value=both ${o?"":"disabled"}>MIKA Cloud + Google Drive</option><option value=drive ${o?"":"disabled"}>Google Drive only</option></select>${dc}${o?"":'<div class=mu style="font-size:12px;margin-bottom:6px">Connect Google Drive in Profile to use the Drive options.</div>'}`;
};
window.lMode=s=>{const m=(s.querySelector("#sm")||{}).value||"supabase";D.ff.length=0;D.uf=0;if(m==="drive"&&!ok()){toast(MSG[drives().some(x=>x.status=="expired")?"token_expired":"not_connected"]);return null}window.MIKA_DRIVE=(s.querySelector("#dc")||{}).value||"";return m};
window.lSuffix=()=>(D.ff.length?" · failed: "+D.ff.length:"")+(D.uf?" · Drive backup failed: "+D.uf:"");
window.lAct=()=>{if(D.ff.length){const l=D.ff.splice(0),options=D.retryOptions;D.uf=0;return{l:"Retry",f:()=>upload(l,options)}}if(D.uf){D.uf=0;return{l:"Retry",f:()=>backup(S.photos.filter(p=>p.bs=="failed"))}}};
const pendingBackups=new Map();
const retryRequired=()=>new Set(cfg().driveBackupRetry||[]);
function setRetryRequired(ids,required,owner){
 const blocked=new Set(cfg(owner).driveBackupRetry||[]);
 if(![...ids].some(id=>blocked.has(id)!==required))return;
 for(const id of ids)required?blocked.add(id):blocked.delete(id);
 setCfg({driveBackupRetry:[...blocked]},owner);
}
function pausedDriveBackups(photos){
 const blocked=retryRequired();
 return photos.filter(p=>p.sp==="supabase"&&p.bs!=="done"&&blocked.has(p.id));
}
async function backup(l,o={}){
 if(D.busy||D.importing||!l.length||!D.uid)return;
 if(!navigator.onLine)return toast(MSG.offline);
 const owner=D.uid,conn=dflt()?.id||"";
 D.busy=true;
 let n=0,bad=0,last;
 const remaining=new Set(l.map(photo=>photo.id));
 const N=l.length,task={paused:false,cancelled:false};
 if(o.automatic)autoBackupTask=task;
 LProg.start("Backing up to Google Drive",`0 of ${N}`);
 const controls=()=>LProg.controls({paused:task.paused,onPause:()=>{
  task.paused=!task.paused;
  if(task.paused)task.controller?.abort();
  else task.wake?.();
  LProg.set({sub:task.paused?"Backup paused":"Resuming backup…"});
  controls();
 },onCancel:()=>{
  task.cancelled=true;task.download?.abort();task.controller?.abort();task.wake?.();
  for(const photo of l)AB.suspended.add(photo.id);
  setRetryRequired(remaining,false,owner);
  LProg.controls(null);
 }});
 controls();
 try{
  for(const p of l){
   const target=p.cid||conn;
   if(!o.silent)AB.suspended.delete(p.id);
   if(o.automatic&&!canAutoBackup(target)){task.cancelled=true;break}
   await scanCheckpoint(task);
   const k=n+bad,at=(f=0)=>k/N*100+f/N*100;
   const key="cloud-drive-backup:"+JSON.stringify([owner,p.id]);
   try{
    if((await sb.auth.getSession()).data.session?.user.id!==owner)throw E("unauthorized");
    LProg.set({sub:`${k+1} of ${N} · ${p.name||"photo"}`,pct:at()});
    AB.msg=`Backing up to Drive ${k+1}/${N}…`;R2();
    let receipt=pendingBackups.get(key)||await idb("get",key).catch(()=>null);
    if(receipt)pendingBackups.set(key,receipt);
    if(!receipt?.id){
     const state=receipt||{};
     const remember=async value=>{
      pendingBackups.set(key,value);
      await idb("set",key,value).catch(()=>{});
     };
     const download=new AbortController();
     task.download=download;
     let blob;
     try{blob=await transferStep(signal=>getBlob(p,{signal}),download.signal)}
     finally{task.download=null}
     const file=new File([blob],p.name||"photo",{type:p.type||blob.type});
     const attempt=state.attempt||{};
     if(!state.attempt)state.attempt=attempt;
     let id;
     while(!id){
      if(o.automatic&&!canAutoBackup(target)){task.cancelled=true;throw scanStop()}
      await scanCheckpoint(task);
      const transfer=new AbortController();
      task.controller=transfer;
      try{
       id=await D.up(file,pc=>LProg.set({pct:at(.25+.75*pc/100)}),
        {conn:target,backup:true,attempt,remember:()=>remember({attempt}),signal:transfer.signal});
      }catch(e){if(!transfer.signal.aborted)throw e}
      finally{task.controller=null}
     }
     receipt={id,conn:attempt.conn||null};
     await remember(receipt);
    }
    LProg.set({sub:"Saving backup details…",pct:at(.99)});
    const {data,error}=await transferStep(signal=>sb.from("photos").update({backup_drive_file_id:receipt.id,backup_status:"done",drive_conn_id:receipt.conn})
      .eq("user_id",owner).eq("id",p.id).is("backup_drive_file_id",null).is("deleted_at",null).select("id").abortSignal(signal));
    if(error)throw error;
    remaining.delete(p.id);
    // The scheduler may still see the old pending row until the library reloads.
    AB.tried.set(p.id,Date.now());
    setRetryRequired([p.id],false,owner);
    if(!data.length)continue;
    pendingBackups.delete(key);
    await idb("del",key).catch(()=>{});
    n++;
   }catch(e){
    if(task.cancelled)break;
    if(!navigator.onLine)e=stalled();
    else if(e.code==="offline"||e instanceof TypeError||e.status>=500)e=unconfirmed();
    bad++;last=e;
    if(!pendingBackups.get(key)?.id&&!["unauthorized","offline","drive_stalled"].includes(e.code)){
     try{await transferStep(signal=>sb.from("photos").update({backup_status:"failed"}).eq("user_id",owner).eq("id",p.id).is("backup_drive_file_id",null).abortSignal(signal))}catch(_){}
    }
    if(["unauthorized","token_expired","not_connected","quota","offline","drive_stalled","folder_missing"].includes(e.code)){AB.tried.delete(p.id);break;}
   }
  }
 }catch(e){
  if(!task.cancelled){bad++;last=e}
 }finally{
  if(autoBackupTask===task)autoBackupTask=null;
  if(o.automatic&&task.cancelled)for(const id of remaining)AB.tried.delete(id);
  if(!task.cancelled&&["offline","drive_stalled"].includes(last?.code))setRetryRequired(remaining,true,owner);
  D.busy=false;
  if(navigator.onLine)LSB.reload("photos").catch(()=>{});
 }
 AB.msg=bad?`${n} backed up to Drive, ${bad} failed`:`${n} backed up to Drive`;R2();
 if(task.cancelled)LProg.done("Drive backup cancelled",`${n} already backed up`);
 else if(last?.code==="offline"||last?.code==="drive_stalled"){
  AB.msg="Drive backup paused. Tap Retry to continue.";
  if(last.code==="offline")LProg.fail("Drive backup interrupted","Reconnect, then tap Retry in Google Drive.");
  else LProg.fail("Drive backup paused",last.message);
  rr();
 }else if(bad)LProg.fail(`${n} backed up, ${bad} failed`,last?.message);
 else LProg.done(`${n} photo${n===1?"":"s"} backed up to Google Drive`);
}
const furl=d=>"https://drive.google.com/drive/folders/"+d.folder_id;
function manualBackup(){
 const items=S.photos.filter(p=>p.sp=="supabase"&&p.bs!="done");
 if(!items.length)return toast("All MIKA Cloud files are already backed up");
 const chosen=new Set(),s=document.createElement("div");s.className="sheet";
 s.innerHTML=`<div class="mbsheet" style="max-width:680px;max-height:90vh"><div style="display:flex;align-items:center;justify-content:space-between;gap:10px"><div><h3 style="margin:0">Manual backup</h3><div class="mu" style="font-size:12px;margin-top:4px">Choose photos and videos from your MIKA Cloud library</div></div><button class="chip" data-mb-close>Close</button></div><div style="display:flex;justify-content:space-between;align-items:center;margin:14px 0 10px;gap:8px"><span class="mu" id="mbcount">0 selected</span><button class="chip" data-mb-all>Select all</button></div><div class="mbgrid">${items.map(p=>`<div class="mi" data-mb-id="${esc(p.id)}" style="margin:0;position:relative;overflow:hidden;border-radius:16px;outline:2px solid transparent;cursor:pointer">${media(p)}<span class="mbcheck" style="position:absolute;right:8px;top:8px;width:24px;height:24px;border-radius:50%;border:2px solid white;background:rgba(0,0,0,.3);display:grid;place-items:center;color:white;font-size:14px">✓</span><span style="position:absolute;left:6px;right:6px;bottom:6px;padding:4px 6px;border-radius:8px;background:rgba(0,0,0,.55);color:white;font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.name||"Untitled")}</span></div>`).join("")}</div><div class="mu" style="font-size:11px;margin-top:8px">${items.length} files available to back up</div><button class="btn" data-mb-go disabled style="width:100%;margin-top:14px">Back up selected files</button></div>`;
 document.body.append(s);
 const count=s.querySelector("#mbcount"),go=s.querySelector("[data-mb-go]"),all=s.querySelector("[data-mb-all]");
 const paint=()=>{count.textContent=chosen.size+" selected";go.disabled=!chosen.size;go.textContent=chosen.size?`Back up ${chosen.size} selected file${chosen.size==1?"":"s"}`:"Back up selected files";s.querySelectorAll("[data-mb-id]").forEach(el=>{const on=chosen.has(el.dataset.mbId);el.style.outline=on?"3px solid var(--ac)":"2px solid transparent";el.querySelector(".mbcheck").style.background=on?"var(--ac)":"rgba(0,0,0,.3)";el.querySelector(".mbcheck").style.borderColor=on?"var(--ac)":"white"})};
 s.addEventListener("click",e=>{if(e.target.closest("[data-mb-close]")||e.target===s){closeS(s);return}if(e.target.closest("[data-mb-all]")){if(chosen.size===items.length)chosen.clear();else items.forEach(p=>chosen.add(p.id));all.textContent=chosen.size===items.length?"Clear selection":"Select all";paint();return}const el=e.target.closest("[data-mb-id]");if(el){const id=el.dataset.mbId;chosen.has(id)?chosen.delete(id):chosen.add(id);all.textContent=chosen.size===items.length?"Clear selection":"Select all";paint()}});
 go.onclick=()=>{const picked=items.filter(p=>chosen.has(p.id));closeS(s);backup(picked)};
}
const A={
 async connect(){try{location.href=(await call("start")).url}catch(e){toast("Failed: "+e.message)}},
 disc(id){const d=dr(id);actSheet("Disconnect "+(d.email||"Google Drive")+"?","Its access token is deleted from the server. Files in Drive are not deleted. Photos stored only in this Drive can't be opened or downloaded in full until you reconnect it.","Disconnect",async()=>{try{await call("disconnect",{conn_id:d.id});toast("Disconnected");D.refresh()}catch(e){toast("Failed: "+e.message)}})},
 async def(id){try{await call("set_default",{conn_id:id});toast("Default Drive changed");D.refresh()}catch(e){toast("Failed: "+e.message)}},
 async folder(id){const d=dr(id);try{const{folders}=await call("list_folders",{conn_id:d.id});sheet(`<h3 style="margin-top:0">Storage folder</h3><div class=mu style="font-size:12px;margin-bottom:6px">${esc(d.email||"")} · folders your Google account can access appear here.</div>`+folders.map(f=>`<button class=o data-x="f:${esc(f.id)}">${esc(f.name)}${f.id==d.folder_id?" ✓":""}</button>`).join("")+`<button class=o data-x=new>Create new folder…</button>`,async x=>{
  try{if(x=="new")return ask("New folder name","MIKA",async n=>{try{await call("create_folder",{conn_id:d.id,name:n});toast("Folder created");D.refresh()}catch(e){toast("Failed: "+e.message)}});await call("set_folder",{conn_id:d.id,id:x.slice(2)});toast("Folder changed");D.refresh()}catch(e){toast("Failed: "+e.message)}})}catch(e){toast("Failed: "+e.message)}},
 open(id){window.open(furl(dr(id)),"_blank","noopener")},
 share(id){window.open(furl(dr(id)),"_blank","noopener");toast("Use Share on the folder in Google Drive to manage access")},
 async auto(id){
  if(autoChange)return;
  const d=dr(id);
  if(!d)return;
  const value=d.auto_backup!==true;
  autoChange={id:d.id,value};
  if(!value&&autoBackupTask){
   autoBackupTask.cancelled=true;
   autoBackupTask.download?.abort();
   autoBackupTask.controller?.abort();
   autoBackupTask.wake?.();
  }
  rr();
  try{
   await transferStep(signal=>call("set_auto",{conn_id:d.id,value},signal));
   if(!await D.refresh()||drives().find(account=>account.id===d.id)?.auto_backup!==value)throw new Error("Couldn't verify the backup setting");
  }catch(e){toast("Failed: "+e.message)}
  finally{autoChange=null;rr()}
  D.requestBackup();
 },
 retry(){
   const paused=pausedDriveBackups(S.photos);
   return backup(paused.length?paused:S.photos.filter(p=>p.sp==="supabase"&&(p.bs==="failed"||p.bs==="pending")));
 },
 all(){backup(S.photos.filter(p=>p.sp=="supabase"&&p.bs!="done"))},
 manual(){manualBackup()},
 async orph(){try{toast("Recovered: "+await LSB.retryOrphans())}catch(e){toast("Failed: "+e.message)}},
 imp(){D.imp()},
 logout(){LSB.logout()},
};
document.addEventListener("click",e=>{const b=e.target.closest("[data-dr]");if(b&&A[b.dataset.dr])A[b.dataset.dr](b.dataset.id)});

// ---- Menu Upload: dari perangkat ATAU impor dari Google Drive ----
window.uploadMenu=()=>{
 const count=window.UploadQueue?.count()||0,drive=ok();
 const targetAlbum=S.view==="album"?S.album:null;
 if(!drive&&!count)return upload();
 sheet(`<h3 style="margin-top:0">Upload</h3><button class=o data-x=dev>From this device</button>
  ${drive?'<button class=o data-x=drv>From Google Drive</button>':""}
  ${count?`<button class=o data-x=pending>Pending uploads (${count})</button>`:""}`,choice=>{
  if(choice==="dev")upload();
  else if(choice==="drv")D.imp(undefined,targetAlbum);
  else if(choice==="pending")UploadQueue.show();
 });
};
// Impor dari Google Drive: file asli disalin ke MIKA Cloud (Supabase); file sumber di Google Drive tidak diubah atau dihapus.
// ======================= Util bersama (impor + backup otomatis) =======================
const R2=(()=>{let t=0;return()=>{const n=Date.now();if(n-t<1500||!document.querySelector(".gp"))return;t=n;try{typeof rr=="function"&&rr()}catch(e){}}})();
const MIME={jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",gif:"image/gif",webp:"image/webp",heic:"image/heic",heif:"image/heif",avif:"image/avif",bmp:"image/bmp",mp4:"video/mp4",m4v:"video/mp4",mov:"video/quicktime",webm:"video/webm","3gp":"video/3gpp",mkv:"video/x-matroska"};
const guessMime=n=>MIME[(String(n||"").split(".").pop()||"").toLowerCase()]||"";
const isMedia=f=>/^(image|video)\//.test(f.type||"")||!!guessMime(f.name);
const driveMediaIds=p=>[p.source_drive_id,p.gid,p.bid,p.sp==="drive"?p.aid:null].filter(Boolean);
const fpOf=f=>[f.name,f.size,f.lastModified].join("|");
const contentHash=async f=>{if(f.size>32*1024*1024||!globalThis.crypto?.subtle)return "";try{return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await f.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join("")}catch(e){return ""}};
// Indeks perpustakaan untuk deteksi duplikat. Memakai data adapter (bukan S) supaya tidak bergantung pada kapan UI selesai render.
const lib=()=>{const fp=new Set(),ns=new Set(),dr=new Set(),all=[...LSB.docs("photos"),...((typeof S!="undefined"&&S.trash)||[])];
 for(const p of all){if(p.src_fp)fp.add(p.src_fp);if(p.name&&p.size)ns.add(p.name+"|"+p.size);driveMediaIds(p).forEach(x=>dr.add(x))}
 return{fp,ns,dr,used:all.reduce((a,p)=>a+(p.sp=="drive"?0:(+p.size||0)),0)}};
const isDup=async f=>{const hash=await contentHash(f);return !!hash&&LSB.docs("photos").some(p=>!p.del&&p.sha256===hash&&Number(p.size)===f.size)};
const saveRow=async(id,row)=>{if(typeof save=="function")return save(null,id,row,"photos");return(await window.claude.use("db")).collection("photos").doc(id).set(row)};

// Satu jalur untuk memasukkan file ke perpustakaan: unggah → thumbnail → baris database.
// o.mode: "supabase" | "both" | "drive"; o.meta: {w,h,dur,created,taken,imageMediaMetadata}; o.srcDriveId; o.thumbFallback: async()=>File|null
async function ingest(f0,o={}){
 const A=await window.claude.use("assets"),m=o.meta||{},mime=f0.type||guessMime(f0.name)||"application/octet-stream";
 const file=f0._mikaQueue?f0:new File([f0],f0.name||("file-"+Date.now()),{type:mime,lastModified:f0.lastModified||Date.now()});
 const mode=o.mode||"supabase",L=lib();
 if(window.LQ){if(LQ.max&&file.size>LQ.max)throw E("too_large",`${file.name} exceeds your plan's file size limit`);if(!file._mikaQueue?.job.attempt?.completed&&LQ.cap&&L.used+file.size>LQ.cap)throw E("cloud_quota")}
 file._mode=mode;if(o.conn!==undefined)file._conn=o.conn;if(mode=="supabase")file._forceSupabase=1;
 const up=await A.upload(file,o.prog,undefined,{sign:false});
 try{
  const {metadata:originalMetadata,...details}=await prepareUploadDetails(file,A,o.category||S.prefs?.cat||"Auto",o.thumbFallback);
  const metadata={...PhotoMetadata.fromDrive(m.imageMediaMetadata||{time:m.taken}),...originalMetadata};
  const date=metadata.date??(Date.parse(m.created||"")||f0.lastModified||Date.now());
  const id=o.linked?.id||file._mikaPhotoId||(o.srcDriveId?"drive-import:"+o.srcDriveId:"p"+Date.now()+"_"+Math.random().toString(36).slice(2,6));
  const row={...metadata,...details,w:+m.w||details.w,h:+m.h||details.h,dur:+m.dur||details.dur,
   name:file.name,url:up.url,aid:up.id,up:Date.now(),type:mime,size:up.sizeBytes||file.size,date,fav:false,hash:"",src_fp:fpOf(f0)};
  if(o.srcDriveId)row.source_drive_id=o.srcDriveId;
  if(o.linked){
   const {gconn,del,...existing}=LSB.docs("photos").find(p=>p.id===id)||o.linked;
   await LSB.promoteDrivePhoto(id,{
    ...row,...existing,aid:row.aid,url:row.url,th:row.th||existing.th,tid:row.tid||existing.tid,
    type:row.type,size:row.size,source_drive_id:o.srcDriveId,
   },o.srcDriveId);
  }else await saveRow(id,row);
  return id;
 }catch(e){
  // A database error may arrive after commit; never delete uploaded originals here.
  console.warn("Uploaded media retained for recovery",e);
  throw e}
}

// ======================= Impor dari Google Drive (pemilih bawaan MIKA) =======================
const fmtSize=n=>{n=+n||0;if(n<1024)return n+" B";if(n<1048576)return (n/1024).toFixed(0)+" KB";if(n<1073741824)return (n/1048576).toFixed(1)+" MB";return (n/1073741824).toFixed(1)+" GB"};
const fmtDriveDate=s=>{const d=new Date(s||"");return Number.isNaN(+d)?"":d.toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric"})};
D.imp=async (cid,targetAlbum=null)=>{
 const L=live();if(!L.length)return toast(MSG.not_connected);
 if(cid==null&&L.length>1)return sheet(`<h3 style="margin-top:0">Import from which account?</h3>`+L.map(d=>`<button class=o data-x="c:${esc(d.id)}">${esc(d.email||"")}${d.is_default?" (default)":""}</button>`).join(""),x=>{if(x&&x.startsWith("c:"))D.imp(x.slice(2),targetAlbum)});
 if(cid==null)cid=L[0].id;
 if(D.importing||D.busy)return toast("Another Drive task is already running");
 const chosen=new Set(),urls=new Set(),s=document.createElement("div");s.className="sheet";
 s.innerHTML=`<div class="mbsheet" style="max-width:760px;max-height:92vh;display:flex;flex-direction:column;gap:10px">
  <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px"><div><h3 style="margin:0">Import from Google Drive</h3><div class="mu" style="font-size:12px;margin-top:4px">${esc(dr(cid).email||"Google account")} · Photos and videos</div></div><button class="chip" data-gd-close>Close</button></div>
  <input id="gd-search" type="search" placeholder="Search file names…" autocomplete="off">
  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><span class="mu" id="gd-count">0 selected</span><button class="chip" data-gd-all>Select this page</button></div>
  <div class="mbgrid" id="gd-grid" style="max-height:56vh;min-height:150px"><div class="mu" style="grid-column:1/-1;text-align:center;padding:35px 10px">Loading Google Drive files…</div></div>
  <div class="mu" id="gd-status" style="font-size:12px">Loading photos and videos…</div>
  <button class="chip" id="gd-more" style="width:100%;display:none">Load more</button>
  <button class="btn" data-gd-import disabled style="width:100%">Import selected files</button>
 </div>`;
 document.body.append(s);
 const grid=s.querySelector("#gd-grid"),status=s.querySelector("#gd-status"),count=s.querySelector("#gd-count"),more=s.querySelector("#gd-more"),go=s.querySelector("[data-gd-import]"),all=s.querySelector("[data-gd-all]"),search=s.querySelector("#gd-search");
 let next="",loading=false,pending=false,term="",files=[],timer=0,closed=false;
 const cleanup=()=>{closed=true;urls.forEach(u=>URL.revokeObjectURL(u));urls.clear()};
 const close=()=>{cleanup();closeS(s)};
 const paint=()=>{
  count.textContent=chosen.size+" selected";go.disabled=!chosen.size;
  go.textContent=chosen.size?`Import ${chosen.size} selected file${chosen.size===1?"":"s"}`:"Import selected files";
  all.textContent=files.length&&files.every(f=>chosen.has(f.id))?"Clear page selection":"Select this page";
  grid.querySelectorAll("[data-gd-id]").forEach(el=>{const on=chosen.has(el.dataset.gdId);el.style.outline=on?"3px solid var(--ac)":"2px solid transparent";const ck=el.querySelector(".gd-check");if(ck){ck.style.background=on?"var(--ac)":"rgba(0,0,0,.35)";ck.style.borderColor=on?"var(--ac)":"white"}});
 };
 const thumb=async(el,f)=>{
  if(!f.thumbnailLink)return;
  try{const r=await raw("import_thumb",{conn_id:cid,file_id:f.id});if(!r.ok)return;const b=await r.blob();if(!b.size||!/^image\//.test(b.type||""))return;
   const u=URL.createObjectURL(b);if(closed){URL.revokeObjectURL(u);return}urls.add(u);const im=el.querySelector("img");if(im)im.src=u;
  }catch(e){console.warn("MIKA Drive thumbnail unavailable",e)}
 };
 const render=async added=>{
  if(!added.length)return;
  const frag=document.createDocumentFragment(),els=[];
  for(const f of added){
   const el=document.createElement("div");el.className="mi";el.dataset.gdId=f.id;
   el.style.cssText="margin:0;position:relative;overflow:hidden;border-radius:16px;outline:2px solid transparent;cursor:pointer;min-height:130px;background:var(--pill)";
   const icon=String(f.mimeType||"").startsWith("video/")?"▶":"▧";
   el.innerHTML=`<div style="aspect-ratio:1/1;display:grid;place-items:center;overflow:hidden;background:var(--pill)"><img alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block;opacity:.95" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' fill='%23888888' fill-opacity='.12'/%3E%3Ctext x='50' y='57' text-anchor='middle' font-size='28' fill='%23888888'%3E${icon}%3C/text%3E%3C/svg%3E"></div><span class="gd-check" style="position:absolute;right:8px;top:8px;width:24px;height:24px;border-radius:50%;border:2px solid white;background:rgba(0,0,0,.35);display:grid;place-items:center;color:white;font-size:14px">✓</span><span style="position:absolute;left:6px;right:6px;bottom:6px;padding:5px 7px;border-radius:8px;background:rgba(0,0,0,.65);color:white;font-size:10px;line-height:1.35"><span style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.name||"Untitled")}</span><span style="opacity:.8">${fmtSize(f.size)}${f.createdTime?" · "+fmtDriveDate(f.createdTime):""}</span></span>`;
   frag.append(el);els.push({el,f});
  }
  grid.append(frag);paint();
  let i=0;await Promise.all(Array.from({length:4},async()=>{while(i<els.length&&!closed){const x=els[i++];await thumb(x.el,x.f)}}));
 };
 const load=async reset=>{
  if(loading){if(reset)pending=true;return}loading=true;more.disabled=true;status.textContent="Loading photos and videos…";
  if(reset){next="";files=[];grid.innerHTML=`<div class="mu" style="grid-column:1/-1;text-align:center;padding:35px 10px">Loading Google Drive files…</div>`}
  try{
   const j=await call("list_media",{conn_id:cid,page_token:reset?"":next,search:term});
   const got=Array.isArray(j.files)?j.files:[];
   if(reset)grid.innerHTML="";
   files=reset?got:files.concat(got);next=j.next_page_token||"";
   if(got.length)await render(got);
   if(!files.length)grid.innerHTML=`<div class="mu" style="grid-column:1/-1;text-align:center;padding:35px 10px">${term?"No matching photos or videos found.":"No photos or videos found in this Google Drive account."}</div>`;
   status.textContent=files.length?`${files.length} files loaded${j.incomplete_search?" · Google Drive may have returned an incomplete result":""}`:"";
   more.style.display=next?"block":"none";more.disabled=false;paint();
  }catch(e){status.textContent="Could not load files: "+(e.message||"Unknown error");if(reset)grid.innerHTML=`<div class="mu" style="grid-column:1/-1;text-align:center;padding:25px 10px">Could not load Google Drive files. ${esc(e.message||"Please try again.")}</div>`;more.style.display=files.length?"block":"none";more.disabled=false}
  finally{loading=false;if(pending&&!closed){pending=false;load(true)}}
 };
 s.addEventListener("click",e=>{
  if(e.target.closest("[data-gd-close]")||e.target===s){close();return}
  if(e.target.closest("[data-gd-all]")){if(files.length&&files.every(f=>chosen.has(f.id)))files.forEach(f=>chosen.delete(f.id));else files.forEach(f=>chosen.add(f.id));paint();return}
  if(e.target.closest("#gd-more")){load(false);return}
  const el=e.target.closest("[data-gd-id]");if(el){const id=el.dataset.gdId;chosen.has(id)?chosen.delete(id):chosen.add(id);paint()}
 });
 search.addEventListener("input",()=>{clearTimeout(timer);timer=setTimeout(()=>{term=search.value.trim();load(true)},350)});
 go.onclick=()=>{const ids=[...chosen];close();if(ids.length)D.doImport(cid,ids,targetAlbum)};
 load(true);
};
async function readBody(r,cb){const len=+r.headers.get("content-length")||0;if(!r.body||!r.body.getReader)return r.blob();
 const rd=r.body.getReader(),ch=[];let n=0;for(;;){const{done,value}=await rd.read();if(done)break;ch.push(value);n+=value.length;cb&&cb(n,len)}return new Blob(ch,{type:r.headers.get("content-type")||""})}
async function importBlob(cid,f,cb){
 const r=await raw("import_download",{conn_id:cid,file_id:f.id});
 if(!r.ok){const j=await r.json().catch(()=>({}));throw E(j.code||"error",j.message||"Could not download the selected file from Google Drive")}
 const b=await readBody(r,cb);if(!b.size)throw E("error","Google Drive returned an empty file");return b;
}
D.doImport=async(cid,ids,targetAlbum=null)=>{
 if(!Array.isArray(ids)||!ids.length)return toast("No files selected");
 if(D.importing||D.busy)return toast("Another Drive task is already running");
 D.importing=true;LProg.start("Importing from Google Drive","Reading selected files…");LProg.set({ind:true});
 const retry={label:"Retry",run:()=>D.doImport(cid,ids,targetAlbum)};
 try{
  const files=[],skipped=[];
  for(let i=0;i<ids.length;i+=50){const j=await call("import_info",{conn_id:cid,ids:ids.slice(i,i+50)});files.push(...(j.files||[]));skipped.push(...(j.skipped||[]))}
  if(!files.length){console.warn("MIKA Drive import: no readable media returned",{selected:ids.length,skipped});
   return LProg.fail("Nothing to import",skipped.length&&skipped[0].code==="not_media"?"The selected items are not supported photos or videos.":`Google Drive couldn't read the selected files (${skipped[0]?.code||"no files returned"}).`,retry)}
  const cloud=new Map(),linked=new Map(),deleted=new Set(),libraryIds=new Set();
  for(const photo of [...LSB.docs("photos"),...(S.trash||[])]){
   for(const id of driveMediaIds(photo)){
    if(photo.del)deleted.add(id);
    else if(photo.sp==="supabase"&&!cloud.has(id))cloud.set(id,photo.id);
    else if(photo.sp==="drive"&&!linked.has(id))linked.set(id,photo);
   }
  }
  const todo=files.filter(({id})=>!cloud.has(id)&&!deleted.has(id));
  for(const {id} of files)if(cloud.has(id))libraryIds.add(cloud.get(id));
  const unreported=ids.length-new Set([...files,...skipped].map(file=>file.id)).size;
  const unavailable=skipped.length+Math.max(0,unreported)+files.filter(f=>deleted.has(f.id)&&!cloud.has(f.id)).length;
  // Bobot tiap file = ukurannya, jadi persentase total bergerak rata (bukan melompat per file).
  const W=todo.map(f=>Math.max(1,+f.size||1)),T=W.reduce((a,b)=>a+b,0);
  let before=0,n=0,bad=unavailable,lastErr=unavailable?"Some selected files were unavailable or moved to Recently Deleted.":"";
  const tot=todo.length,mbs=x=>(x/1048576).toFixed(x>=1e7?0:1);
  LProg.set({ind:false,pct:0});
  for(let i=0;i<tot;i++){
   const f=todo[i],w=W[i],at=i+1,tag=`${at} of ${tot} · ${f.name||"file"}`,pc=fr=>(before+w*fr)/T*100;
   LProg.set({title:tot>1?`Importing ${at} of ${tot}`:"Importing 1 file",sub:`Downloading · ${tag}`,pct:pc(0)});
   try{
    const existing=linked.get(f.id),recordId=existing?.id||"drive-import:"+f.id;
    if(LSB.orphans()&&await LSB.retryOrphans(recordId)){
     libraryIds.add(recordId);n++;before+=w;LProg.set({pct:before/T*100});continue;
    }
    if(window.LQ?.max&&f.size>LQ.max)throw E("too_large");
    const blob=await importBlob(cid,f,(got,len)=>{const total=len||+f.size||0;LProg.set({sub:`Downloading ${mbs(got)}${total?" / "+mbs(total):""} MB · ${f.name||"file"}`,pct:pc(total?Math.min(.5,got/total*.5):.25)})});
    if(f.size>0&&blob.size!==f.size)throw E("error","Google Drive returned an incomplete file. Retry the import.");
    const mime=[f.mime,blob.type,guessMime(f.name)].find(type=>/^(image|video)\//i.test(type||""));
    if(!mime)throw E("not_media");
    const file=new File([blob],f.name||("Google-Drive-"+f.id),{type:mime,lastModified:Date.parse(f.created||"")||Date.now()});
    LProg.set({sub:`Uploading · ${tag}`,pct:pc(.5)});
    const id=await ingest(file,{mode:"supabase",srcDriveId:f.id,linked:existing,meta:f,prog:p=>LProg.set({sub:`Uploading ${Math.round(p)}% · ${f.name||"file"}`,pct:pc(.5+Math.min(.48,p/100*.48))}),
     thumbFallback:async signal=>{const r=await raw("import_thumb",{conn_id:cid,file_id:f.id},signal);if(!r.ok)return null;const tb=await r.blob();return tb.size&&/^image\//.test(tb.type||"")?new File([tb],"t_"+file.name+".jpg",{type:tb.type}):null}});
    libraryIds.add(id);
    n++;
   }catch(e){
    console.error("MIKA Drive import failed",f.id,e);bad++;lastErr=`${f.name||"file"}: ${e.message||"unknown error"}`;
    if(["cloud_quota","offline","unauthorized","token_expired"].includes(e.code)){bad+=tot-i-1;break}
   }
   before+=w;LProg.set({pct:before/T*100});
  }
  if(n)await LSB.reload("photos");
  const album=targetAlbum&&S.albums.find(item=>item.id===targetAlbum);
  if(album&&libraryIds.size){
   const ids=[...new Set([...(album.ids||[]),...libraryIds])];
   if(ids.length!==(album.ids||[]).length)await save(null,album.id,{...album,ids,cover:album.cover||ids[0]},"albums");
  }
  if(bad)LProg.fail(n?`Imported ${n}, ${bad} not imported`:"Import failed",lastErr,retry);
  else{
   const hasVideo=files.some(file=>/^video\//i.test(file.mime||guessMime(file.name)));
   const viewVideos=!album&&hasVideo?{label:"View Videos",run:()=>{
    LProg.hide();
    S.sm={...SM.videos,key:"videos"};
    S.view="albsm";S.cat="All";render();
   }}:undefined;
   LProg.done(n?`Imported ${n} file${n===1?"":"s"} into MIKA Cloud`:"Files already in MIKA Cloud",
    album?`Album: ${album.name}`:"",viewVideos);
  }
 }catch(e){console.error("MIKA Drive import failed",e);LProg.fail("Import failed",e.message||"Something went wrong",retry)}
 finally{D.importing=false}
};

// ======================= Kategori untuk foto Google Drive =======================
// Foto yang hanya ada di Drive tidak punya baris di perpustakaan MIKA, jadi tidak punya kategori dan tidak masuk album kategori.
// Di sini tiap foto Drive dibuatkan baris ringan (id file Drive + thumbnail kecil + kategori hasil AI di perangkat). File aslinya TETAP di Drive,
// tidak disalin; foto penuh dibaca langsung dari Drive saat dibuka. Menjalankan ulang aman: file yang sudah terdaftar dilewati.
const SMALL=n=>String(n||"photo").replace(/\.[^.]+$/,"");
async function indexOne(cid,f,A,task){
 const mime=f.mimeType||f.mime||"",vid=mime.startsWith("video/");
 let tb=null;
 try{const r=await raw("import_thumb",{conn_id:cid,file_id:f.id},task.controller.signal);if(r.ok){const b=await r.blob();if(b.size&&/^image\//.test(b.type||""))tb=b}}catch(e){if(e.code=="offline"||task.cancelled)throw e}
 if(!tb)return false;                                        // tanpa thumbnail grid-nya kosong; lewati
 let cat="Motion";
 if(!vid){cat="Other";
  if(typeof autoCat=="function"){window.LF&&(LF.aiFail=0);cat=await autoCat(new File([tb],"t.jpg",{type:tb.type}));if(window.LF&&LF.aiFail)throw E("ai","Couldn't load the on-device AI model. Check your connection and try again.")}}
 await scanCheckpoint(task);
 const tf=new File([tb],"t_"+SMALL(f.name)+".jpg",{type:tb.type});tf._th=1;
 const t=await A.upload(tf),im=f.imageMediaMetadata||{},vm=f.videoMediaMetadata||{};
 try{
  const id="p"+Date.now()+"_"+Math.random().toString(36).slice(2,6);
  const row={date:Date.parse(f.createdTime||f.created||"")||Date.now(),...PhotoMetadata.fromDrive(im),sp:"drive",cid,gconn:cid,name:f.name||"Untitled",url:"",th:t.url,tid:t.id,aid:f.id,up:Date.now(),type:mime,size:+f.size||0,w:+(im.width||vm.width)||0,h:+(im.height||vm.height)||0,dur:Math.round((+vm.durationMillis||0)/1000),cat,
   fav:false,hash:"",src_fp:"gd:"+f.id,source_drive_id:f.id};
  LSB.meta(f.id,{prov:"drive",did:f.id,bs:"done",cid});
  await saveRow(id,row);
 }catch(e){if(e.code!=="metadata_pending")try{await A.delete(t.id)}catch(_){}throw e}
 return true}
// Folder choices are local to this MIKA account and Drive connection.
let driveScan=null;
const selections=()=>cfg().driveFolders||{};
const scanFolders=cid=>selections()[cid]||[];
const scanStop=()=>new DOMException("Sync cancelled","AbortError");
async function scanCheckpoint(task){
 while(task.paused&&!task.cancelled)await new Promise(resolve=>{task.wake=resolve});
 if(task.cancelled)throw scanStop();
}
function scanControl(){
 const task=driveScan;
 if(!task)return;
 LProg.controls({
  paused:task.paused,
  onPause:()=>{
   task.paused=!task.paused;
   if(!task.paused)task.wake?.();
   LProg.set({sub:task.paused?"Pausing after the current operation…":"Resuming…"});
   scanControl();
  },
  onCancel:()=>{
   task.cancelled=true;
   task.controller.abort(scanStop());task.wake?.();
   LProg.controls(null);
   LProg.set({sub:"Stopping sync…"});
  }
 });
}
D.catAll=async cid=>{
 const folders=scanFolders(cid);
 if(!folders.length)return;
 if(D.importing||D.busy)return toast("Another Drive task is still running.");
 const task={controller:new AbortController(),paused:false,cancelled:false};
 driveScan=task;D.importing=true;
 LProg.start("Syncing selected Drive folders","Looking for photos and videos…");
 scanControl();
 let n=0,skipped=0;
 const seen=new Set(),have=lib().dr,owner=D.uid,selected=new Set(folders);
 const checkpointKey="drive-changes:"+JSON.stringify([window.MIKA_CONFIG?.SUPABASE_URL,owner,cid,[...folders].sort()]);
 const request=async(action,body)=>{
  await scanCheckpoint(task);
  return call(action,{conn_id:cid,...body},task.controller.signal);
 };
 try{
  const assets=await window.claude.use("assets");
  const index=async files=>{
   for(const file of files||[]){
    if(file.mikaBackup||seen.has(file.id)||have.has(file.id)||!/^(image|video)\//.test(file.mimeType||""))continue;
    await scanCheckpoint(task);
    if(D.uid!==owner)throw E("unauthorized");
    seen.add(file.id);
    LProg.set({sub:file.name||"Photo",ind:true});
    if(await indexOne(cid,file,assets,task))n++;else skipped++;
   }
  };
  let cursor=await idb("get",checkpointKey).catch(()=>null),nextCursor="";
  if(cursor){
   try{
    let page=cursor;
    do{
     const result=await request("changes_list",{cursor:page});
     if(!result.page&&!result.cursor)throw E("bad_request");
     await index((result.files||[]).filter(file=>file.parents?.some(id=>selected.has(id))));
     page=result.page;
     nextCursor=result.cursor||"";
    }while(page);
   }catch(error){
    if(!["drive_cursor_expired","bad_request"].includes(error.code))throw error;
    await idb("del",checkpointKey).catch(()=>{});
    cursor=null;
   }
  }
  if(!cursor){
   try{nextCursor=(await request("changes_start",{})).cursor||""}
   catch(error){if(error.code!=="bad_request")throw error}
   for(const folder of folders){
    let page="";
    do{
     const result=await request("list_gallery",{parent_id:folder,page_token:page});
     await index(result.files);
     page=result.next_page_token||"";
    }while(page);
   }
  }
  await scanCheckpoint(task);
  if(nextCursor&&!skipped&&D.uid===owner)await idb("set",checkpointKey,nextCursor).catch(()=>{});
  LProg.done(`${n} Drive item${n===1?"":"s"} synced`,skipped?`${skipped} skipped (no preview available)`:"");
 }catch(e){
  if(task.cancelled)LProg.done("Drive sync cancelled",`${n} items already synced`);
  else LProg.fail("Drive sync stopped",String(e.message||e));
 }finally{
  if(n)await LSB.reload("photos").catch(()=>{});
  driveScan=null;D.importing=false;
 }
};
async function chooseSyncFolders(cid){
 if(driveScan)return toast("Finish or cancel the current scan before changing folders.");
 const chosen=new Set(scanFolders(cid)),s=$(`<div class=sheet><div class=mbsheet>
  <h3>Folders to sync</h3><p class=mu>MIKA scans media directly inside each selected folder. Select subfolders separately.</p>
  <div data-sync-list style="max-height:50vh;overflow:auto"></div>
  <button class=chip data-sync-more hidden>Load more</button>
  <div class=acts><button class=chip data-sync-close>Cancel</button><button class=chip data-sync-save>Save folders</button></div>
 </div></div>`);
 document.body.append(s);
 const list=s.querySelector("[data-sync-list]"),more=s.querySelector("[data-sync-more]"),seen=new Set();
 let page="";
 const save=s.querySelector("[data-sync-save]");save.disabled=true;
 more.onclick=async()=>{
  more.disabled=true;
  try{
   const result=await D.listAlbum(cid,"root",page,true);
   for(const f of result.files||[]){
    if(f.mimeType!=="application/vnd.google-apps.folder"||seen.has(f.id))continue;
    seen.add(f.id);
    const row=$(`<label class=row><span>${esc(f.name||"Untitled")}</span><input type=checkbox></label>`);
    const input=row.querySelector("input");
    input.checked=chosen.has(f.id);
    input.onchange=()=>{if(input.checked)chosen.add(f.id);else chosen.delete(f.id)};
    list.append(row);
   }
   page=result.next_page_token||"";
   more.textContent="Load more";
   more.hidden=!page;
   if(!seen.size)list.textContent="No folders found.";
   save.disabled=false;
  }catch(e){more.textContent="Retry";more.hidden=false;toast("Couldn't load Drive folders")}
  finally{more.disabled=false}
 };
 s.querySelector("[data-sync-close]").onclick=()=>closeS(s);
 save.onclick=()=>{
  setCfg({driveFolders:{...selections(),[cid]:[...chosen]}});
  closeS(s);rr();
 };
 more.onclick();
}

// ======================= Backup otomatis =======================
// (1) Cloud → Drive: bila "Auto backup" Drive default aktif, semua file MIKA Cloud yang belum tercadangkan dikirim ke Drive di latar depan.
// (2) HP → MIKA: pantau satu folder (File System Access API, Chrome/Edge desktop) dan terima foto yang dibagikan dari galeri (Share Target PWA).
// Peramban TIDAK mengizinkan pemindaian galeri di latar belakang saat aplikasi tertutup; semua berjalan saat MIKA terbuka.
const AB=D.ab={q:[],run:false,n:0,bad:0,msg:"",perm:"",skip:new Set(),tried:new Map(),suspended:new Set(),cap:false};
const CK=(owner=D.uid)=>"mika_ab_"+(owner||""),DEF={dev:false,wifi:true,dest:"both",since:0,dirName:"",gal:false};
const cfg=owner=>{try{return{...DEF,...JSON.parse(localStorage.getItem(CK(owner))||"{}")}}catch(e){return{...DEF}}};
const setCfg=(p,owner)=>{try{localStorage.setItem(CK(owner),JSON.stringify({...cfg(owner),...p}))}catch(e){}};
const dest=()=>cfg().dest==="both"&&automaticDrive()?"both":"supabase";
const netOK=()=>{if(!navigator.onLine)return false;if(!cfg().wifi)return true;const c=navigator.connection;return!(c&&c.type&&!["wifi","ethernet","unknown"].includes(c.type))};
const idb=(m,k,v)=>new Promise((res,rej)=>{const o=indexedDB.open("mika_ab",1);o.onupgradeneeded=()=>o.result.createObjectStore("h");o.onerror=()=>rej(o.error);
 o.onsuccess=()=>{const t=o.result.transaction("h",m=="get"?"readonly":"readwrite"),s=t.objectStore("h"),r=m=="get"?s.get(k):m=="set"?s.put(v,k):s.delete(k);t.oncomplete=()=>res(r.result);t.onerror=()=>rej(t.error)}});
const dropShare=f=>{if(f._shareKey)caches.open("mika-share").then(c=>c.delete(f._shareKey)).catch(()=>{})};
let restoredBackups=false;
async function restoreBackups(){
 if(restoredBackups)return;
 const jobs=await UploadQueue.automatic();
 for(const job of jobs){try{AB.q.push(await UploadQueue.restore(job))}catch(error){console.warn("Queued backup unavailable",error)}}
 restoredBackups=true;
}
async function enqueue(files){
 const key=f=>f._shareKey||fpOf(f);
 const inQ=new Set(AB.q.map(key)),fresh=[];
 for(const file of files){
  const id=key(file);
  if(!isMedia(file)||inQ.has(id)||AB.skip.has(id))continue;
  inQ.add(id);fresh.push(file);
 }
 if(!fresh.length)return 0;
 const mode=dest(),conn=mode==="both"?D.uploadConnection(""):"";
 const category=S.prefs?.cat||"Auto";
 await UploadQueue.prepare(fresh,{mode,conn,category,targetAlbum:null,automatic:true});
 AB.q.push(...fresh);
 return fresh.length;
}
async function pump(){
 if(!AB.q.length||AB.run)return;
 return UploadQueue.run(async()=>{
  AB.run=true;AB.n=0;AB.bad=0;AB.cap=false;
  try{
   while(AB.q.length){
    if(!netOK()){AB.msg=cfg().wifi&&navigator.onLine?"Waiting for Wi-Fi…":"Waiting for connection…";break}
    const file=AB.q[0],id=file._mikaPhotoId;
    const {job,reopened}=file._mikaQueue;
    AB.msg=`Backing up from phone: ${AB.n+1} of ${AB.n+AB.q.length}…`;R2();
    try{
     if((await sb.auth.getSession()).data.session?.user.id!==job.userId)break;
     if(!await UploadQueue.contains(job)){AB.q.shift();continue}
     const present=await LSB.hasPhoto(id);
     const recovered=!present&&reopened&&LSB.orphans()&&await LSB.retryOrphans(id);
     if(!present&&!recovered&&!await isDup(file)){
      const options=job.options;
      const uploadOptions=options.mode==="both"&&(dest()!=="both"||!canAutoBackup(options.conn))
       ?{...options,mode:"supabase",conn:""}:options;
      await ingest(file,uploadOptions);
     }
     await UploadQueue.remove([file]);
     AB.q.shift();
     AB.n++;dropShare(file);
    }catch(error){
     if(error.code==="offline"){AB.msg="Waiting for connection…";break}
     if(error.code==="already_uploaded"){
      await UploadQueue.remove([file]);AB.q.shift();dropShare(file);continue;
     }
     AB.q.shift();AB.skip.add(file._shareKey||fpOf(file));AB.bad++;
     if(error.code==="metadata_pending")D.orphanWarn();
     else console.warn("MIKA auto backup failed",file.name,error);
     if(error.code==="cloud_quota"){AB.cap=true;AB.msg="MIKA Cloud storage is full.";break}
    }
   }
  }finally{AB.run=false}
  if(AB.n||AB.bad)await LSB.reload("photos").catch(()=>{});
  if(!AB.q.length&&!AB.cap)AB.msg=AB.n||AB.bad?`Last run: ${AB.n} backed up${AB.bad?`, ${AB.bad} pending`:""}`:"";
  R2();
 },{silent:true});
}
let sharePrompt=false;
async function shareIntake(){
 if(sharePrompt||!D.uid||!window.caches||!(await caches.has("mika-share")))return;
 const owner=D.uid,c=await caches.open("mika-share"),ks=await c.keys(),pending=[];
 for(const k of ks){const r=await c.match(k);if(r&&(!r.headers.get("X-Owner")||r.headers.get("X-Owner")===owner))pending.push(k)}
 if(!pending.length)return;
 sharePrompt=true;
 try{
  const unclaimed=[];for(const k of pending){const r=await c.match(k);if(r&&!r.headers.get("X-Owner"))unclaimed.push(k)}
  if(unclaimed.length&&!window.confirm("Import "+unclaimed.length+" shared files into the currently signed-in MIKA account?"))return;
  if(D.uid!==owner||(await sb.auth.getSession()).data.session?.user.id!==owner)return;
  const fs=[];
  for(const k of pending){try{const r=await c.match(k);if(!r)continue;const claimed=r.headers.get("X-Owner");if(claimed&&claimed!==owner)continue;const b=await r.blob();if(D.uid!==owner)return;if(!claimed){const h=new Headers(r.headers);h.set("X-Owner",owner);await c.put(k,new Response(b,{headers:h}))}fs.push(Object.assign(new File([b],decodeURIComponent(r.headers.get("X-Name")||"shared"),{type:b.type||r.headers.get("Content-Type")||"",lastModified:+r.headers.get("X-Mod")||Date.now()}),{_shareKey:k.url,_shareOwner:owner}))}catch(e){console.warn("Shared file intake failed",e)}}
  if(D.uid===owner&&fs.length){const n=await enqueue(fs);if(n)toast("Backing up "+n+" shared files…")}
 }finally{sharePrompt=false}
}
async function dirPerm(h,ask){const o={mode:"read"};if(await h.queryPermission(o)=="granted")return true;return ask&&await h.requestPermission(o)=="granted"}
async function walk(h,out,d=0){for await(const[n,e]of h.entries()){if(e.kind=="file"){if(guessMime(n))out.push(e)}else if(d<3&&!n.startsWith("."))await walk(e,out,d+1)}}
async function scanFolder(ask){const c=cfg();if(!c.dev||!window.showDirectoryPicker||!netOK())return;
 const h=await idb("get","dir:"+D.uid).catch(()=>null);if(!h){setCfg({dev:false});return}
 if(!await dirPerm(h,ask)){if(AB.perm!="needed"){AB.perm="needed";toast("Automatic backup needs permission to read your folder.",{l:"Allow",f:()=>A.abresume()});R2()}return}
 AB.perm="";const ents=[];await walk(h,ents);const fs=[];
 for(const e of ents){try{const f=await e.getFile();if(!c.since||f.lastModified>c.since)fs.push(f)}catch(_){}}
 const n=await enqueue(fs);if(n&&!AB.run)AB.msg=`Found ${n} new file${n==1?"":"s"}`}
async function cloudSync(){
 if(D.busy||D.importing||AB.run||!netOK())return;
 const now=Date.now(),blocked=retryRequired();
 for(const [id,time] of AB.tried)if(now-time>=300000)AB.tried.delete(id);
 const eligible=()=>LSB.docs("photos").filter(p=>!p.del&&p.sp==="supabase"&&p.bs!=="done"&&p.url&&!AB.tried.has(p.id)&&!AB.suspended.has(p.id)&&!blocked.has(p.id));
 const explicit=eligible().filter(p=>p.driveRequested===true&&p.bs==="pending"&&live().some(d=>d.id===p.cid));
 if(explicit.length){
  explicit.forEach(p=>AB.tried.set(p.id,now));
  return backup(explicit,{silent:true});
 }
 if(!automaticDrive()||!eligible().length||!await D.refresh())return;
 if(D.busy||D.importing||AB.run)return;
 const list=eligible().filter(p=>canAutoBackup(p.cid));
 if(!list.length)return;
 list.forEach(p=>AB.tried.set(p.id,now));
 return backup(list,{silent:true,automatic:true});
}
// ---- Simpan semua foto MIKA ke galeri HP (aplikasi native + plugin Media). Satu album per kategori: "MIKA Portraits", "MIKA Nature", ... ----
const GK=()=>"mika_gal_"+(D.uid||""),galDone=()=>{try{return new Set(JSON.parse(localStorage.getItem(GK())||"[]"))}catch(e){return new Set()}},galSave=x=>{try{localStorage.setItem(GK(),JSON.stringify([...x]))}catch(e){}};
let galBusy=false;
async function galSync(manual){
 if(!window.LDL||!LDL.hasGallery()||galBusy||D.importing||D.busy)return;
 const done=galDone(),todo=LSB.docs("photos").filter(p=>(p.sp=="supabase"||p.sp=="drive")&&!done.has(p.id));
 if(!todo.length){if(manual)toast("Everything is already in your phone gallery");return}
 if(!manual&&!netOK())return;
 galBusy=true;if(manual)LProg.start("Saving to your phone gallery",`0 of ${todo.length}`);
 let n=0,bad=0,last="";
 for(const p of todo){
  try{if(manual)LProg.set({title:`Saving ${n+bad+1} of ${todo.length}`,sub:p.name||"",pct:(n+bad)/todo.length*100});
   const b=await getBlob(p),r=await LDL.save(b,fname(p),{album:p.cat?"MIKA "+p.cat:"MIKA"});
   if(r.kind=="saved"){done.add(p.id);n++;if(n%10==0)galSave(done)}else bad++}
  catch(e){bad++;last=e.message||"error";if(e.code=="offline")break}}
 galSave(done);galBusy=false;
 if(manual)bad&&!n?LProg.fail("Couldn't save to your gallery",last):LProg.done(`${n} saved to your phone gallery`,bad?`${bad} failed${last?": "+last:""}`:"");
 else if(n)toast(`${n} photo${n==1?"":"s"} saved to your phone gallery`)}
let tk=false;
async function tick(){if(tk||document.hidden||!D.uid||!D.st||!LSB.loaded("photos"))return;tk=true;
 try{if(D.st?.err==="offline"&&navigator.onLine)await D.refresh();await cloudSync();await restoreBackups();await shareIntake();await scanFolder(false);await pump();if(cfg().gal)await galSync(false)}catch(e){console.warn("MIKA auto backup",e)}finally{tk=false}}
D.tick=tick;
D.requestBackup=()=>setTimeout(()=>cloudSync(),500);
setInterval(tick,60000);["visibilitychange","online","focus"].forEach(ev=>addEventListener(ev,()=>setTimeout(tick,800)));
addEventListener("beforeunload",e=>{if(AB.run||D.busy||D.importing){e.preventDefault();e.returnValue=""}});
const RF=()=>{try{typeof rr=="function"&&rr()}catch(e){}};
Object.assign(A,{
 async abdev(){if(cfg().dev){setCfg({dev:false});AB.msg="";return RF()}
  if(!window.showDirectoryPicker)return toast("This browser can't watch a folder. Share photos from your gallery to MIKA instead.");
  try{const h=await showDirectoryPicker({id:"mika-backup",mode:"read"});await idb("set","dir:"+D.uid,h);AB.perm="";
   sheet(`<h3 style="margin-top:0">Back up “${esc(h.name)}”</h3><div class=mu style="font-size:12px;margin-bottom:6px">New photos and videos in this folder are backed up automatically whenever MIKA is open.</div><button class=o data-x=all>Existing and new files</button><button class=o data-x=new>Only new files from now</button>`,x=>{setCfg({dev:true,dirName:h.name,since:x=="new"?Date.now():0});RF();tick()})}
  catch(e){if(e.name!="AbortError")toast("Failed: "+e.message)}},
 async abfolder(){if(!window.showDirectoryPicker)return;try{const h=await showDirectoryPicker({id:"mika-backup",mode:"read"});await idb("set","dir:"+D.uid,h);setCfg({dirName:h.name});AB.perm="";RF();tick()}catch(e){if(e.name!="AbortError")toast("Failed: "+e.message)}},
 async abresume(){try{await scanFolder(true);RF()}catch(e){toast("Failed: "+e.message)}},
 abwifi(){setCfg({wifi:!cfg().wifi});RF()},
 abdest(){if(automaticDrive()){setCfg({dest:cfg().dest=="both"?"supabase":"both"});RF()}},
 pendingUploads(){UploadQueue.show()},
 syncFolders(id){chooseSyncFolders(id)},
 syncNow(id){D.catAll(id)},
 galall(){galSync(true)},
 galauto(){setCfg({gal:!cfg().gal});RF();if(cfg().gal)galSync(true)}});
const abRows=()=>{const c=cfg(),sup=!!window.showDirectoryPicker,B=(k,t)=>`<button class=chip data-dr=${k}>${t}</button>`,
  Rw=(a,b,d="")=>`<div class=row><span${d?" class=rl":""}>${a}${d?`<small class=rdesc>${d}</small>`:""}</span>${b}</div>`;
 let h=`<div class=mu style="font-size:12px;margin:12px 0 2px"><b style="color:var(--tx)">Automatic backup</b> · runs while MIKA is open</div>`;
 // Pantau folder hanya ada di peramban desktop (Chrome/Edge). Di HP baris ini tidak berguna, jadi disembunyikan.
 if(sup){h+=Rw("Watch folder",B("abdev",c.dev?"On":"Off"),"Desktop only: automatically backs up new photos and videos from a folder on this computer.");
  if(c.dev){h+=Rw("Folder",`<span class=acts><span class="mu v">${esc(c.dirName||"—")}</span>${B("abfolder","Change")}</span>`);
   if(AB.perm=="needed")h+=Rw('<b style="color:var(--ac2)">Permission needed</b>',B("abresume","Allow"))}}
 h+=Rw("Wi-Fi only",B("abwifi",c.wifi?"On":"Off"),"Don't back up while on mobile data.");
 h+=Rw("Back up to",automaticDrive()?B("abdest",dest()==="both"?"MIKA Cloud + Drive":"MIKA Cloud only"):'<span class=mu>MIKA Cloud only</span>',automaticDrive()?"Tap to change":"Enable Auto backup to Drive to include Google Drive.");
 if(window.LDL&&LDL.hasGallery()){
  h+=Rw("Phone gallery",B("galall","Save all"),"Save photos to your phone gallery.");
  h+=Rw("Save new photos to gallery",B("galauto",c.gal?"On":"Off"))}
 if(!sup)h+=`<p class=mu style="font-size:12px;margin:4px 0 0">Photos shared from your gallery (Share → MIKA) are backed up automatically once MIKA is installed.</p>`;
 if(AB.msg)h+=Rw("Status",`<span class=mu style="text-align:right">${esc(AB.msg)}</span>`);
 if(window.UploadQueue?.count())h+=Rw("Pending uploads",B("pendingUploads","Resume"));
 return h};
window.backupSettingsRows=abRows;
window.driveCard=()=>{const s=D.st,P=S.photos,done=P.filter(p=>p.sp=="supabase"&&p.bs=="done").length,fail=P.filter(p=>p.bs=="failed").length,todo=P.filter(p=>p.sp=="supabase"&&p.bs!="done").length,only=P.filter(p=>p.sp=="drive").length,L=drives();
 const paused=pausedDriveBackups(P).length;
 const R=(a,b,x="",d="")=>`<div class=row${x}><span${d?" class=rl":""}>${a}${d?`<small class=rdesc>${d}</small>`:""}</span>${b}</div>`,B=(k,t,id)=>`<button class=chip data-dr=${k}${id!=null?` data-id="${esc(id)}"`:""}>${t}</button>`;let h;
 if(!s)h=R("Status",'<span class=mu>Checking…</span>',' style="border:0"');
 else if(!L.length)h=R('<span class=dot></span>Not connected',B("connect","Connect"),' style="border:0"')+`<p class=mu style="font-size:12px;margin:4px 0 0">MIKA can browse the Google Drive files and folders you authorize. Your originals stay in Google Drive unless you explicitly upload or import them elsewhere. You can connect more than one Google account.</p>`;
 else h=L.map((d,i)=>{const on=d.status=="connected",e=esc(d.email||"Google account");
   return`<div class="dv${i?" dv2":""}">`+R(`<span class="dot ${on?"g":"r"}"></span><span style="color:var(--tx);min-width:0;overflow-wrap:anywhere">${e}</span>${d.is_default?'<span class=mu style="font-size:12px;margin-left:6px">Default</span>':""}`,"",' style="border:0;padding-bottom:2px"')
   +(on?R("Folder",`<span class=acts><span class="mu v">${esc(d.folder_name||"—")}</span>${B("folder","Change",d.id)}</span>`)
   +R("Sync from Drive",`<span class=acts>${B("syncFolders",scanFolders(d.id).length?scanFolders(d.id).length+" selected":"Choose folders",d.id)}${scanFolders(d.id).length?B("syncNow","Sync now",d.id):""}</span>`)
   +R("Open / share folder",`<span class=acts>${B("open","Open",d.id)}${B("share","Share",d.id)}</span>`)
   +R("Connection",B("disc","Disconnect",d.id))+(d.is_default?R("Auto backup to Drive",B("auto",autoChange?.id===d.id?"Saving…":d.auto_backup?"On":"Off",d.id)):""):"")
   +(!on?R("Connection",B("connect","Reconnect",d.id),' account-row style="border:0"'):L.length>1&&!d.is_default?R("Account",B("def","Make default",d.id),' account-row style="border:0"'):"")+`</div>`}).join("")
  +R("Add another Google Drive",B("connect","Add"))
  +R("Backup status",`<span class=mu>${done} backed up${only?` · ${only} Drive only`:""}${fail?` · <b style="color:var(--ac2)">${fail} failed</b>`:""}</span>`)
  +(fail||todo?R(todo?`${todo} not backed up yet`:"",`<span style="display:flex;gap:6px">${!paused&&(fail||P.some(p=>p.bs==="pending"))?B("retry","Retry"):""}${todo?B("all","Back up all"):""}</span>`):"")
  +(L.some(d=>d.status=="connected")?R("Manual backup",B("manual","Choose files")):"")
  +(LSB.orphans()?R("Pending details",B("orph","Recover")):"");
 if(paused)h+=R(`Backup paused · ${paused}`,B("retry","Retry"));
 return`<div class=gp><div class=tt>Google Drive</div>${h}</div>`};
})();
