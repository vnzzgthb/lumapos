import sharp from "sharp";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";

// Only used by the temporary PostgreSQL and loopback web fixture in test-load.
export async function testSecurity({base,db,request,branches,clerks,until}) {
  assert.equal(new URL(base).hostname,"127.0.0.1");
  await db.query(readFileSync("db/init/31-security-events.sql","utf8"));
  const review=await db.query(readFileSync("db/admin/release-review.sql","utf8"));
  assert.deepEqual(review.find(r=>r.command==="SELECT").rows[0],
    {rls:true,grants_ok:true,worker_recent:false,billing_ok:true});
  console.log("OK Cakupan RLS dan hak minimum pada database sementara");
  const launch = async () => (await db.query(readFileSync("db/admin/launch-review.sql","utf8")))
    .find(r=>r.command==="SELECT").rows[0];
  const expected = {signup_open:false, plans:"0", gaps:"0", issues:"0", mismatch:"0", overdue:"0", simulated:"0", unresolved:"0"};
  assert.deepEqual(await launch(),expected);
  await db.query("UPDATE platform_pricing SET settings=settings || $1::jsonb, signup_open=true",
    [{daily:1000,packages:{30:0,90:75000,365:0}}]);
  assert.deepEqual(await launch(),{...expected,signup_open:true,plans:"1"});
  await db.query("UPDATE platform_pricing SET settings=(settings - 'packages'::text) || $1::jsonb,signup_open=false",[{daily:0}]);
  // Only the disposable fixture is changed. Verify the preflight notices a role drift.
  await db.query("GRANT SELECT ON platform_tickets TO lumapos_auth");
  try {
    const drift=await db.query(readFileSync("db/admin/release-review.sql","utf8"));
    assert.equal(drift.find(r=>r.command==="SELECT").rows[0].grants_ok,false);
  } finally {
    await db.query("REVOKE SELECT ON platform_tickets FROM lumapos_auth");
  }
  console.log("OK Kontrol akses tiket, tarif publik dan pemeriksaan komersial hanya baca");
  const {owner, o}=branches[0];
  const cashier=clerks[0].cookie;
  const get=(path,cookie)=>fetch(base+path,{headers:{cookie},redirect:"error"});
  const me=await get("/api/auth/me",cashier);
  assert.equal(me.status,200);
  const otherActivity = clerks[1].cookie.split("; ").find(x=>x.startsWith("lumapos_last_active="));
  assert(otherActivity);
  const mixed = cashier.replace(/lumapos_last_active=[^;]+/,otherActivity);
  assert.equal((await get("/api/auth/me",mixed)).status,401);
  assert.equal((await get("/api/auth/me",cashier.replace(/lumapos_last_active=[^;]+/,"lumapos_last_active="+Date.now()))).status,401);
  const {data:session}=await me.json();
  assert.equal(session.role,"cashier");
  assert(session.sessionId);
  await request("/api/owner/accounting",cashier,null,null,403);
  await request("/api/superadmin/billing",owner.cookie,null,null,403);
  const pin="/api/pos/pin";
  const lock=headers=>fetch(base+pin,{method:"POST",headers:{cookie:cashier,"content-type":"application/json",...headers},
    body:JSON.stringify({action:"lock"}),redirect:"error"});
  const locked=await lock({origin:base});
  assert.equal(locked.status,200);
  const flag=locked.headers.getSetCookie().find(c=>c.startsWith("lumapos_pin_locked="));
  assert(flag && /HttpOnly/i.test(flag) && /SameSite=lax/i.test(flag));
  const catalog="/api/pos/catalog?outletId="+o;
  const withLock=cashier.split("; ").filter(c=>!c.startsWith("lumapos_pin_locked=")).concat(flag.split(";")[0]).join("; ");
  await request(catalog,withLock,null,null,423);
  console.log("OK Izin kasir, pemilik dan kunci layar");
  for(const headers of [{origin:"https://other.invalid"},{origin:"null"},{},{"sec-fetch-site":"cross-site",origin:base}]){
    const denied=await lock(headers);
    assert.equal(denied.status,403,"Permintaan perubahan harus berasal dari aplikasi");
    assert.equal(denied.headers.get("set-cookie"),null);
  }
  assert.equal((await lock({referer:base+"/pos"})).status,200);
  for(const response of [me,locked,await get("/api/owner/overview",owner.cookie),await get("/api/health","")]){
    assert.equal(response.status,200);
    assert.match(response.headers.get("cache-control")??"",/no-store/i);
    assert.equal(response.headers.get("x-content-type-options"),"nosniff");
    assert.match(response.headers.get("content-security-policy")??"",/frame-ancestors 'none'/);
  }
  console.log("OK Asal permintaan, cookie dan kebijakan penyimpanan API");

  await request("/api/owner/security?outletId="+branches[2].o,owner.cookie,null,null,403);
  await db.query(`INSERT INTO public.audit_logs(business_id,action,entity_name,new_data,old_data,ip_address,device_info)
    VALUES ($1,'PRIVATE_TEST','staff_memberships',$2,$3,'192.0.2.59','private-test')`,
    [owner.b,{status:'active',pin_hash:'private-test',amount:{nested:'private-test'}},{password_hash:'private-test',role:'owner'}]);
  const summary=await request("/api/owner/security",owner.cookie);
  const audit=summary.auditLogs.find(entry=>entry.action==="PRIVATE_TEST");
  assert.deepEqual(audit.new_data,{status:"active"});
  assert.deepEqual(audit.old_data,{role:"owner"});
  assert.equal(audit.ip_address,"192.0.2.0/24");
  assert(!JSON.stringify(audit).includes("private-test"));
  assert(summary.activeSessions.length && summary.activeSessions.every(s=>!("email" in s || "user_agent" in s)));
  const upload=async(cookie,category,bytes,type="image/png")=>{
    const body=new FormData();
    body.set("category",category);
    body.set("file",new Blob([bytes],{type}),"sample");
    return fetch(base+"/api/uploads",{method:"POST",headers:{cookie,origin:base},body});
  };
  const image=await sharp({create:{width:8,height:8,channels:3,background:"blue"}}).withMetadata().png().toBuffer();
  assert.equal((await upload(cashier,"products",image)).status,403);
  assert.equal((await upload(owner.cookie,"products",image.subarray(0,10))).status,400);
  const uploaded=await upload(owner.cookie,"products",image);
  assert.equal(uploaded.status,201);
  const {data:asset}=await uploaded.json();
  await db.query("UPDATE products SET image_url=$1 WHERE id=$2",[asset.path,branches[0].product]);
  const read=await get(asset.url,cashier);
  assert.equal(read.status,200);
  assert.equal((await sharp(Buffer.from(await read.arrayBuffer())).metadata()).exif,undefined);
  assert.equal((await get(asset.url,clerks[1].cookie)).status,403);
  assert.equal((await get(asset.url,branches[2].owner.cookie)).status,403);
  const pdf=await upload(owner.cookie,"receipts","%PDF-1.4\\n%%EOF","application/pdf");
  assert.equal(pdf.status,201);
  assert.match((await get((await pdf.json()).data.url,owner.cookie)).headers.get("content-disposition"),/^attachment/);
  const large=await fetch(base+"/api/auth/account",{method:"POST",headers:{cookie:owner.cookie,origin:base,
    "content-type":"application/json"},body:JSON.stringify({action:"view",pad:"x".repeat(17000)})});
  assert.equal(large.status,400);
  const wrongType=await fetch(base+"/api/auth/account",{method:"POST",headers:{cookie:owner.cookie,origin:base,
    "content-type":"text/plain"},body:JSON.stringify({action:"view"})});
  assert.equal(wrongType.status,400);
  console.log("OK Unggahan, metadata, dokumen, batas API dan isolasi dua usaha dan cabang");

  const revoke={action:"revoke_session",sessionId:session.sessionId};
  await request("/api/owner/security",branches[2].owner.cookie,revoke,null,404);
  await request(catalog,cashier);
  const controller=new AbortController();
  const stream=await fetch(base+"/api/events",{headers:{cookie:cashier},redirect:"error",
    signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
  assert.equal(stream.status,200);
  try {
    const reader=stream.body.pipeThrough(new TextDecoderStream()).getReader();
    let frames=(await reader.read()).value;
    assert.match(frames,/connected/);
    await until(async()=> (await db.query(
      "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND state='idle' AND query='LISTEN lumapos_events'"
    )).rowCount===1);
    await request("/api/owner/security",owner.cookie,revoke);
    for(;;){
      const part=await reader.read();
      if(part.done) break;
      frames+=part.value;
    }
    assert.match(frames,/session_revoked/);
    assert(frames.includes(session.sessionId));
    await request(catalog,cashier,null,null,401);
    assert.equal((await get("/api/events",cashier)).status,401);
  } finally {controller.abort();}
  const second=clerks[1].cookie;
  const other=await request("/api/auth/me",second);
  const secondCatalog="/api/pos/catalog?outletId="+branches[1].o;
  await request(secondCatalog,second);
  // Simulate a revocation committed by a different web replica.
  await db.query("UPDATE active_sessions SET is_revoked=true,revoked_at=now() WHERE id=$1",[other.sessionId]);
  await request(secondCatalog,second,null,null,401);
  await request("/api/owner/overview",owner.cookie);
  console.log("OK Isolasi usaha, pencabutan sesi, penghentian SSE dan penolakan sesi lama");
}
