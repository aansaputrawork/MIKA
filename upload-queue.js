(() => {
 const dbName="mika-uploads";
 let database,owner="",userId="",busy=false,changed;
 const counts=new Map();

 function open(){
  return database||=(new Promise((resolve,reject)=>{
   const request=indexedDB.open(dbName,1);
   request.onupgradeneeded=()=>{
    const db=request.result;
    db.createObjectStore("jobs",{keyPath:["owner","id"]}).createIndex("owner","owner");
    db.createObjectStore("files");
   };
   request.onsuccess=()=>resolve(request.result);
   request.onerror=()=>reject(request.error);
   request.onblocked=()=>reject(new Error("Upload queue is open in another tab."));
  })).catch(error=>{database=null;throw error});
 }

 async function transact(stores,mode,action){
  const db=await open();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(stores,mode);
   const result=action(tx);
   tx.oncomplete=()=>resolve(result?.result);
   tx.onabort=()=>reject(tx.error||new Error("Upload queue transaction was interrupted."));
  });
 }

 const list=account=>transact(["jobs"],"readonly",tx=>tx.objectStore("jobs").index("owner").getAll(account));
 const put=job=>transact(["jobs"],"readwrite",tx=>tx.objectStore("jobs").put(job));

 function bind(file,job,reopened=false){
  file._mikaPhotoId=job.id;
  file._mikaQueue={job,reopened,checkpoint:attempt=>{
   job.attempt=structuredClone(attempt);
   return put(job);
  }};
  return file;
 }

 async function refresh(){
  if(!owner)return;
  const account=owner,jobs=await list(account);
  counts.set(account,jobs.length);
  if(owner===account)changed?.();
 }

 async function prepare(files,options){
  if(!owner)throw new Error("Sign in to use the upload queue.");
  const toAdd=files.filter(file=>!file._mikaQueue);
  if(files.some(file=>file._mikaQueue&&file._mikaQueue.job.owner!==owner))throw new Error("Account changed");
  if(!toAdd.length)return;
  const added=toAdd.map((file,index)=>({
   file,job:{owner,userId,id:"p"+(crypto.randomUUID?.()||Date.now()+"_"+Math.random().toString(36).slice(2)),created:Date.now()+index,
    options:{...options},name:file.name,type:file.type,lastModified:file.lastModified,automatic:options.automatic||null,shareKey:file._shareKey||null}
  }));
  await transact(["jobs","files"],"readwrite",tx=>{
   for(const {job,file} of added){
    tx.objectStore("jobs").add(job);
    tx.objectStore("files").add(file,[job.owner,job.id]);
   }
  });
  for(const {file,job} of added)bind(file,job);
  await refresh();
 }

 async function remove(files){
  const jobs=files.map(file=>file._mikaQueue?.job).filter(job=>job?.owner===owner);
  if(!jobs.length)return;
  await transact(["jobs","files"],"readwrite",tx=>{
   for(const job of jobs){
    const key=[job.owner,job.id];
    tx.objectStore("jobs").delete(key);
    tx.objectStore("files").delete(key);
   }
  });
  for(const file of files)if(file._mikaQueue?.job.owner===owner)delete file._mikaQueue;
  await refresh();
 }

 async function restore(job){
  if(job.owner!==owner)throw new Error("Account changed");
  const blob=await transact(["files"],"readonly",tx=>tx.objectStore("files").get([job.owner,job.id]));
  if(!blob)throw new Error("The queued file is unavailable. Select it again.");
  const file=new File([blob],job.name,{type:job.type,lastModified:job.lastModified});
  if(job.shareKey){file._shareKey=job.shareKey;file._shareOwner=job.userId}
  return bind(file,job,true);
 }

 async function show(){
  try{
   const jobs=(await list(owner)).sort((a,b)=>a.created-b.created);
   if(!jobs.length)return toast("No pending uploads");
   sheet("<h3>Pending uploads</h3>"+jobs.map((job,index)=>
    `<button class=o data-x="${index}">${esc(job.name)} · Resume</button>`).join(""),async choice=>{
     const job=jobs[Number(choice)];
     if(!job)return;
     try{upload([await restore(job)],job.options)}catch(error){toast(esc(error.message))}
    });
  }catch(error){toast(esc(error.message))}
 }

 async function run(work,{silent=false}={}){
  if(busy)return silent?undefined:toast("Another upload is already running.");
  busy=true;
  try{
   if(!navigator.locks)return await work();
   return await navigator.locks.request("mika-uploads:"+owner,{ifAvailable:true},lock=>{
    if(!lock)return silent?undefined:toast("An upload is running in another tab.");
    return work();
   });
  }finally{busy=false}
 }

 window.UploadQueue={
  async init(account,onChange){
   userId=account;owner=account?JSON.stringify([window.LUMEN_CONFIG?.SUPABASE_URL||"",account]):"";
   changed=onChange;await refresh();
  },
  count:()=>counts.get(owner)||0,
  prepare,remove,restore,show,run,
  contains:job=>job.owner===owner&&transact(["jobs"],"readonly",tx=>tx.objectStore("jobs").getKey([job.owner,job.id])),
  automatic:async()=>owner?(await list(owner)).filter(job=>job.automatic):[],
 };
})();
