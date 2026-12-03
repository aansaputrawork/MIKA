const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");

const source = readFileSync("supabase-adapter.js", "utf8");

function adapter(getSession, login, services = {}) {
  let notify;
  let reloads = 0;
  const window = { MIKA_CONFIG: { SUPABASE_URL: "https://test.invalid", SUPABASE_ANON_KEY: "test" } };
  const client = { ...services, auth: { getSession, onAuthStateChange: callback => { notify = callback; } } };
  vm.runInNewContext(source, {
    window, supabase: { createClient: () => client }, MikaLogin: { show: login },
    history: { replaceState() {} }, location: { reload: () => { reloads++; } },
    setTimeout: callback => callback(), clearTimeout,
  });
  return { window, notify, reloads: () => reloads };
}

const session = id => ({ user: { id } });
const response = value => ({ data: { session: value } });

test("rejects an in-flight session after sign-out", async () => {
  let resolve;
  const app = adapter(() => new Promise(done => { resolve = done; }));
  const user = app.window.claude.use("user");
  app.notify("SIGNED_OUT", null);
  resolve(response(session("old")));
  await assert.rejects(user, /Session changed/);
  assert.equal(app.reloads(), 1);
});

test("supports login from an empty initial session and reloads on account switch", async () => {
  const app = adapter(async () => response(null), async () => {
    app.notify("SIGNED_IN", session("first"));
    return session("first");
  });
  app.notify("INITIAL_SESSION", null);
  const user = await app.window.claude.use("user");
  assert.equal(await user.id(), "first");
  app.notify("TOKEN_REFRESHED", session("first"));
  assert.equal(app.reloads(), 0);
  app.notify("SIGNED_IN", session("second"));
  await assert.rejects(app.window.claude.use("user"), /Session changed/);
  assert.equal(app.reloads(), 1);
});

test("loads all owner rows and signs media in bounded batches", async () => {
  const owner = "test-owner";
  const ids = Array.from({length: 1051}, (_, index) => String(index).padStart(4, "0"));
  const signed = [];
  let pages = 0;
  const app = adapter(async () => response(session(owner)), undefined, {
    from(table) {
      assert.equal(table, "photos");
      let cursor = "";
      return {
        select() { return this; },
        eq(key, value) { assert.deepEqual([key, value], ["user_id", owner]); return this; },
        order(key) { assert.equal(key, "id"); return this; },
        limit(size) { assert.equal(size, 500); return this; },
        gt(key, value) { assert.equal(key, "id"); cursor = value; return this; },
        then(done) {
          pages++;
          done({data: ids.filter(id => id > cursor).slice(0, 500)
            .map(id => ({id, data: {aid: owner + "/" + id}, storage_path: owner + "/" + id}))});
        },
      };
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, "photos");
        return {
          async createSignedUrls(paths) {
            assert.ok(paths.length <= 200);
            signed.push(...paths);
            return {data: paths.map(path => ({path, signedUrl: "https://test.invalid/" + path}))};
          },
        };
      },
    },
  });
  await app.window.claude.use("user");
  const rows = await app.window.LSB.reload("photos");
  assert.equal(pages, 3);
  assert.equal(rows.length, 1051);
  assert.equal(signed.length, rows.length);
  assert.match(rows.at(-1).doc.url, /1050$/);
});

