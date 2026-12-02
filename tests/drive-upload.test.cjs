const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { test } = require("node:test");

test("Drive retry keeps the original Drive account and reserved file ID", async () => {
  const commands = [];
  let requests = 0;
  class Transport {
    upload = {};
    open() {}
    setRequestHeader() {}
    send() { requests++; this.onerror(); }
  }
  const window = {MIKA_CONFIG:{SUPABASE_URL:"https://test.invalid",SUPABASE_ANON_KEY:"test"}};
  window.sb = {};
  runInNewContext(readFileSync("drive.js","utf8"),{
    window, navigator:{onLine:true}, XMLHttpRequest:Transport,
    sb:{auth:{getSession:async()=>({data:{session:{access_token:"test"}}})}},
    document:{addEventListener(){}}, addEventListener(){}, removeEventListener(){}, setInterval(){},
    setTimeout, clearTimeout, AbortController, DOMException,
    async fetch(_, options) {
      const request = JSON.parse(options.body);
      commands.push(request);
      return {ok:true, json:async()=>{
        if(request.action==="reserve_upload")return {file_id:"reserved-id",conn_id:"first-drive"};
        if(requests)return {file_id:"reserved-id",conn_id:"first-drive"};
        return {uploadUrl:"https://test.invalid/upload",conn_id:"first-drive"};
      }};
    },
  });
  const drive = window.LDrive;
  const attempt = {};
  const file = {name:"fixture.jpg",size:123,type:"image/jpeg"};
  await assert.rejects(drive.up(file,null,{conn:"first-drive",backup:true,attempt}),{code:"offline"});
  assert.equal(await drive.up(file,null,{conn:"other-drive",backup:true,attempt}),"reserved-id");
  assert.equal(commands.filter(command=>command.action==="reserve_upload").length,1);
  assert.deepEqual(commands.slice(1).map(command=>[command.conn_id,command.file_id,command.backup]),[
    ["first-drive","reserved-id",true],["first-drive","reserved-id",true],
  ]);
  assert.equal(requests,1);
});

async function resumableBackup({offline=false,acceptChunk=true}={}) {
  const commands = [], ranges = [];
  let committed = 0;
  const navigator={onLine:true};
  class Transport {
    upload = {};
    open() {}
    setRequestHeader(key,value) { if(key==="Content-Range")this.range=value; }
    send(chunk) {
      ranges.push([this.range,chunk.size]);
      if(ranges.length===1){committed=acceptChunk?4*1024*1024:0;navigator.onLine=!offline;this.onerror();return}
      this.status=201;
      this.responseText='{"id":"reserved-id"}';
      this.onload();
    }
  }
  const window = {sb:{}, MIKA_CONFIG:{SUPABASE_URL:"https://test.invalid",SUPABASE_ANON_KEY:"test"}};
  runInNewContext(readFileSync("drive.js","utf8"),{
    window, navigator, XMLHttpRequest:Transport, AbortController, DOMException,
    sb:{auth:{getSession:async()=>({data:{session:{access_token:"test"}}})}},
    document:{addEventListener(){}}, addEventListener(){}, removeEventListener(){},
    setInterval(){}, setTimeout, clearTimeout,
    async fetch(_,options) {
      const command=JSON.parse(options.body);
      commands.push(command);
      return {ok:true,json:async()=>{
        if(command.action==="reserve_upload")return {file_id:"reserved-id",conn_id:"drive"};
        if(command.action==="upload_status")return {offset:committed};
        return {uploadUrl:"https://test.invalid/upload",proof:"proof",conn_id:"drive"};
      }};
    },
  });
  let saved;
  const size=5*1024*1024;
  const file={name:"fixture.mp4",size,type:"video/mp4",slice:(start,end)=>({size:end-start})};
  const start=()=>window.LDrive.up(file,null,{
    backup:true,attempt:{},remember:attempt=>{saved=JSON.parse(JSON.stringify(attempt));},
  });
  const resume=()=>{
    navigator.onLine=true;
    return window.LDrive.up(file,null,{backup:true,attempt:saved});
  };
  return {start,resume,commands,ranges};
}

