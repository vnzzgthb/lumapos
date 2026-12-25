import assert from "node:assert/strict";

export async function checkPosApprovals({admin,clerk,b,z,a,drawB,query,scalar,modules,send,security,operations,check}) {
  const owner=admin.userId;
  const cashier={userId:clerk,businessId:b,outletId:z,role:"cashier"};
  const as=(session,handler,body)=>{
    modules["@/lib/api/routeHelpers"].requireRole=async roles=>{
      assert.ok(roles.includes(session.role));
      return {session};
    };
    return send(handler,{reason:"Uji tindakan",...body});
  };
  const post=body=>as(cashier,operations.POST,body);
  const patch=body=>as(cashier,operations.PATCH,body);
  const decide=(r,decision="approved")=>as(admin,security.POST,{action:"decide_approval",requestId:r.request_id,decision});
  const value=(sql,args)=>scalar(owner,sql,args);
  const shiftId=await scalar(clerk,"SELECT id r FROM open_cashier_shift($1,$2,0)",[b,z]);
  const cash={action:"log_shift_cash",shiftId,logType:"petty_cash_out",categoryCoaCode:"6103",amount:1200,notes:"Transport"};
  const balance=()=>value("SELECT current_balance::int r FROM financial_accounts WHERE id=$1",[drawB]);
  const before=await balance();
  const one=await post(cash);
  const myCash=async()=>{
    modules["@/lib/api/routeHelpers"].requireRole=async()=>({session:cashier});
    const res=await operations.GET(new Request("http://localhost/"));
    return (await res.json()).data.cashApprovals;
  };
  assert.equal(one.status,"pending");
  assert.equal((await myCash())[0].status,"pending");
  assert.equal(await balance(),before);
  await assert.rejects(post(cash),/menunggu/);
  await assert.rejects(scalar(clerk,"SELECT pos_approval($1,NULL,NULL,NULL,NULL,$2,'approved') r",[b,one.request_id]),/Admin Utama/);
  await decide(one,"rejected");
  assert.equal(await balance(),before);
  const second=await post(cash);
  const results=await Promise.allSettled([decide(second),decide(second)]);
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1,results[0].reason?.message);
  assert.equal(await balance(),before-1200);
  assert.deepEqual((await myCash()).map(a=>a.status),["approved","rejected"]);
  assert.equal(await value("SELECT count(*)::int r FROM shift_cash_logs l JOIN journal_entries j ON j.reference_id=l.id WHERE shift_id=$1",[shiftId]),1);
  assert.equal(await value("SELECT count(*)::int r FROM audit_logs WHERE entity_id=$1 AND action='APPROVAL_APPROVED'",[second.request_id]),1);
  check("mutasi laci kasir menunggu owner, persetujuan serentak hanya memposting sekali");
  const table=async branch=>value("INSERT INTO outlet_tables(business_id,outlet_id,table_number) VALUES($1,$2,'T1') RETURNING id r",[b,branch]);
  const tableId=await table(z);
  await assert.rejects(post({action:"delete_table",tableId:await table(a)}),/cabang/);
  const del=await post({action:"delete_table",tableId});
  await patch({action:"update_table",tableId,status:"occupied",orderLabel:"A"});
  await assert.rejects(decide(del),/status berubah/);
  await decide(del,"rejected");
  const clear=await patch({action:"update_table",status:"available",tableId});
  const tableState=()=>value("SELECT status r FROM outlet_tables WHERE id=$1",[tableId]);
  assert.equal(await tableState(),"occupied");
  await decide(clear);
  assert.equal(await tableState(),"available");
  await decide(await post({action:"delete_table",tableId}));
  assert.equal(await value("SELECT count(*)::int r FROM outlet_tables WHERE id=$1",[tableId]),0);
  check("persetujuan meja dibatasi cabang dan memeriksa ulang status");
  const jobId=await value("INSERT INTO service_job_orders(business_id,outlet_id,job_number,object_label) VALUES($1,$2,'J1','Uji') RETURNING id r",[b,z]);
  const job=await patch({action:"update_job",jobId,status:"cancelled"});
  assert.equal(await value("SELECT status r FROM service_job_orders WHERE id=$1",[jobId]),"queued");
  await decide(job);
  assert.equal(await value("SELECT status r FROM service_job_orders WHERE id=$1",[jobId]),"cancelled");
  const hold=()=>post({action:"hold_order",shiftId,label:"Uji",cartSnapshot:[{qty:1}],estimatedTotal:100});
  const saved=await hold();
  const drop=await patch({action:"delete_held_order",heldOrderId:saved.id});
  await decide(drop);
  assert.equal(await value("SELECT archived_at IS NOT NULL r FROM held_orders WHERE id=$1",[saved.id]),true);
  await patch({action:"resume_held_order",heldOrderId:(await hold()).id});
  check("pembatalan jasa dan arsip hold setelah persetujuan, lanjut hold tanpa penghapusan");
}
