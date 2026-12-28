import {readFileSync} from "node:fs";
import assert from "node:assert/strict";

// Only used by the temporary PostgreSQL and loopback web fixture in test-load.
export async function testSecurity({base,db,request,branches,clerks,until}) {
  assert.equal(new URL(base).hostname,"127.0.0.1");
  const review=await db.query(readFileSync("db/admin/release-review.sql","utf8"));
  assert.deepEqual(review.find(r=>r.command==="SELECT").rows[0],
    {rls:true,grants_ok:true,worker_recent:false,billing_ok:true});
  console.log("OK Cakupan RLS dan hak minimum pada database sementara");
  const {owner, o}=branches[0];
  const cashier=clerks[0].cookie;
  const get=(path,cookie)=>fetch(base+path,{headers:{cookie},redirect:"error"});
  const me=await get("/api/auth/me",cashier);
  assert.equal(me.status,200);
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
