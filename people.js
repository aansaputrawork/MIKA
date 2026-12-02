// Face descriptors and crops stay on this device, partitioned by MIKA account.
(() => {
 const library = "https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.min.js";
 const weights = "https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@8609b25a15f417398a4d2b95dc91985cd1e0c0c3/weights";
 const scanned = new Set(), groups = [];
 let model, job, progress = "", account, loaded = false, storage, nextId = 1;

 function database() {
  return storage ||= new Promise((resolve, reject) => {
   const request = indexedDB.open("mika-people",1);
   request.onupgradeneeded = () => request.result.createObjectStore("accounts");
   request.onsuccess = () => resolve(request.result);
   request.onerror = () => reject(request.error);
  }).catch(error => { storage=null;throw error; });
 }
 async function state(mode,key,value) {
  const db = await database();
  return new Promise((resolve,reject) => {
   const transaction = db.transaction("accounts",mode), store = transaction.objectStore("accounts");
   const request = mode==="readonly" ? store.get(key) : store.put(value,key);
   transaction.oncomplete = () => resolve(request.result);
   transaction.onabort = () => reject(transaction.error || request.error);
  });
 }
 async function start(uid) {
  const key = JSON.stringify([window.LUMEN_CONFIG?.SUPABASE_URL||"",uid]);
  if (key === account) return;
  job?.abort();account=key;loaded=false;nextId=1;progress="";
  scanned.clear();groups.length=0;
  try {
   const saved = await state("readonly",key);
   if (key !== account || !saved) return;
   nextId=saved.nextId;
   saved.scanned.forEach(id=>scanned.add(id));
   groups.push(...saved.groups.map(group=>({...group,ids:new Set(group.ids)})));
  } catch (_) { if(key===account)progress="Saved People groups are unavailable."; }
  finally { if(key===account){loaded=true;refresh()} }
 }
 async function persist() {
  if(!account)return;
  const snapshot={nextId,scanned:[...scanned],groups:groups.map(group=>({...group,ids:[...group.ids]}))};
  try { await state("readwrite",account,snapshot); }
  catch (_) { progress="Couldn’t save People groups on this device.";refresh(); }
 }
 const label = group => group.name || `Person ${group.id}`;

 function loadModel() {
  return model ||= (async () => {
   if (!window.faceapi) await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = library;
    script.integrity = "sha384-gzn2n++arkvyhdNLmUf1s6F5NZ8iAbZ7FhIt+Zw7Jlf1n/vNTmZ3+cYr7S4ogyco";
    script.crossOrigin = "anonymous";
    script.onload = resolve;
    script.onerror = () => { script.remove();reject(new Error("Face model unavailable")); };
    document.head.append(script);
   });
   const api = window.faceapi;
   await Promise.all([api.nets.tinyFaceDetector, api.nets.faceLandmark68TinyNet, api.nets.faceRecognitionNet]
    .map(net => net.isLoaded ? null : net.loadFromUri(weights)));
   return api;
  })().catch(error => { model = null; throw error; });
 }

 async function imageCanvas(photo, signal) {
  let blob;
  if (photo.th) {
   const response = await fetch(photo.th, { signal }).catch(() => null);
   if (response?.ok) blob = await response.blob();
  }
  if (!blob?.size && !signal.aborted) blob = await getBlob(photo,{signal});
  if (signal.aborted || !blob?.size) throw new Error("Photo unavailable");
  const objectUrl = URL.createObjectURL(blob);
  try {
   const image = new Image();
   image.src = objectUrl;
   await image.decode();
   const scale = Math.min(1, 800 / Math.max(image.naturalWidth, image.naturalHeight));
   const canvas = document.createElement("canvas");
   canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
   canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
   canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
   return canvas;
  } finally {
   URL.revokeObjectURL(objectUrl);
  }
 }

 function crop(canvas, box) {
  const side = Math.min(Math.max(box.width, box.height) * 1.22, canvas.width, canvas.height);
  const left = Math.max(0, Math.min(canvas.width - side, box.x + (box.width - side) / 2));
  const top = Math.max(0, Math.min(canvas.height - side, box.y + (box.height - side) / 2));
  const result = document.createElement("canvas");
  result.width = result.height = 112;
  result.getContext("2d").drawImage(canvas, left, top, side, side, 0, 0, 112, 112);
  return result.toDataURL("image/jpeg", 0.75);
 }

 function addFace(api, photo, canvas, face) {
  let closest, distance = 0.48;
  for (const group of groups) {
   if (group.ids.has(photo.id)) continue;
   const difference = Math.min(...group.descriptors.map(vector=>api.euclideanDistance(vector,face.descriptor)));
   if (difference < distance) { closest = group; distance = difference; }
  }
  if (closest) closest.ids.add(photo.id);
  else groups.push({id:nextId++,name:"",ids:new Set([photo.id]),descriptors:[face.descriptor],cover:crop(canvas,face.detection.box)});
 }

 const open = () => S.view === "albsm" && S.sm?.key === "c_People";
 const refresh = () => { if (open()) rr(); };

 async function scan() {
  if (job || !loaded) return;
  const current = new AbortController(),owner=account;
  job = current;
  progress = "Loading the face model…";
  refresh();
  try {
   const api = await loadModel();
   const options = new api.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.55 });
   const photos = S.photos.filter(photo => !isVid(photo) && !scanned.has(photo.id));
   let processed = 0, skipped = 0;
   for (const photo of photos) {
    if (!open() || current.signal.aborted) return;
    progress = `Scanning ${++processed} of ${photos.length}…`;
    refresh();
    try {
     const canvas = await imageCanvas(photo, current.signal);
     const faces = await api.detectAllFaces(canvas, options).withFaceLandmarks(true).withFaceDescriptors();
     if (!open() || current.signal.aborted) return;
     for (const face of faces) addFace(api, photo, canvas, face);
     scanned.add(photo.id);
    } catch (_) { skipped++; }
    if(processed%10===0)await persist();
    await new Promise(resolve => setTimeout(resolve, 0));
   }
   progress = skipped ? `${skipped} photos couldn't be scanned. You can retry them.` : groups.length ? "" : "No faces found yet.";
  } catch (_) {
   progress = "Couldn't load face recognition. Check your connection and try again.";
  } finally {
   if (current.signal.aborted && owner===account) progress = "";
   if(owner===account)await persist();
   if(job===current)job=null;
   refresh();
  }
 }

 function markup() {
  const current = new Set(S.photos.filter(photo => !isVid(photo)).map(photo => photo.id));
  if(!loaded)return '<p class=mu role=status>Loading People groups…</p>';
  const cards = groups.map(group => {
   const count = [...group.ids].filter(id => current.has(id)).length;
   return count ? `<button class=people-face data-person="${group.id}"><img src="${esc(group.cover)}" alt=""><b>${esc(label(group))}</b><span class=mu>${pl(count,"photo")}</span></button>` : "";
  }).join("");
  const waiting = [...current].some(id => !scanned.has(id));
  return `<section class=people-panel aria-label="People by face">
   <div class=people-actions>
    ${job ? '<button class=chip data-stop-faces>Stop scan</button>' : waiting ? '<button class=chip data-scan-faces>Scan for faces</button>' : ""}
    <button class=chip data-all-people>All People photos</button>
   </div>
   ${progress ? `<p class=mu role=status>${progress}</p>` : waiting&&!cards ? '<p class=mu>Group faces in photos on this device.</p>' : ""}
   ${cards ? `<div class=people-faces>${cards}</div>` : ""}
  </section>`;
 }

 function viewGroup(group) {
  S.sm={t:label(group),f:photo=>group.ids.has(photo.id),key:`person-${group.id}`,faceAlbum:true,personId:group.id};
 }
 function manage(id) {
  const group=groups.find(item=>item.id===id);
  if(!group||job)return;
  const owner=account;
  sheet(`<button class=o data-x=rename>Rename person</button>${groups.length>1?'<button class=o data-x=merge>Merge with another group…</button>':""}`,action=>{
   if(action==="rename")ask("Rename person",label(group),async name=>{
    if(owner!==account)return;
    group.name=name;
    if(S.sm?.personId===id)viewGroup(group);
    await persist();rr();
   });
   if(action==="merge"){
    const valid=new Set(S.photos.map(photo=>photo.id));
    const choices=groups.filter(other=>other!==group&&[...other.ids].some(id=>valid.has(id)));
    if(!choices.length)return toast("No other groups");
    sheet('<h3 style="margin-top:0">Merge with</h3>'+choices.map(other=>`<button class=o data-x="${other.id}">${esc(label(other))}</button>`).join(""),async choice=>{
     if(owner!==account)return;
     const other=groups.find(item=>item.id===Number(choice));
     if(!other||other===group)return;
     other.ids.forEach(id=>group.ids.add(id));
     group.descriptors=[...group.descriptors,...other.descriptors].slice(0,16);
     groups.splice(groups.indexOf(other),1);
     if(S.sm?.personId===id)viewGroup(group);
     await persist();rr();
    });
   }
  });
 }
 document.addEventListener("click", event => {
  if (event.target.closest("[data-scan-faces]")) return void scan();
  if (event.target.closest("[data-manage-person]")) return manage(S.sm?.personId);
  if (event.target.closest("[data-stop-faces]")) { job?.abort();return; }
  const button = event.target.closest("[data-person],[data-all-people],[data-people-back]");
  if (!button) return;
  if (button.hasAttribute("data-people-back")) S.sm = { ...SM.c_People, key: "c_People" };
  else if (button.hasAttribute("data-all-people")) S.sm = { ...SM.c_People, key: "people-all", faceAlbum: true };
  else {
   const group=groups.find(item=>item.id===Number(button.dataset.person));
   if (!group) return;
   viewGroup(group);
  }
  S.selOn = false;
  S.sel.clear();
  render();
 });
 addEventListener("hashchange", () => { if (!open()) job?.abort(); });
 window.MikaPeople = { markup,start };
})();
