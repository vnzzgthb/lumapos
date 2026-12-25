import assert from "node:assert/strict";

export async function seedMonthlyHistory({dbQuery, id, person, business, outlet}) {
  const who = await person(), b = await business(who), o = await outlet(b,"Month");
  const other = await outlet(b,"Other");
  const shift = await id("INSERT INTO cashier_shifts(business_id,outlet_id,cashier_id) VALUES($1,$2,$3)",[b,o,who]);
  const order = await id(`INSERT INTO orders(business_id,outlet_id,cashier_id,shift_id,idempotency_key,invoice_number,status,created_at)
    VALUES($1,$2,$3,$4,gen_random_uuid(),'DEC','completed','2025-12-31 16:59:59+00')`,[b,o,who,shift]);
  await dbQuery(`INSERT INTO audit_logs(business_id,actor_id,action,entity_name,entity_id,new_data,created_at)
    SELECT $1,$2,'HISTORY','orders',$5::text,
      CASE WHEN i=1 THEN NULL ELSE jsonb_build_object('outlet_id',CASE WHEN i=152 THEN $4::uuid ELSE $3::uuid END) END,
      CASE WHEN i=0 THEN '2025-12-31 16:59:59+00' WHEN i=153 THEN '2026-01-31 17:00+00'
      ELSE '2025-12-31 17:00+00' END::timestamptz FROM generate_series(0,153) i`,[b,who,o,other,order]);
  await dbQuery(`INSERT INTO cart_cancellation_logs(business_id,outlet_id,cashier_id,cancel_type,created_at)
    SELECT $1,$2,$3,'cart_cleared','2026-01-31 16:59:59+00' FROM generate_series(1,151)`,[b,o,who]);
  await dbQuery(`INSERT INTO approval_requests(business_id,outlet_id,requested_by,request_type,reason,created_at)
    VALUES($1,$2,$3,'high_discount','Old pending','2025-12-31 16:00+00')`,[b,o,who]);
  await dbQuery(`INSERT INTO approval_requests(business_id,outlet_id,requested_by,request_type,reason,created_at,status,decided_at)
    SELECT $1,$2,$3,'high_discount','Closed','2025-12-31 16:59+00','rejected','2025-12-31 17:00+00'
    FROM generate_series(1,101)`,[b,o,who]);
  await dbQuery("INSERT INTO suppliers(business_id,name) VALUES ($1,'Test')",[b]);
  await dbQuery(`INSERT INTO stock_transfers(business_id,from_outlet_id,to_outlet_id,transfer_number,status,created_at)
    SELECT $1,$2,$3,s,s,'2025-12-31 23:59+07' FROM unnest(ARRAY['in_transit','received']) s`,[b,o,other]);
  await dbQuery(`INSERT INTO stock_opnames(business_id,outlet_id,opname_number,status,created_at)
    SELECT $1,$2,s,s,'2025-12-31 23:59+07' FROM unnest(ARRAY['pending_approval','completed']) s`,[b,o]);
  await dbQuery(`INSERT INTO purchase_orders(business_id,outlet_id,supplier_id,po_number,status,payment_type,created_at)
    SELECT $1,$2,id,'PO-DEC','ordered','cash','2025-12-01 12:00+07' FROM suppliers WHERE business_id=$1`,
    [b,o]).then(res=>assert.equal(res.rowCount,1));
  return {businessId:b,userId:who,outletId:o,role:"owner"};
}

