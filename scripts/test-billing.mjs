import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";

export async function testBilling({base,db,cfg,request,branches,clerks}) {
  const admin=await request("/api/auth/login","",{identifier:"superadmin",secret:cfg.PLATFORM_ADMIN_PASSWORD,loginKind:"owner"});
  const owner=branches[0].owner.cookie, other=branches[2].owner.cookie;
  const { testSupport } = await import("./test-support.mjs");
  await testSupport({db, request, owner, other, admin, clerk:clerks[0].cookie});
  const api="/api/superadmin/billing", mine="/api/owner/subscription";
  const get=(id)=>request(id ? api+"?id="+id : api,admin);
  const post=(body,expected)=>request(api,admin,body,null,expected);
  const run=()=>post({action:"run"});
  const first=async(sql,args)=>(await db.query(sql,args)).rows[0];
  const ids=(await db.query("SELECT id FROM platform_owner_whitelist WHERE email LIKE 'owner%@owner.lumapos.local' ORDER BY email")).rows;
  const [a,b]=ids.map(i=>i.id);
  const ledger=()=>first("SELECT count(*) FROM journal_entries");
  const before=await ledger();
  const status=await get();
  assert(status.worker && status.runs.some(r=>r.source==="worker"));
  assert.equal(status.pending,1);
  assert.equal(status.runs.find(r=>r.source==="worker").created_count,1);
  await db.query("UPDATE platform_owner_whitelist SET plan_name='Baru' WHERE email='auto@owner.lumapos.local'");
  assert.equal((await get()).pending,0);
  assert.equal((await get(status.open[0].license_id)).billing_enabled,false);
  // A restore without ACLs resets EXECUTE to PUBLIC before runtime roles are applied.
  await db.query("GRANT EXECUTE ON FUNCTION owner_subscription(uuid),issue_platform_invoices(text,uuid) TO PUBLIC");
  await db.query(readFileSync("db/admin/runtime-roles.sql","utf8"));
  assert.equal((await first(`SELECT has_function_privilege('lumapos_auth','owner_subscription(uuid)','EXECUTE')
    OR has_function_privilege('lumapos_app','issue_platform_invoices(text,uuid)','EXECUTE') AS leaked`)).leaked,false);
  await db.query(readFileSync("db/init/27-saas-billing.sql","utf8"));
  await request(api,owner,null,null,403);
  await request(api,owner,{action:"run"},null,403);
  await request(mine,clerks[0].cookie,null,null,403);
  assert.deepEqual(await first(`SELECT has_table_privilege('lumapos_app','platform_invoices','SELECT') AS direct,
    has_function_privilege('lumapos_app','issue_platform_invoices(text,uuid)','EXECUTE') AS issue,
    has_table_privilege('lumapos_platform','platform_invoices','DELETE') AS erase`),{direct:false,issue:false,erase:false});
  console.log("OK Penjadwal, migrasi berulang, pembatasan peran");
  const amount=125000, days=30;
  const config=async id=>({id,action:"configure",version:(await get(id)).version,days,amount,enabled:true});
  const issue=async id=>post({id,version:(await get(id)).version,action:"issue"});
  const payment=async (id,reference)=>{
    const {invoices,version}=await get(id);
    return {id,action:"pay",invoiceId:invoices[0].id,version,amount,verified:true,reference};
  };
  await db.query("UPDATE platform_owner_whitelist SET expires_at=now()+interval '2 days' WHERE id=$1",[a]);
  assert.equal((await run()).created,0);
  const settings=await config(a);
  await post({...settings,days:6},400);
  await post({...settings,amount:0.5},400);
  await post(settings);
  await post(settings,409);
  await post(await config(b));
  const concurrent=await Promise.all([run(),run(),run()]);
  assert.equal(concurrent.reduce((n,x)=>n+x.created,0),1);
  assert.equal((await get()).pending,1);
  await post(await config(a),409);
  const orig=await get(a);
  assert.equal(orig.invoices[0].amount,amount);
  assert.equal((await request(mine,owner)).invoices.length,1);
  assert.equal((await request(mine+"?businessId="+branches[0].b,other)).invoices.length,0);
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL ROLE lumapos_app");
    await db.query("SELECT set_config('app.current_user_id',owner_user_id::text,true) FROM businesses WHERE id=$1",[branches[2].b]);
    assert.equal((await first("SELECT owner_subscription($1) AS result",[branches[0].b])).result,null);
  } finally { await db.query("ROLLBACK"); }
  console.log("OK Opt-in, jadwal H-7, tiga proses bersamaan, isolasi pemilik");
  if(process.env.LUMAPOS_CHROMIUM) execFileSync("python3",["scripts/test-billing-ui.py"],{
    input:JSON.stringify({base,admin,owner,amount}),stdio:["pipe","inherit","inherit"],timeout:60000});
  const pay=await payment(a,"bank-001");
  await post({...pay,id:b,version:(await get(b)).version},404);
  await post({...pay,amount:amount-1},400);
  await post({...pay,verified:false},400);
  const results=await Promise.all([post(pay),post(pay)]);
  assert.equal(results.filter(x=>x.replay).length,1);
  const paid=await get(a);
  assert.equal(Date.parse(paid.expires_at)-Date.parse(orig.expires_at),days*86400000);
  assert.equal(paid.invoices[0].status,"paid");
  const statement=await request(mine,owner);
  assert.equal(statement.invoices[0].status,"paid");
  assert(!JSON.stringify(statement).includes("BANK-001"));
  assert.equal(Number((await get()).month_paid),amount);
  await issue(b);
  const duplicate=await payment(b,"BANK-001");
  await post(duplicate,409);
  assert.equal((await get(b)).invoices[0].status,"open");
  await post({...duplicate,action:"void",reason:"Paket diganti"});
  assert.equal((await get(b)).billing_enabled,false);
  console.log("OK Verifikasi nominal, sekali perpanjangan, referensi unik, pembatalan dan jeda");
  await db.query("UPDATE platform_owner_whitelist SET expires_at=now()-interval '5 days' WHERE id=$1",[b]);
  await request("/api/owner/support",other,null,null,403);
  assert.equal((await run()).created,0);
  await post(await config(b));
  assert.equal((await run()).created,1);
  assert.equal((await get()).overdue,1);
  await post(await payment(b,"BANK-002"));
  const renewal=(await get(b)).invoices[0];
  assert.equal(Date.parse(renewal.renewed_until)-Date.parse(renewal.closed_at),days*86400000);
  await issue(a);
  const stale=await payment(a,"BANK-003");
  await db.query("UPDATE platform_owner_whitelist SET expires_at=NULL WHERE id=$1",[a]);
  await post(stale,409);
  assert.equal((await get(a)).invoices[0].status,"void");
  await post(await config(a),409);
  await issue(b);
  await db.query("UPDATE platform_owner_whitelist SET status='suspended' WHERE id=$1",[b]);
  assert.equal((await get()).pending,0);
  assert.deepEqual(await ledger(),before);
  console.log("OK Kedaluwarsa, lifetime, penangguhan, pembatalan otomatis dan jurnal POS terpisah");
}