const parts=[
  ["bytes 0-4194303/5242880",4194304],
  ["bytes 4194304-5242879/5242880",1048576],
];
const actions=["reserve_upload","init_upload","upload_status"];

test("Drive backup continues from the confirmed byte offset after a disconnect", async () => {
  const {start,resume,commands,ranges}=await resumableBackup({offline:true});
  await assert.rejects(start(),{code:"offline"});
  assert.equal(await resume(),"reserved-id");
  assert.deepEqual(ranges,parts);
  assert.deepEqual(commands.map(command=>command.action),actions);
});

test("Drive backup checks a lost response while online and continues without replaying the accepted chunk", async () => {
  const {start,commands,ranges}=await resumableBackup();
  assert.equal(await start(),"reserved-id");
  assert.deepEqual(ranges,parts);
  assert.deepEqual(commands.map(command=>command.action),actions);
});

test("Drive backup stops when Google Drive confirms no forward progress", async () => {
  const {start,commands,ranges}=await resumableBackup({acceptChunk:false});
  await assert.rejects(start(),{code:"drive_stalled"});
  assert.deepEqual(ranges,[parts[0]]);
  assert.deepEqual(commands.map(command=>command.action),actions);
});

function driveScheduler({local=false,remote=local,photos=[],jobs=[],upload,storage=new Map(),owner="owner"}={}){
  const calls=[],copies=[],sources=[],writes=[];
  const network={onLine:true};
  const state=enabled=>({drives:[{id:"drive",is_default:true,status:"connected",auto_backup:enabled}]});
  const window={sb:{},MIKA_CONFIG:{SUPABASE_URL:"https://test.invalid",SUPABASE_ANON_KEY:"test"},
    claude:{use:async()=>({upload:async file=>{
      sources.push(file._mode);
      return {id:"owner/cloud-file",url:"",sizeBytes:file.size};
    }})}};
  const progress={start(){},controls(){},set(){},done(){},fail(){}};
  const client={
    auth:{getSession:async()=>({data:{session:{user:{id:owner},access_token:"test"}}})},
    from:()=>({update:()=>({eq(){return this},is(){return this},select(){return this},abortSignal:async()=>({data:[{id:"photo"}]})})}),
  };
  let click;
  runInNewContext(readFileSync("drive.js","utf8"),{
    window, sb:client, navigator:network, AbortController, DOMException, File,
    document:{hidden:false,querySelector(){return null},addEventListener(type,fn){if(type==="click")click=fn}},
    addEventListener(){},removeEventListener(){},setInterval(){},
    setTimeout:(fn,ms)=>ms===500?0:setTimeout(fn,ms),clearTimeout,
    rr(){},toast(){},esc:String,LProg:progress,PhotoMetadata:{fromDrive:()=>({})},
    S:{photos,prefs:{}},localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
    LSB:{docs:()=>photos,loaded:()=>true,reload:async()=>[],hasPhoto:async()=>false,orphans:()=>0},
    UploadQueue:{automatic:async()=>[],contains:async()=>true,remove:async()=>{},run:fn=>fn()},
    getBlob:async()=>new Blob(["source"],{type:"image/jpeg"}),
    prepareUploadDetails:async()=>({metadata:{},cat:"Other",w:0,h:0,dur:0}),
    save:async(_,id,row)=>writes.push({id,row}),
    async fetch(_,options){
      const request=JSON.parse(options.body);
      calls.push(request.action);
      if(request.action==="set_auto")remote=request.value;
      return {ok:true,json:async()=>request.action==="status"?state(remote):{ok:true}};
    },
  });
  const drive=window.LDrive;
  drive.uid=owner;drive.st=state(local);drive.ab.q.push(...jobs);
  drive.up=async(file,progress,options)=>{
    copies.push({name:file.name,options});
    options.attempt.conn="drive";
    return upload?upload(options.signal,network):"receipt";
  };
  const act=dr=>click({target:{closest:selector=>selector==="[data-dr]"?{dataset:{dr,id:"drive"}}:null}});
  const toggle=()=>act("auto");
  return {drive,toggle,retry:()=>act("retry"),card:window.driveCard,network,calls,copies,sources,writes};
}