test("combined upload commits the cloud original once and recovers metadata before scheduling Drive", async () => {
  const owner = "test-owner";
  const journal = new Map();
  let transfers = 0, updated, inserted, queued = 0;
  let fail = true;
  class Transport {
    upload = {};
    open() {}
    setRequestHeader() {}
    send() { transfers++; this.status = 200; this.onload(); }
  }
  const window = {
    MIKA_CONFIG: {SUPABASE_URL:"https://test.invalid", SUPABASE_ANON_KEY:"test"},
    LDrive: {requestBackup:()=>{queued++;}, up(){ throw Error("Drive upload started before metadata commit"); }},
  };
  const client = {
    auth:{getSession:async()=>response(session(owner)),onAuthStateChange(){}},
    storage:{from:()=>({createSignedUrl:async()=>assert.fail("Signing must wait for the library read")})},
    from(table) {
      assert.equal(table,"photos");
      return {
        update(row) {
          updated=row;
          return {eq(){return this;},select(){return this;},async abortSignal(signal){return fail?new Promise(resolve=>signal.addEventListener("abort",()=>resolve({error:signal.reason}),{once:true})):{data:[]};}};
        },
        insert(row) {inserted=row;return {abortSignal:async()=>({})};},
      };
    },
  };
  vm.runInNewContext(source,{
    window, LDrive:window.LDrive, supabase:{createClient:()=>client},
    navigator:{onLine:true}, XMLHttpRequest:Transport,
    localStorage:{getItem:key=>journal.get(key),setItem:(key,value)=>journal.set(key,value)},
    setTimeout:(callback,ms)=>fail&&ms===15000?setTimeout(callback,0):0, clearTimeout, AbortController,
  });
  const file={name:"original.jpg",type:"image/jpeg",size:42,_mode:"both",_conn:"drive-target"};
  const assets=await window.claude.use("assets");
  const db=await window.claude.use("db");
  const original=await assets.upload(file,undefined,undefined,{sign:false});
  const doc=db.collection("photos").doc("photo");
  await assert.rejects(doc.set({name:file.name,aid:original.id,type:file.type,size:file.size}),{code:"metadata_pending"});
  assert.equal(original.url,"");
  assert.equal(queued,0);
  assert.equal(window.LSB.orphans(),1);
  assert.equal(updated.backup_status,"pending");
  assert.equal(updated.drive_conn_id,"drive-target");

  fail=false;
  const retried=await assets.upload(file,undefined,undefined,{sign:false});
  assert.equal(retried.id,original.id);
  await doc.set({name:file.name,aid:retried.id,type:file.type,size:file.size});
  assert.equal(transfers,1);
  assert.equal(inserted.storage_path,original.id);
  assert.equal(window.LSB.orphans(),0);
  assert.equal(queued,1);
});

test("large cloud uploads show live progress and keep their TUS session across retries", async () => {
  const MiB=1024*1024;
  const progress=[],instances=[];
  const storageUrl="https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/upload/resumable";
  const uploadUrl=storageUrl+"/test-id";
  class TusUpload {
    constructor(file,options){this.options=options;this.url=options.uploadUrl;instances.push(this)}
    async findPreviousUploads(){return []}
    async abort(){}
    start(){
      const options=this.options;
      if(!this.url){
        this.url=uploadUrl;
        options.onUploadUrlAvailable();
        options.onProgress(3*MiB,18*MiB);
        options.onChunkComplete(6*MiB,6*MiB,18*MiB);
        options.onProgress(8*MiB,18*MiB);
        options.onError(new Error("interrupted"));
        return;
      }
      assert.equal(this.url,uploadUrl);
      const req={getMethod:()=>"HEAD"};
      assert.throws(()=>options.onAfterResponse(req,{getStatus:()=>503}),/server is busy/);
      assert.equal(options.onShouldRetry({}),true);
      options.onAfterResponse(req,{
        getStatus:()=>200,getHeader:header=>header==="Upload-Offset"?String(6*MiB):String(18*MiB),
      });
      options.onChunkComplete(6*MiB,12*MiB,18*MiB);
      options.onProgress(18*MiB,18*MiB);
      options.onChunkComplete(6*MiB,18*MiB,18*MiB);
      options.onSuccess();
    }
  }
  const tus={Upload:TusUpload};
  const window={tus,MIKA_CONFIG:{SUPABASE_URL:"https://abcdefghijklmnopqrst.supabase.co",SUPABASE_ANON_KEY:"test"}};
  const client={
    auth:{getSession:async()=>response(session("owner")),onAuthStateChange(){}},
    storage:{from:()=>({
      list:async()=>({data:[]}),
      createSignedUrl:async()=>({data:{signedUrl:"https://test.invalid/file"}}),
    })},
  };
  vm.runInNewContext(source,{
    window,tus,URL,supabase:{createClient:()=>client},navigator:{onLine:true},
    setTimeout,clearTimeout,addEventListener(){},removeEventListener(){},
  });
  const assets=await window.claude.use("assets");
  const file={name:"video.mp4",type:"video/mp4",size:18*MiB,lastModified:42};
  await assert.rejects(assets.upload(file,pct=>progress.push(pct)),/interrupted/);
  const result=await assets.upload(file,pct=>progress.push(pct));
  assert.deepEqual(progress,[17,33,44,44,67,99,100]);
  assert.equal(instances[0].options.endpoint,storageUrl);
  assert.equal(instances[1].options.uploadUrl,uploadUrl);
  assert.equal(result.id,"owner/42_18874368_video.mp4");
});

