// Temporary PostgreSQL fixture only. Keep the application's transaction boundaries.
import assert from "node:assert/strict";

export async function checkApprovalExpiry({owner,b,o,order,query,scalar,requestVoid,operations,security,check}) {
  const run=(sql,args)=>query(owner,sql,args);
  const state=id=>scalar(owner,"SELECT status r FROM approval_requests WHERE id=$1",[id]);
  const expire=id=>run("UPDATE approval_requests SET expires_at=now() WHERE id=$1",[id]);
  const decide=(id,decision)=>security.POST(new Request("http://localhost/api/owner/security",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({action:"decide_approval",requestId:id,decision}),
  }));
  const read=async handler=>(await (await handler.GET(new Request("http://localhost/?outletId="+o))).json()).data;
  const pos=async ()=>(await read(operations)).orders.find(row=>row.id===order).pending_void;
  const count=()=>scalar(owner,`SELECT (get_owner_dashboard_overview($1,$2,current_date,current_date)
    ->>'pending_approvals_count')::int r`,[b,o]);
  const snapshot=()=>run(`SELECT status,
    (SELECT count(*) FROM journal_entries WHERE business_id=$1) AS journals,
    (SELECT sum(current_balance) FROM financial_accounts WHERE business_id=$1) AS cash,
    (SELECT sum(qty_on_hand) FROM inventory_balances WHERE business_id=$1) AS stock,
    (SELECT count(*) FROM refunds_voids WHERE order_id=$2) AS refunds
    FROM orders WHERE business_id=$1 AND id=$2`,[b,order]);
  const before=await snapshot();
  assert.equal(before[0].status,"completed");
  const base=await count();
  const first=await requestVoid(order);
  assert.equal(await count(),base+1);
  assert.equal((await pos()).id,first.id);
  await expire(first.id);
  assert.equal(await count(),base);
  assert.equal(await pos(),null);
  const response=await decide(first.id,"approved");
  assert.equal(response.status,409);
  assert.equal((await response.json()).data.status,"expired");
  assert.equal(await state(first.id),"expired");
  assert.equal((await decide(first.id,"rejected")).status,409);
  const second=await requestVoid(order);
  await expire(second.id);
  assert.equal((await decide(second.id,"rejected")).status,409);
  assert.equal(await state(second.id),"expired");
  assert.deepEqual(await snapshot(),before);
  check("kedaluwarsa tersimpan setelah HTTP 409, tanpa void, jurnal, mutasi kas atau stok");

  const third=await requestVoid(order);
  await expire(third.id);
  const replacement=await requestVoid(order);
  assert.equal(await state(third.id),"expired");
  await assert.rejects(requestVoid(order),{code:"P0001",message:/menunggu/});
  assert.equal((await decide(replacement.id,"rejected")).status,200);
  assert.equal(await state(replacement.id),"rejected");
  const last=await requestVoid(order);
  await expire(last.id);
  const history=(await read(security)).approvals;
  const row=history.find(r=>r.id===last.id);
  assert.equal(row.status,"expired");
  assert.equal(row.decided_by,null);
  assert.equal(row.decided_at,row.expires_at);
  assert.equal(history.filter(r=>r.status==="pending").length,base);
  assert.equal(await state(last.id),"expired");
  assert.deepEqual(await snapshot(),before);
  check("antrean, penghitung, riwayat POS, pengajuan ulang dan penolakan aktif");

  const other=await scalar(owner,`INSERT INTO approval_requests
    (business_id,outlet_id,request_type,reason,requested_by,expires_at)
    SELECT business_id,id,'high_discount','Test',$2,now() FROM outlets
    WHERE business_id=$1 AND code='Y' RETURNING id r`,[b,owner]);
  await run(`INSERT INTO approval_requests(business_id,outlet_id,request_type,reason,requested_by)
    SELECT $1,$2,'high_discount','Test '||i,$3 FROM generate_series(1,101) i`,[b,o,owner]);
  const queue=(await read(security)).approvals;
  assert.equal(queue.filter(r=>r.status==="pending").length,base+101);
  assert.equal(await count(),base+101);
  assert.ok(queue.some(r=>r.id===last.id && r.status==="expired"));
  assert.equal(await state(other),"pending");
  check("101 pengajuan aktif tidak memotong riwayat atau mengubah cabang lain");
}