const pendingPhoto={id:"photo",name:"fixture.jpg",type:"image/jpeg",sp:"supabase",bs:"pending",url:"https://test.invalid/original",cid:"drive"};

test("Off blocks legacy pending backup and downgrades an automatic two-destination upload", async()=>{
  const file=new File(["file"],"from-device.jpg",{type:"image/jpeg"});
  file._mikaPhotoId="old-job";
  file._mikaQueue={job:{userId:"owner",automatic:true,options:{mode:"both",conn:"drive"},attempt:{completed:"owner/cloud-file"}}};
  const {drive,copies,sources,writes}=driveScheduler({photos:[pendingPhoto],jobs:[file]});
  await drive.tick();
  assert.equal(copies.length,0);
  assert.deepEqual(sources,["supabase"]);
  assert.equal(writes[0].id,"old-job");
});

test("refreshes a cached On setting before automatically sending pending files", async()=>{
  const {drive,copies,calls}=driveScheduler({local:true,remote:false,photos:[pendingPhoto]});
  await drive.tick();
  assert.deepEqual(calls,["status"]);
  assert.equal(copies.length,0);
  assert.equal(drive.canAutoBackup("drive"),false);
});

test("Off still allows an explicitly requested Cloud + Drive upload", async()=>{
  const {drive,copies}=driveScheduler({photos:[{...pendingPhoto,driveRequested:true}]});
  await drive.tick();
  assert.equal(copies.length,1);
  assert.equal(copies[0].options.conn,"drive");
});

test("interrupted Drive backup keeps Retry visible after reconnect and reload, until manual retry succeeds", async()=>{
  const storage=new Map();
  const photo={...pendingPhoto,driveRequested:true};
  const first=driveScheduler({
    local:true,photos:[photo],storage,
    upload:(_,network)=>{network.onLine=false;throw new Error("Connection lost")},
  });
  await first.drive.tick();
  assert.equal(first.copies.length,1);
  assert.match(first.card(),/Backup paused.*?data-dr=retry/);
  first.network.onLine=true;
  await first.drive.tick();
  assert.equal(first.copies.length,1,"reconnecting must not consume Retry");

  const other=driveScheduler({owner:"other",photos:[photo],storage});
  assert.doesNotMatch(other.card(),/Backup paused/);

  const reloaded=driveScheduler({local:true,photos:[photo],storage});
  await reloaded.drive.tick();
  assert.equal(reloaded.copies.length,0);
  assert.match(reloaded.card(),/Backup paused.*?data-dr=retry/);
  reloaded.retry();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reloaded.copies.length,1);
  assert.doesNotMatch(reloaded.card(),/Backup paused/);
  await reloaded.drive.tick();
  assert.equal(reloaded.copies.length,1,"a stale pending row must not schedule another copy");
});

test("turning automatic backup Off aborts the current transfer and leaves later files queued", async()=>{
  let start,stopped=false;
  const started=new Promise(resolve=>{start=resolve});
  const {drive,toggle,copies,calls}=driveScheduler({
    local:true,photos:[pendingPhoto,{...pendingPhoto,id:"next",name:"next.jpg"}],
    upload:signal=>new Promise((_,reject)=>{
      signal.addEventListener("abort",()=>{stopped=true;reject(signal.reason)},{once:true});
      start();
    }),
  });
  const tick=drive.tick();
  await started;
  toggle();
  await tick;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(stopped,true);
  assert.equal(drive.canAutoBackup("drive"),false);
  assert.deepEqual(calls,["status","set_auto","status"]);
  assert.equal(copies.length,1);
});