async function conflictingUpload({same=true, referenced=false, deleted=false}={}){
  const {webcrypto:crypto}=require("node:crypto");
  const file=new File([new Uint8Array(7*1024*1024)],"photo.jpg",{type:"image/jpeg",lastModified:42});
  const key="owner/42_7340032_photo.jpg", paths=[];
  class TusUpload {
    constructor(_,options){this.options=options}
    async findPreviousUploads(){return []}
    async abort(){}
    start(){
      const {metadata,onError,onSuccess}=this.options;
      paths.push(metadata.objectName);
      if(metadata.objectName===key){
        const conflict={originalRequest:{getMethod:()=>"POST"},originalResponse:{getStatus:()=>409}};
        assert.equal(this.options.onShouldRetry(conflict),false);
        onError(conflict);
      }else onSuccess();
    }
  }
  const tus={Upload:TusUpload};
  const window={tus,MIKA_CONFIG:{SUPABASE_URL:"https://test.invalid",SUPABASE_ANON_KEY:"test"}};
  const client={
    auth:{getSession:async()=>response(session("owner")),onAuthStateChange(){}},
    storage:{from:()=>({
      list:async()=>({data:[{name:key.split("/").at(-1),metadata:{size:file.size}}]}),
      createSignedUrl:async()=>({data:{signedUrl:"https://test.invalid/cloud-file"}}),
    })},
    from(table){
      assert.equal(table,"photos");
      return {
        select(){return this},
        eq(field,value){assert.equal(value,{user_id:"owner",storage_path:key}[field]);return this},
        async limit(){return {data:referenced?[{id:"saved",deleted_at:deleted?"2026-01-01":null}]:[]}},
      };
    },
  };
  vm.runInNewContext(source,{
    window,tus,URL,crypto,supabase:{createClient:()=>client},
    fetch:async()=>{
      const bytes=await file.arrayBuffer();
      if(!same)new Uint8Array(bytes)[0]=1;
      return {ok:true,arrayBuffer:async()=>bytes};
    },
    navigator:{onLine:true},setTimeout,clearTimeout,addEventListener(){},removeEventListener(){},
  });
  const assets=await window.claude.use("assets");
  return {upload:()=>assets.upload(file),paths,key};
}

test("a 409 reuses a byte-identical cloud object that has no library record", async ()=>{
  const {upload,paths,key}=await conflictingUpload();
  assert.equal((await upload()).id,key);
  assert.deepEqual(paths,[key]);
});

test("a 409 reports an existing or deleted library entry without another transfer", async ()=>{
  for(const deleted of [false,true]){
    const {upload,paths,key}=await conflictingUpload({referenced:true,deleted});
    await assert.rejects(upload(),{
      code:"already_uploaded",
      message:deleted?/Recently Deleted/:/already in your MIKA library/,
    });
    assert.deepEqual(paths,[key]);
  }
});

test("same name, size and date with different bytes gets a new key", async ()=>{
  const {upload,paths,key}=await conflictingUpload({same:false});
  const uploaded=await upload();
  assert.equal(paths.length,2);
  assert.equal(paths[0],key);
  assert.notEqual(paths[1],key);
  assert.equal(uploaded.id,paths[1]);
});

