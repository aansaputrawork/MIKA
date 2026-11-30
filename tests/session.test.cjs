const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");

const source = readFileSync("supabase-adapter.js", "utf8");

function adapter(getSession, login, services = {}) {
  let notify;
  let reloads = 0;
  const window = { LUMEN_CONFIG: { SUPABASE_URL: "https://test.invalid", SUPABASE_ANON_KEY: "test" } };
  const client = { ...services, auth: { getSession, onAuthStateChange: callback => { notify = callback; } } };
  vm.runInNewContext(source, {
    window, supabase: { createClient: () => client }, LumenLogin: { show: login },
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
    LUMEN_CONFIG: {SUPABASE_URL:"https://test.invalid", SUPABASE_ANON_KEY:"test"},
    LDrive: {requestBackup:()=>{queued++;}, up(){ throw Error("Drive upload started before metadata commit"); }},
  };
  const client = {
    auth:{getSession:async()=>response(session(owner)),onAuthStateChange(){}},
    storage:{from:()=>({createSignedUrl:async()=>({data:{signedUrl:"https://test.invalid/file"}})})},
    from(table) {
      assert.equal(table,"photos");
      return {
        update(row) {
          updated=row;
          return {eq(){return this;},async select(){return fail?{error:new Error("network interrupted")}:{data:[]};}};
        },
        async insert(row) {inserted=row;return {};},
      };
    },
  };
  vm.runInNewContext(source,{
    window, LDrive:window.LDrive, supabase:{createClient:()=>client},
    navigator:{onLine:true}, XMLHttpRequest:Transport,
    localStorage:{getItem:key=>journal.get(key),setItem:(key,value)=>journal.set(key,value)},
    setTimeout:()=>0, clearTimeout,
  });
  const file={name:"original.jpg",type:"image/jpeg",size:42,_mode:"both",_conn:"drive-target"};
  const assets=await window.claude.use("assets");
  const db=await window.claude.use("db");
  const original=await assets.upload(file);
  const doc=db.collection("photos").doc("photo");
  await assert.rejects(doc.set({name:file.name,aid:original.id,type:file.type,size:file.size}),{code:"metadata_pending"});
  assert.equal(queued,0);
  assert.equal(window.LSB.orphans(),1);
  assert.equal(updated.backup_status,"pending");
  assert.equal(updated.drive_conn_id,"drive-target");

  fail=false;
  const retried=await assets.upload(file);
  assert.equal(retried.id,original.id);
  await doc.set({name:file.name,aid:retried.id,type:file.type,size:file.size});
  assert.equal(transfers,1);
  assert.equal(inserted.storage_path,original.id);
  assert.equal(window.LSB.orphans(),0);
  assert.equal(queued,1);
});