export async function checkMonthlyHistory({admin,modules,loadTs,resolve,store,scalar,check}) {
  const {businessId:b,userId:who,outletId:o} = admin;
  const helpers = modules["@/lib/api/routeHelpers"];
  helpers.requireRole = async()=>({session:admin});
  const state = store.getState;
  const midnight = new Date("2025-12-31T17:00:00Z");
  state().setSelectedOutletId(o);
  state().syncToday(new Date(midnight-1));
  assert.equal(state().endDate,"2025-12-31");
  state().syncToday(midnight);
  assert.deepEqual([state().startDate,state().endDate,state().selectedOutletId],["2026-01-01","2026-01-01",o]);
  assert.deepEqual(helpers.ownerPeriod(new URLSearchParams(),midnight), {start:"2026-01-01",end:"2026-01-01"});
  state().selectMonth("2024-02");
  state().syncToday(new Date("2026-02-02T00:00:00Z"));
  assert.equal(state().endDate,"2024-02-29");
  state().selectMonth("2026-02");
  assert.equal(state().endDate,"2026-02-02");
  check("Tahun baru WIB, cabang tetap, Februari kabisat dan kembali otomatis");
  const security = loadTs("../app/api/owner/security/route",resolve);
  const purchases = loadTs("../app/api/owner/purchases/route",resolve);
  const inventory = loadTs("../app/api/owner/inventory/route",resolve);
  assert.equal((await security.GET(new Request("http://localhost/api?startDate=2026-02-30&endDate=2026-03-01"))).status,400);
  assert.equal((await security.GET(new Request("http://localhost/api?startDate=2026-02-01&endDate=2026-01-01"))).status,400);
  const jan = "startDate=2026-01-01&endDate=2026-01-31";
  const get = async (params,route=security) => {
    const res = await route.GET(new Request("http://localhost/api?outletId="+o+"&"+params));
    assert.equal(res.status,200);
    return (await res.json()).data;
  };
  const first = await get(jan);
  assert.deepEqual(first.more,{audit:true,approvals:true,fraud:true});
  const second = await get(jan+"&section=audit&page=2");
  const audit = [...first.auditLogs,...second.auditLogs];
  assert.equal(second.more.audit,false);
  assert.equal(audit.length,151);
  assert.equal(new Set(audit.map(row=>row.id)).size,151);
  assert.equal((await get(jan+"&section=fraud&page=2")).cartCancellations.length,51);
  assert.equal((await get(jan+"&section=approvals&page=2")).approvals.length,2);
  assert.equal((await get("view=pending")).approvals.length,1);
  const report = await get(jan+"&view=report");
  assert.equal(report.approvals.length,0);
  assert.equal(report.cartCancellations.length,151);
  const dec = await get("startDate=2025-12-01&endDate=2025-12-31&view=report");
  assert.equal(dec.approvals.length,102);
  assert.equal(dec.cartCancellations.length,0);
  assert.equal(await scalar(who,"SELECT count(*)::int r FROM audit_logs WHERE business_id=$1 AND action='HISTORY'",[b]),154);
  check("Arsip audit per cabang, halaman kedua, ekspor penuh dan persetujuan lintas bulan");
  const dashboard = day => scalar(who,"SELECT get_owner_dashboard_overview($1,$2,$3,$3) r",[b,o,day]);
  const empty = await dashboard("2026-01-01");
  assert.equal(empty.has_transactions,true);
  assert.equal(empty.recent_transactions.length,0);
  assert.equal((await dashboard("2025-12-31")).recent_transactions[0].title,"DEC");
  assert.equal((await get(jan,purchases)).purchaseOrders.length,1);
  assert.equal((await get(jan+"&view=report",purchases)).purchaseOrders.length,0);
  check("Dasbor bulan kosong dan PO aktif lintas bulan");
  const active = await get(jan,inventory);
  assert.deepEqual(active.transfers.map(t=>t.status),["in_transit"]);
  assert.deepEqual(active.opnames.map(t=>t.status),["pending_approval"]);
  assert.equal((await get(jan+"&view=report",inventory)).opnames.length,0);
  const old = await get("startDate=2025-12-01&endDate=2025-12-31&view=report",inventory);
  assert.equal(old.opnames.length,2);
  assert.equal(old.transfers.length,2);
  check("Transfer dan opname aktif lintas bulan, laporan sesuai periode");
}