test("an automatic job switched to Cloud only reuses its already uploaded original", async()=>{
  const window={MIKA_CONFIG:{SUPABASE_URL:"https://test.invalid",SUPABASE_ANON_KEY:"test"}};
  const client={auth:{getSession:async()=>response(session("owner")),onAuthStateChange(){}},storage:{from:()=>({})}};
  vm.runInNewContext(source,{window,supabase:{createClient:()=>client},navigator:{onLine:true}});
  const assets=await window.claude.use("assets");
  const key="owner/finished.jpg";
  const job={automatic:true,attempt:{scope:JSON.stringify(["owner","both","drive"]),completed:key,key}};
  const file={name:"finished.jpg",type:"image/jpeg",size:42,_mode:"supabase",_mikaQueue:{job}};
  const result=await assets.upload(file,undefined,undefined,{sign:false});
  assert.equal(result.id,key);
  assert.equal(job.attempt.scope,JSON.stringify(["owner","supabase",""]));
});

test("renames the recovery journal while preserving both accounts and reading old config", async()=>{
 const owner={id:"media-a",user_id:"owner"},other={id:"media-b",user_id:"other"};
 const store=new Map([
  ["lumen_orphans",JSON.stringify([owner,other])],
  ["mika_orphans",JSON.stringify([{...owner,data:{name:"newer"}}])],
 ]);
 const legacyConfig={SUPABASE_URL:"https://test.invalid",SUPABASE_ANON_KEY:"test"};
 const window={LUMEN_CONFIG:legacyConfig};
 const client={auth:{getSession:async()=>response(session("owner")),onAuthStateChange(){}}};
 vm.runInNewContext(source,{
  window,supabase:{createClient:()=>client},
  localStorage:{getItem:key=>store.get(key),setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)},
 });
 await window.claude.use("user");
 assert.equal(window.MIKA_CONFIG,legacyConfig);
 assert.equal(window.LSB.orphans(),1);
 assert.equal(store.has("lumen_orphans"),false);
 assert.deepEqual(JSON.parse(store.get("mika_orphans")),[{...owner,data:{name:"newer"}},other]);
});

test("Drive import only promotes a live linked row and retries recovery without inserting", async()=>{
  const owner="owner",sourceId="drive-file",storagePath="owner/copied.mp4",updates=[],journal=new Map();
  const window={MIKA_CONFIG:{SUPABASE_URL:"https://test.invalid",SUPABASE_ANON_KEY:"test"}};
  let live=false;
  const client={
    auth:{getSession:async()=>response(session(owner)),onAuthStateChange(){}},
    from:()=>({
      insert:()=>assert.fail("An existing Drive item must keep its library row"),
      select:()=>({eq(){return this},order(){return this},limit:async()=>({data:[]})}),
      update(fields){
        const filters={};
        return {
          eq(key,value){filters[key]=value;return this},
          is(key,value){filters[key]=value;return this},
          select(){return this},
          async abortSignal(){return await this},
          then(resolve){
            updates.push({fields,filters});
            resolve({data:live?[{id:"same-row"}]:[]});
          },
        };
      },
    }),
  };
  vm.runInNewContext(source,{
    window,supabase:{createClient:()=>client},AbortController,setTimeout:()=>0,clearTimeout,
    localStorage:{getItem:key=>journal.get(key),setItem:(key,value)=>journal.set(key,value)},
  });
  await window.claude.use("user");
  window.LSB.meta(storagePath,{prov:"supabase",bs:"none"});
  await assert.rejects(window.LSB.promoteDrivePhoto("same-row",{
    aid:storagePath,type:"video/mp4",source_drive_id:sourceId,fav:true,
  },sourceId),{code:"metadata_pending"});
  assert.equal(window.LSB.orphans(),1);
  live=true;
  assert.equal(await window.LSB.retryOrphans("same-row"),1);
  assert.equal(window.LSB.orphans(),0);
  assert.equal(updates.length,2);
  for(const {fields,filters} of updates){
    assert.deepEqual(filters,{id:"same-row",user_id:owner,deleted_at:null,storage_path:null,google_drive_file_id:sourceId});
    assert.equal(fields.data.fav,true);
    assert.equal(fields.storage_path,storagePath);
    assert.equal(fields.google_drive_file_id,null);
    assert.equal("_driveOrigin" in fields,false);
  }
});
