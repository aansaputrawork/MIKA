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
    send() { requests++; this.onerror(); this.onloadend(); }
  }
  const window = {LUMEN_CONFIG:{SUPABASE_URL:"https://test.invalid",SUPABASE_ANON_KEY:"test"}};
  window.sb = {};
  runInNewContext(readFileSync("drive.js","utf8"),{
    window, navigator:{onLine:true}, XMLHttpRequest:Transport,
    sb:{auth:{getSession:async()=>({data:{session:{access_token:"test"}}})}},
    document:{addEventListener(){}}, addEventListener(){}, setInterval(){},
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
