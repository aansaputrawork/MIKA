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
  const window = {LUMEN_CONFIG:{SUPABASE_URL:"https://test.invalid",SUPABASE_ANON_KEY:"test"}};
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
  const window = {sb:{}, LUMEN_CONFIG:{SUPABASE_URL:"https://test.invalid",SUPABASE_ANON_KEY:"test"}};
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
