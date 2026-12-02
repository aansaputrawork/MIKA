// Integration check with two dedicated test accounts and disposable fixtures.
// Uses each account's own access token so the policies being tested remain active.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";

const variables = ["MIKA_STAGING_ANON_KEY", "MIKA_STAGING_EMAIL_A", "MIKA_STAGING_PASSWORD_A",
 "MIKA_STAGING_EMAIL_B", "MIKA_STAGING_PASSWORD_B"];
const missing = variables.filter(variable=>!process.env[variable]);
if(missing.length){
 console.error("Missing staging test settings: "+missing.join(", "));
 process.exit(2);
}
const endpoint="https://ffzazanztdidldgfblwa.supabase.co";
const apiKey=process.env.MIKA_STAGING_ANON_KEY;
const fixture=`mika-audit-${randomUUID()}`;
const actor=[];
const cleanups=[];
let failure;

async function request(path,{token,body,headers,...options}={}){
 return fetch(endpoint+path,{
  ...options,body,signal:AbortSignal.timeout(15000),
  headers:{apikey:apiKey,...(token?{Authorization:`Bearer ${token}`}:{}),...headers},
 });
}
async function json(path,user,options={}){
 const {body,...rest}=options;
 const result=await request(path,{
  token:user?.access_token,...rest,
  headers:{"Content-Type":"application/json",Prefer:"return=representation"},
  body:body===undefined?undefined:JSON.stringify(body),
 });
 return {ok:result.ok,status:result.status,data:await result.json().catch(()=>null)};
}
function rows(result,label,count){
 assert.ok(result.ok,`${label} failed (HTTP ${result.status})`);
 assert.equal(result.data?.length,count,label);
 return result.data;
}
try{
 for(const suffix of ["A","B"]){
  const login=await json("/auth/v1/token?grant_type=password",null,{method:"POST",body:{
   email:process.env["MIKA_STAGING_EMAIL_"+suffix],password:process.env["MIKA_STAGING_PASSWORD_"+suffix],
  }});
  assert.ok(login.ok&&login.data?.user?.id&&login.data.access_token,`Sign-in for account ${suffix} failed (HTTP ${login.status})`);
  actor.push(login.data);
 }
 assert.notEqual(actor[0].user.id,actor[1].user.id,"Use two different test accounts");
 for(const [index,owner] of actor.entries()){
  const other=actor[1-index],userId=owner.user.id;
  for(const table of ["photos","albums"]){
   const path=`/rest/v1/${table}`, query=`${path}?id=eq.${fixture}&user_id=eq.${userId}`;
   cleanups.push(async()=>{const result=await json(query,owner,{method:"DELETE"});assert.ok(result.ok,`Clean up ${table}`)});
   rows(await json(path,owner,{method:"POST",body:{id:fixture,user_id:userId,data:{name:fixture}}}),`Owner inserts ${table}`,1);
   rows(await json(query,owner),`Owner reads ${table}`,1);
   rows(await json(query,other),`Other account cannot read ${table}`,0);
   rows(await json(query,other,{method:"PATCH",body:{data:{name:"unexpected"}}}),`Other account cannot edit ${table}`,0);
   rows(await json(query,other,{method:"DELETE"}),`Other account cannot delete ${table}`,0);
   const write=await json(path,other,{method:"POST",body:{id:fixture+"-denied",user_id:userId,data:{}}});
   if(write.ok)cleanups.push(async()=>{await json(`${path}?id=eq.${fixture}-denied&user_id=eq.${userId}`,owner,{method:"DELETE"})});
   assert.equal(write.status,403,`Other account cannot insert into ${table} using the owner's ID`);
   if(table==="photos"){
    const deleted=rows(await json(query,owner,{method:"PATCH",body:{data:{name:fixture,del:Date.now()}}}),"Owner can move a photo to Trash",1);
    assert.ok(deleted[0].deleted_at,"Trash timestamp is set");
    const restored=rows(await json(query,owner,{method:"PATCH",body:{data:{name:fixture}}}),"Owner can restore a photo",1);
    assert.equal(restored[0].deleted_at,null,"Restore clears the Trash timestamp");
   }
  }
  const key=`${userId}/${fixture}.png`;
  const image=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xn9sAAAAASUVORK5CYII=","base64");
  const location=`/storage/v1/object/photos/${key}`;
  cleanups.push(async()=>{const result=await json("/storage/v1/object/photos",owner,{method:"DELETE",body:{prefixes:[key]}});assert.ok(result.ok,"Clean up storage object")});
  const upload=await request(location,{method:"POST",token:owner.access_token,headers:{"Content-Type":"image/png"},body:image});
  assert.ok(upload.ok,`Owner uploads to storage (HTTP ${upload.status})`);
  const read=await request(`/storage/v1/object/authenticated/photos/${key}`,{token:owner.access_token});
  assert.ok(read.ok,`Owner reads original (HTTP ${read.status})`);
  assert.deepEqual(Buffer.from(await read.arrayBuffer()),image,"Original bytes are preserved");
  const denied=await request(`/storage/v1/object/authenticated/photos/${key}`,{token:other.access_token});
  assert.ok([400,403,404].includes(denied.status),`Other account denied original (HTTP ${denied.status})`);
  const list=await json("/storage/v1/object/list/photos",other,{method:"POST",body:{prefix:userId,search:fixture}});
  rows(list,"Other account cannot list the original",0);
 }
 console.log("PASS: database isolation, storage isolation, original bytes and Trash recovery in mika-staging.");
}catch(error){
 failure=error;
 console.error("FAIL: "+error.message);
}finally{
 for(const cleanup of cleanups.reverse())try{await cleanup()}catch(error){failure??=error;console.error("Cleanup failed for "+fixture+": "+error.message)}
 if(failure)process.exitCode=1;
}
