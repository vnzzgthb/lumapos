import { checkDrawerReconciliation } from "./test-drawer-reconciliation.mjs";
import { checkOwnerRecords } from "./test-owner-records.mjs";
import { checkPosApprovals } from "./test-pos-approvals.mjs";
import { checkApprovalExpiry } from "./test-approval-expiry.mjs";
import {seedMonthlyHistory, checkMonthlyHistory} from "./test-monthly-history.mjs";
import { seedReportPeriods, checkReportPeriods } from "./test-report-periods.mjs";
// Only for an ephemeral database initialized with db/init/01 through 26 + db/admin/{auth-role,runtime-roles}.sql.
// DATABASE_URL seeds fixtures. TEST_APP_DATABASE_URL must use a separate non-owner role.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
function loadTs(name, resolve = require) {
  const source = readFileSync(new URL("../src/lib/" + name + ".ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports = {};
  new Function("exports", "require", js)(exports, resolve);
  return exports;
}

const { stockWindow } = loadTs("pos/stock");
const single={productId:"single"}, box={...single,conversionFactor:6};
const stockTest=stockWindow([{id:"single",trackInventory:true,qtyOnHand:10},
  {id:"variants",trackInventory:true,variants:[{id:"red",qtyOnHand:1},{id:"blue",qtyOnHand:3}]},
  {id:"service",trackInventory:false,qtyOnHand:0}],[{...single,qty:1}]);
assert.equal(stockTest.fits(box,[{...single,qty:3}]),true);
assert.equal(stockTest.fits(box,[{...single,qty:4}]),false);
assert.equal(stockTest.fits(single,[{...box,qty:1},{...single,qty:3}]),false);
const red={productId:"variants",variantId:"red"};
assert.equal(stockTest.fits(red,[{...red,qty:1}]),false);
assert.equal(stockTest.fits({...red,variantId:"blue"},[{...red,qty:1}]),true);
assert.equal(stockTest.fits({productId:"service"},[]),true);
console.log("OK Batas bersama satuan dasar, pak, antrean offline, varian terpisah dan jasa");

const { dbQuery, authQuery, getDbPool, withUserDbContext } = loadTs("db/pool");
const { hasCurrentAssignment, isUuid, productScope, writeOutlet } = loadTs("api/outletScope");
const seed = new URL(process.env.DATABASE_URL);
const app = new URL(process.env.TEST_APP_DATABASE_URL);
assert.match(seed.pathname, /^\/branch_test_[0-9]+$/);
assert.equal(seed.hostname, "127.0.0.1");
assert.equal(app.host, seed.host);
assert.equal(app.pathname, seed.pathname);
assert.notEqual(app.username, seed.username);
const authUrl = new URL(process.env.AUTH_DATABASE_URL);
assert.equal(authUrl.host, seed.host);
assert.equal(authUrl.pathname, seed.pathname);
assert.equal(authUrl.username, "lumapos_auth");

const id = async (sql, args) => (await dbQuery(sql + " RETURNING id", args)).rows[0].id;
const person = () => id("INSERT INTO app_users(email,full_name) VALUES ($1,'Test')", [randomUUID()+"@test.invalid"]);
const business = (who) => id("INSERT INTO businesses(name,owner_user_id) VALUES ('Demo',$1)", [who]);
const outlet = (b, code) => id("INSERT INTO outlets(business_id,name,code) VALUES ($1,$2,$2)", [b,code]);
const bind = async (b, o, role) => {
  const u = await person();
  await dbQuery("INSERT INTO staff_memberships(business_id,outlet_id,user_id,role) VALUES ($1,$2,$3,$4)",[b,o,u,role]);
  return u;
};
const account = (b,o) => id("INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code) VALUES ($1,$2,'Laci','cash_drawer','1101')",[b,o]);
const query = (u,sql,args=[]) => withUserDbContext(u,async c=>(await c.query(sql,args)).rows);
const scalar = async (u,sql,args) => (await query(u,sql,args))[0].r;
const check = (title) => console.log("OK",title);
const owner = await person(), other = await person();
const b = await business(owner), b2 = await business(other);
const a = await outlet(b,"A"), z = await outlet(b,"B"), x = await outlet(b2,"X");
const clerk = await bind(b,a,"cashier"), manager = await bind(b,z,"outlet_manager");
const warehouse = await bind(b,z,"warehouse_staff"), finance = await bind(b,null,"co_owner_finance");
const sampleShift = await id(`INSERT INTO cashier_shifts(business_id,outlet_id,cashier_id,status,cash_variance,closed_at)
  VALUES($1,$2,$3,'closed',500,'2020-01-01 00:00:00+07')`,[b,a,owner]);
await dbQuery(`INSERT INTO orders(business_id,outlet_id,cashier_id,shift_id,idempotency_key,invoice_number,status,created_at)
  SELECT $1,$2,$3,$4,gen_random_uuid(),'UJI-'||i,'voided','2020-01-01 00:00:00+07'::timestamptz + i*interval '1 day'
  FROM generate_series(0,2) i`,[b,a,owner,sampleShift]);
const draw = await account(b,a), drawB = await account(b,z);
await account(b,null);
const drawerX = await account(b2,x);
const product = async (o) => id("INSERT INTO products(business_id,sku,name,sell_price,outlet_overrides) VALUES ($1,$2,'Barang',10000,$3)",[b,randomUUID(),{allowed_outlet_ids:[o]}]);
const p = await product(a), pB = await product(z);
await dbQuery("INSERT INTO inventory_balances(business_id,outlet_id,product_id,qty_on_hand) VALUES ($1,$2,$3,4),($1,$4,$5,3)",[b,a,p,z,pB]);
const supplier = await id("INSERT INTO suppliers(business_id,name) VALUES ($1,'Test')",[b]);
const po = async (o,prod) => {
  const doc = await id("INSERT INTO purchase_orders(business_id,outlet_id,supplier_id,po_number,status,payment_type) VALUES($1,$2,$3,$4,'ordered','cash')",[b,o,supplier,randomUUID()]);
  await dbQuery("INSERT INTO po_items(purchase_order_id,product_id,qty_ordered,unit_buy_price,subtotal) VALUES($1,$2,2,1000,2000)",[doc,prod]);
  return doc;
};
await po(a,p);
const docB=await po(z,pB);
const financeOwner=await person(), financeBiz=await business(financeOwner), financeOutlet=await outlet(financeBiz,"Drawer");
const financeAdmin={userId:financeOwner,businessId:financeBiz,outletId:financeOutlet,role:"owner"};
const testDrawer=await account(financeBiz,financeOutlet), testCashier=await bind(financeBiz,financeOutlet,"cashier");
const monthAdmin = await seedMonthlyHistory({dbQuery,id,person,business,outlet});
const reportOwner=await person(), reportBiz=await business(reportOwner);
const reportFinance=await bind(reportBiz,null,"co_owner_finance");
const reports=await seedReportPeriods({dbQuery,b:reportBiz,owner:reportOwner,
  o:await outlet(reportBiz,"Report"),otherOutlet:await outlet(reportBiz,"Other")});
const sharedUser = await person();
const sharedMember = await id("INSERT INTO staff_memberships(business_id,outlet_id,user_id,role) VALUES($1,$2,$3,'warehouse_staff')",[b,a,sharedUser]);
await dbQuery("INSERT INTO staff_memberships(business_id,outlet_id,user_id,role) VALUES($1,$2,$3,'warehouse_staff')",[b2,x,sharedUser]);
// Only disposable accounts in this isolated fixture. The platform role must
// not be able to erase a business by supplying an empty or stale business ID.
const retired = await person(), unused = await person();
const retiredBiz = await business(retired), retiredOutlet = await outlet(retiredBiz,"Retire");
const licence = async (u) => (await dbQuery(
  "INSERT INTO platform_owner_whitelist(user_id,email) SELECT id,email FROM app_users WHERE id=$1 RETURNING id,email",[u]
)).rows[0];
const liveLicence = await licence(retired), emptyLicence = await licence(unused);
const retire = (row, biz) => withUserDbContext(retired,async client => {
  await client.query("SET LOCAL ROLE lumapos_platform");
  return (await client.query("SELECT result FROM retire_tenant($1,$2,$3,'admin@test.invalid')",
    [row.id,row.email,biz])).rows[0].result;
});
assert.equal(await retire(liveLicence,null),"linked");
assert.equal(await retire({...liveLicence,email:emptyLicence.email},retiredBiz),"stale");
const openId = await id("INSERT INTO cashier_shifts(business_id,outlet_id,cashier_id) VALUES($1,$2,$3)",[retiredBiz,retiredOutlet,retired]);
assert.equal(await retire(liveLicence,retiredBiz),"busy");
await dbQuery("UPDATE cashier_shifts SET status='closed',closed_at=now() WHERE id=$1",[openId]);
const requestId = await id("INSERT INTO approval_requests(business_id,outlet_id,request_type,reason,requested_by) VALUES ($1,$2,'void_order','fixture',$3)",[retiredBiz,retiredOutlet,retired]);
assert.equal(await retire(liveLicence,retiredBiz),"busy");
await dbQuery("UPDATE approval_requests SET expires_at=now()-interval '1 minute' WHERE id=$1",[requestId]);
const sid = await id("INSERT INTO active_sessions(business_id,user_id,device_fingerprint) VALUES($1,$2,'fixture')",[retiredBiz,retired]);
assert.equal(await retire(liveLicence,retiredBiz),"archived");
assert.equal(await retire(liveLicence,retiredBiz),"stale");
assert.equal((await dbQuery("SELECT FROM cashier_shifts WHERE id=$1",[openId])).rowCount,1);
assert.equal((await dbQuery("SELECT FROM active_sessions WHERE id=$1 AND is_revoked",[sid])).rowCount,1);
assert.equal((await dbQuery("SELECT FROM platform_owner_whitelist WHERE id=$1 AND deleted_at IS NOT NULL AND status='suspended'",[liveLicence.id])).rowCount,1);
assert.equal(await retire(emptyLicence,null),"deleted");
assert.equal((await dbQuery("SELECT FROM app_users WHERE id=$1",[unused])).rowCount,0);
check("Super Admin: cegah hapus lintas usaha, lindungi shift dan cabut sesi saat arsip");
await getDbPool().end();
delete globalThis.__lumaposPgPool;
process.env.DATABASE_URL=app.href;
try {
  const pool = getDbPool();
  const conn = await pool.connect();
  const baseQuery = conn.query;
  conn.release();
  for (const fail of [false,true]) {
    const run = withUserDbContext(owner,async client=>{
      assert.equal(client,conn);
      const pair=await Promise.all([client.query("SELECT 1 AS n"),client.query("SELECT 2 AS n")]);
      assert.deepEqual(pair.map(r=>r.rows[0].n),[1,2]);
      if (fail) throw new Error("test rollback");
    });
    if (fail) await assert.rejects(run,/test rollback/);
    else await run;
    assert.equal(conn.query,baseQuery);
  }
  check("Koneksi dipakai ulang tanpa menumpuk pembungkus query setelah commit dan rollback");
  const role = await scalar(owner,`SELECT NOT rolsuper AND NOT rolbypassrls AND oid <>
    (SELECT relowner FROM pg_class WHERE oid='public.outlets'::regclass) AS r
    FROM pg_roles WHERE rolname=current_user`);
  assert.ok(role);
  await assert.rejects(query(owner,"SELECT * FROM retire_tenant(NULL,NULL,NULL,NULL)"),{code:"42501"});
  const branchList = async (u) => (await query(u,"SELECT code FROM outlets ORDER BY code")).map(r=>r.code);
  assert.deepEqual(await branchList(owner),["A","B"]);
  assert.deepEqual(await branchList(finance),["A","B"]);
  assert.deepEqual(await branchList(clerk),["A"]);
  assert.deepEqual(await branchList(manager),["B"]);
  assert.deepEqual(await branchList(warehouse),["B"]);
  assert.deepEqual(await branchList(other),["X"]);
  check("5 peran, 2 usaha, 3 cabang");
  const remove="SELECT remove_staff_membership($1,$2)";
  await assert.rejects(query(clerk,remove,[b,sharedMember]),/Khusus pemilik/);
  await query(owner,remove,[b,sharedMember]);
  assert.deepEqual(await branchList(sharedUser),["X"]);
  assert.equal(await scalar(owner,"SELECT count(*)::int r FROM app_users WHERE id=$1",[sharedUser]),0);
  await assert.rejects(query(owner,"SELECT password_hash FROM app_users"),{code:"42501"});
  await assert.rejects(query(owner,"SELECT * FROM platform_counts(NULL,NULL)"),{code:"42501"});
  check("Cabut staf hanya di usaha sendiri, identitas dan hak platform terisolasi");
  const directory = await query(warehouse,"SELECT * FROM transfer_outlets($1) ORDER BY name",[b]);
  assert.deepEqual(directory,[{id:a,name:"A"},{id:z,name:"B"}]);
  assert.deepEqual(await query(clerk,"SELECT * FROM transfer_outlets($1)",[b]),[]);
  check("direktori tujuan untuk transfer gudang");
  const scope = {businessId:b,userId:clerk,role:"cashier",outletId:a};
  assert.equal(await withUserDbContext(clerk,c=>hasCurrentAssignment(c,scope)),true);
  assert.equal(await withUserDbContext(clerk,c=>writeOutlet(c,scope,null)),a);
  const admin = {businessId:b,userId:owner,role:"owner",outletId:a};
  await assert.rejects(withUserDbContext(owner,c=>writeOutlet(c,admin,null)),{code:"P0001"});
  assert.equal(await withUserDbContext(owner,c=>writeOutlet(c,admin,z)),z);
  check("penugasan dan tujuan eksplisit");
  const form = {outletId:a,outletOverrides:{allowed_outlet_ids:[z]}};
  await withUserDbContext(owner,c=>productScope(c,admin,form));
  assert.equal(form.outletId,z);
  const localEdit = {isActive:false};
  await withUserDbContext(manager,c=>productScope(c,{businessId:b,userId:manager,role:"outlet_manager",outletId:z},localEdit,pB));
  assert.deepEqual(localEdit,{isActive:false,outletId:z});
  check("tujuan stok dari formulir produk dan edit tanpa mengubah konfigurasi");
  const visible = u=>query(u,"SELECT id FROM financial_accounts");
  assert.deepEqual(await visible(clerk),[{id:draw}]);
  assert.deepEqual(await visible(manager),[{id:drawB}]);
  assert.equal((await visible(finance)).length,3);
  check("rekening cabang bernama sama dan rekening pusat");
  const catalog=await scalar(clerk,"SELECT get_pos_catalog($1,$2) r",[b,a]);
  assert.deepEqual(catalog.map(row=>row.id),[p]);
  assert.equal(catalog[0].qty_on_hand,4);
  const posCatalog="SELECT pos_catalog_json($1,$2) r";
  assert.deepEqual(await scalar(clerk,posCatalog,[b,a]),catalog.map(row=>({...row,uom_conversions:[]})));
  await assert.rejects(scalar(clerk,posCatalog,[b,z]),/Cabang tidak tersedia/);
  check("katalog POS setara, cabang lain ditolak");
  assert.deepEqual(await query(warehouse,"SELECT id FROM purchase_orders"),[{id:docB}]);
  const received=await scalar(warehouse,"SELECT receive_purchase_order($1,0,NULL) r",[docB]);
  assert.equal(received.financial_account_id,drawB);
  assert.equal(received.total_capitalized,2000);
  assert.equal(await scalar(owner,"SELECT current_balance r FROM financial_accounts WHERE id=$1",[drawB]),"-2000.00");
  check("katalog, PO gudang dan rekening penerima");
  const shift=await scalar(clerk,"SELECT id r FROM open_cashier_shift($1,$2,0)",[b,a]);
  const payload={business_id:b,outlet_id:a,order_type:"dine_in",shift_id:shift,idempotency_key:randomUUID(),items:[{product_id:p,qty:1}],payments:[{method:"cash",amount:10000,financial_account_id:draw}]};
  const sale=()=>scalar(clerk,"SELECT process_pos_checkout($1::jsonb) r",[payload]);
  const receipt=await sale();
  assert.equal(receipt.status,"completed");
  assert.equal((await sale()).idempotent_replay,true);
  assert.deepEqual(await query(owner,"SELECT qty_on_hand::int qty FROM inventory_balances WHERE business_id=$1 ORDER BY qty_on_hand",[b]),[{qty:3},{qty:5}]);
  const close=await scalar(clerk,"SELECT close_shift_blind($1,10000) r",[shift]);
  assert.equal(close.cash_variance,0);
  assert.equal(await scalar(owner,"SELECT current_balance r FROM financial_accounts WHERE id=$1",[draw]),"10000.00");
  check("shift pribadi, pembayaran, pengiriman ulang dan saldo stok");
  // Exercise inventory handlers with a synthetic authenticated session and real RLS.
  const session = {userId:warehouse, businessId:b, outletId:z, role:"warehouse_staff"};
  const helpers = {
    ownerPeriod: loadTs("api/routeHelpers", name => name.startsWith("@/") ? {} :
      name === "./outletScope" ? loadTs("api/outletScope") : require(name)).ownerPeriod,
    requireRole: async () => ({session}),
    readJson: async req => req.json(),
    strField: v => String(v ?? ""),
    parseDecimal: v => new (require("decimal.js"))(v),
    isUuid, pgErrorResponse: err => { throw err; },
  };
  const inventory = loadTs("../app/api/owner/inventory/route", name => {
    if (name === "@/lib/api/routeHelpers") return helpers;
    if (name === "@/lib/db/pool") return {withUserDbContext};
    return require(name);
  });
  const post = async body => {
    const response = await inventory.POST(new Request("http://localhost/api/owner/inventory", {
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
    }));
    assert.ok(response.ok);
    return (await response.json()).data;
  };
  await query(owner,"UPDATE products SET outlet_overrides='{}'::jsonb WHERE id=$1",[pB]);
  const transfer = await post({action:"create_transfer",transferNumber:"TEST-1",fromOutletId:z,
    toOutletId:a,items:[{productId:pB,qtySent:1,unitCost:1000}]});
  const result = await post({action:"update_transfer_status",transferId:transfer.id,status:"in_transit"});
  assert.equal(result.status,"in_transit");
  const stock = (await (await inventory.GET(new Request("http://localhost/api/owner/inventory"))).json()).data;
  assert.deepEqual(stock.sources,[{id:z,name:"B"}]);
  assert.equal(stock.destinations.length,2);
  assert.equal(stock.transfers[0].to_outlet_name,"A");
  assert.ok(stock.balances.every(row=>row.outlet_id===z));
  Object.assign(session,admin);
  const receivedTransfer = await post({action:"update_transfer_status",transferId:transfer.id,status:"received"});
  assert.equal(receivedTransfer.status,"received");
  assert.deepEqual(await query(owner,"SELECT qty_on_hand::int qty FROM inventory_balances WHERE product_id=$1 ORDER BY qty_on_hand",[pB]),[{qty:1},{qty:4}]);
  check("transfer stok melalui API gudang dan penerimaan pusat");
  // Use actual product and staff handlers. Only login is simulated. Use the actual auth role for license limits.
  const outletApi = loadTs("api/outletScope");
  const modules = {
    "@/lib/db/reconciliation": loadTs("db/reconciliation"),
    "@/lib/api/outletScope": outletApi,
    "./outletScope": outletApi,
    "@/lib/db/pool": {withUserDbContext,dbQuery},
    "@/lib/auth/platformAdmin": loadTs("auth/platformAdmin", name =>
      name === "@/lib/db/pool" ? {authQuery} : require(name)),
    "@/lib/auth/session": {SESSION_IDLE_TIMEOUT_MS:15*60*1000},
  };
  const resolve = name => modules[name] ?? require(name);
  modules["@/lib/api/routeHelpers"] = {
    ...loadTs("api/routeHelpers",resolve),
    requireRole: async () => ({session:admin}),
    pgErrorResponse: err => { throw err; },
  };
  const overview = loadTs("../app/api/owner/overview/route",resolve);
  const dashboard = async (outletId) => {
    const url = new URL("http://localhost/api/owner/overview");
    url.searchParams.set("startDate","2020-01-01");
    url.searchParams.set("endDate","2020-01-02");
    if (outletId) url.searchParams.set("outletId",outletId);
    const response = await overview.GET(new Request(url));
    assert.equal(response.status,200);
    return (await response.json()).data;
  };
  const progress = async outletId => (await dashboard(outletId)).setup;
  assert.deepEqual((await dashboard(a)).health,{discrepancies:1,reversals:2,repeated:1});
  assert.deepEqual((await dashboard(z)).health,{discrepancies:0,reversals:0,repeated:0});
  await query(owner,"SELECT resolve_shift_variance($1,$2,'keep','Bukti uji',500)",[b,sampleShift]);
  assert.equal((await dashboard(a)).health.discrepancies,0);
  assert.equal(await progress(),null, "jangan gabungkan progres beberapa cabang");
  const branchA = await progress(a);
  assert.equal(branchA.cashier,true);
  assert.equal(branchA.shift,false);
  assert.equal(branchA.sale,true, "nota selesai di luar periode tetap menyelesaikan panduan");
  assert.equal((await progress(z)).sale,false);
  assert.equal((await progress(z)).cashier,false);
  const [{id:emptyBranch}] = await query(other,"INSERT INTO outlets(business_id,name,code) VALUES ($1,'BARU','BARU') RETURNING id",[b2]);
  const originalSession = { ...admin };
  Object.assign(admin,{businessId:b2,userId:other,outletId:emptyBranch});
  assert.deepEqual(await progress(emptyBranch),{
    name:"BARU",enabled_modes:["retail"],outlet_id:emptyBranch,payment:false,product:false,stock:false,cashier:false,shift:false,sale:false,
  });
  await query(other,"INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code) VALUES ($1,$2,'Laci','cash_drawer','1101')",[b2,emptyBranch]);
  const [{id:itemId}] = await query(other,`INSERT INTO products(business_id,sku,name,sell_price,track_inventory,outlet_overrides)
    VALUES ($1,$2,'Uji',10000,true,$3) RETURNING id`,[b2,randomUUID(),{allowed_outlet_ids:[emptyBranch]}]);
  assert.equal((await progress(emptyBranch)).payment,true);
  assert.equal((await progress(emptyBranch)).product,true);
  assert.equal((await progress(emptyBranch)).stock,false);
  assert.equal((await progress(x)).product,false);
  await query(other,"UPDATE products SET product_type='service',track_inventory=false WHERE id=$1",[itemId]);
  assert.equal((await progress(emptyBranch)).stock,true);
  Object.assign(admin,originalSession);
  check("Panduan per cabang, akun kasir terpisah dari shift, stok kosong dan jasa");
  let activeStreams = 0;
  const events = loadTs("../app/api/events/route", name => name === "@/lib/db/realtimeHub" ? {
    subscribeBusinessEvents() {
      activeStreams++;
      return () => { activeStreams--; };
    },
  } : resolve(name));
  for (const mode of ["early", "cancel", "abort"]) {
    const controller = new AbortController();
    const req = new Request("http://localhost/api/events",{signal:controller.signal});
    const pending = events.GET(req);
    if (mode === "early") controller.abort();
    const response = await pending;
    if (mode !== "early") {
      assert.equal(activeStreams,1);
      if (mode === "cancel") await response.body.cancel();
      else controller.abort();
    }
    assert.equal(activeStreams,0);
    controller.abort();
    assert.equal(activeStreams,0);
  }
  check("Langganan realtime dilepas sekali saat tab terputus, termasuk selama autentikasi");
  const products = loadTs("../app/api/owner/products/route",resolve);
  const staff = loadTs("../app/api/owner/staff/route",resolve);
  const send = async (handler,body) => {
    const response = await handler(new Request("http://localhost/api",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
    }));
    const data = await response.json();
    assert.ok(response.ok,JSON.stringify(data));
    return data.data;
  };
  const create = extra => send(products.POST,{sku:randomUUID(),name:"Produk uji",sellPrice:20000,
    stockQty:5,directHpp:10000,outletId:a,outletOverrides:{allowed_outlet_ids:[z]},...extra});
  const add = (productId,extra={})=>send(products.POST,{action:"quick_restock",productId,
    outletId:z,qtyAdd:2,unitCost:13500,...extra});
  const balances = productId=>query(owner,`SELECT outlet_id,variant_id,qty_on_hand,avg_cost
    FROM inventory_balances WHERE product_id=$1 ORDER BY outlet_id,variant_id`,[productId]);
  const {id:all} = await create({outletId:undefined,outletOverrides:{allowed_outlet_ids:[]}});
  const both = await balances(all);
  assert.deepEqual(both.map(row=>row.outlet_id).sort(),[a,z].sort());
  assert.ok(both.every(row=>row.qty_on_hand==="5.0000"));
  await send(products.PATCH,{id:all,stockQty:5,outletOverrides:{allowed_outlet_ids:[]}});
  assert.deepEqual(await balances(all),both);
  assert.equal(await scalar(owner,"SELECT count(*)::int r FROM stock_movements WHERE product_id=$1 AND movement_type='initial'",[all]),2);
  check("semua cabang aktif mendapat saldo awal satu kali");
  const {id:average} = await create({stockQty:5});
  await add(average);
  await add(average,{unitCost:undefined,qtyAdd:"0.01"});
  assert.equal((await balances(average))[0].avg_cost,"11000.0000");
  assert.equal(await scalar(owner,"SELECT count(*)::int r FROM inventory_batches WHERE product_id=$1",[average]),0);
  assert.equal(await scalar(owner,"SELECT count(*)::int r FROM stock_movements WHERE product_id=$1",[average]),3);
  await assert.rejects(create({productType:"variant",variants:[]}),{code:"P0001"});
  check("HPP rata-rata tanpa batch, biaya opsional dan penolakan varian kosong");
  await query(owner,"UPDATE businesses SET costing_method='fifo' WHERE id=$1",[b]);
  const {id:item} = await create({});
  assert.deepEqual(await balances(item),[{outlet_id:z,variant_id:null,qty_on_hand:"5.0000",avg_cost:"10000.0000"}]);
  const catalogPage = async id => (await (await products.GET(new Request("http://localhost/api/owner/products?outletId="+id))).json()).data;
  const catalogAtA = await catalogPage(a);
  assert.deepEqual(catalogAtA.outlets.map(o=>o.id).sort(),[a,z].sort());
  assert.ok(!catalogAtA.products.some(row=>row.id===item));
  assert.ok((await catalogPage(z)).products.some(row=>row.id===item));
  assert.deepEqual(await add(item),{qtyAfter:7,avgCost:11000});
  const ledger = productId=>query(owner,`SELECT m.movement_type,m.qty_change,m.qty_after,m.unit_cost,
    l.remaining_qty FROM stock_movements m JOIN inventory_batches l ON m.batch_id=l.id
    AND m.product_id=l.product_id AND m.outlet_id=l.outlet_id AND m.variant_id IS NOT DISTINCT FROM l.variant_id
    WHERE m.product_id=$1 ORDER BY m.id`,[productId]);
  await send(products.PATCH,{id:item,name:"Diperbarui",stockQty:5});
  assert.deepEqual(await ledger(item),[
    {movement_type:"initial",qty_change:"5.0000",qty_after:"5.0000",unit_cost:"10000.0000",remaining_qty:"5.0000"},
    {movement_type:"adjustment_in",qty_change:"2.0000",qty_after:"7.0000",unit_cost:"13500.0000",remaining_qty:"2.0000"},
  ]);
  check("stok awal B, HPP rata-rata, kartu stok, batch dan edit tanpa mutasi ulang");
  const {id:fresh} = await create({stockQty:0,directHpp:undefined});
  assert.equal((await balances(fresh)).length,0);
  await Promise.all([add(fresh,{qtyAdd:"0.125"}),add(fresh,{qtyAdd:"0.375"})]);
  assert.equal((await balances(fresh))[0].qty_on_hand,"0.5000");
  assert.equal((await ledger(fresh)).length,2);
  await assert.rejects(add(fresh,{outletId:a}),{code:"P0001"});
  check("dua tambah stok pecahan serentak tanpa saldo sebelumnya");
  const {id:varProduct} = await create({productType:"variant",variants:[
    {sku:"UJI-S",variantName:"S",sellPrice:23000},{sku:"UJI-L",variantName:"L",sellPrice:25000},
  ]});
  const parts=await balances(varProduct);
  assert.equal(parts.length,2);
  assert.ok(parts.every(row=>row.outlet_id===z && row.variant_id && row.qty_on_hand==="5.0000"));
  await add(varProduct,{variantId:parts[0].variant_id});
  await assert.rejects(add(varProduct),{code:"P0001"});
  assert.deepEqual((await balances(varProduct)).map(r=>r.qty_on_hand),["7.0000","5.0000"]);
  assert.equal((await ledger(varProduct)).length,3);
  check("saldo dan mutasi per varian");
  {
    const review = loadTs("../app/api/owner/stock-review/route", resolve);
    const snapshot = async branch => (await (await review.GET(new Request("http://localhost/api?outletId="+branch))).json()).data;
    const correct = payload => review.POST(new Request("http://localhost/api",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),
    }));
    const receipts = await query(owner,`SELECT m.id, m.outlet_id, e.outlet_id AS branch,
      round(m.qty_change*m.unit_cost,2) AS amount, sum(l.debit) AS debit, sum(l.credit) AS credit,
      sum(l.debit) FILTER (WHERE l.account_code='1201') AS stock,
      sum(l.credit) FILTER (WHERE l.account_code='3101') AS capital
      FROM stock_movements m LEFT JOIN journal_entries e ON m.id=e.stock_movement_id AND m.business_id=e.business_id
      LEFT JOIN journal_lines l ON l.journal_entry_id=e.id WHERE m.product_id=ANY($1::uuid[])
      GROUP BY m.id,e.outlet_id`,[[all,average,item,fresh,varProduct]]);
    assert.equal(receipts.length,12);
    for (const r of receipts) {
      assert.equal(r.outlet_id,r.branch);
      for (const field of ["debit","credit","stock","capital"]) assert.equal(r[field],r.amount);
    }
    await assert.rejects(send(products.PATCH,{id:item,directHpp:1}),{code:"P0001"});
    check("jurnal seimbang untuk dua cabang, varian, FIFO dan rata-rata, HPP stok terlindungi");
    // Leave just the higher-cost layer after consuming the original five units.
    const {id:layered} = await create({});
    await add(layered);
    await query(owner,"UPDATE inventory_batches SET remaining_qty=0 WHERE product_id=$1 AND unit_cost=10000",[layered]);
    await query(owner,"UPDATE inventory_balances SET qty_on_hand=2 WHERE product_id=$1",[layered]);
    assert.deepEqual(await query(owner,"SELECT stock_value,stock_unit_cost,check_layers FROM inventory_valued WHERE product_id=$1",[layered]),
      [{stock_value:"27000.00",stock_unit_cost:"13500.0000",check_layers:false}]);
    await query(owner,"UPDATE inventory_balances SET qty_on_hand=3 WHERE product_id=$1",[layered]);
    assert.equal(await scalar(owner,"SELECT check_layers r FROM inventory_valued WHERE product_id=$1",[layered]),true);
    check("nilai FIFO mengikuti sisa batch, kekurangan lapisan ditandai");

    Object.assign(admin,{businessId:b2,userId:other,outletId:emptyBranch});
    try {
      const outletId = emptyBranch;
      const {id} = await create({outletId,outletOverrides:{allowed_outlet_ids:[outletId]}});
      const args = {outletId,requestId:randomUUID(),stockSource:"surplus"};
      await Promise.all([add(id,args),add(id,args)]);
      await assert.rejects(add(id,{...args,qtyAdd:9}),{code:"P0001"});
      await assert.rejects(snapshot(a),{code:"P0001"});
      const state = await snapshot(outletId);
      assert.equal(state.value,"77000.00");
      assert.equal(state.balance,state.value);
      assert.equal(state.pending,0);
      assert.equal(await scalar(other,"SELECT sum(credit) r FROM journal_lines l JOIN journal_entries e ON l.journal_entry_id=e.id WHERE e.reference_id=$1 AND account_code='4201'",[id]),"27000.00");
      check("permintaan serentak identik masuk sekali, surplus 4201, isolasi usaha");

      // Recreate two pre-22 movements in this disposable fixture only.
      await query(other,"DELETE FROM journal_entries WHERE business_id=$1 AND reference_id=$2 AND stock_movement_id IS NOT NULL",[b2,id]);
      const old = await snapshot(outletId);
      assert.equal(old.eligible,true);
      assert.equal(old.pending,2);
      const first = {outletId,source:"capital",movement:old.movement,amount:old.amount,confirm:true};
      assert.equal((await correct({...first,source:"surplus"})).status,409);
      assert.equal((await correct({...first,amount:"1.00"})).status,409);
      assert.equal((await correct({...first,confirm:false})).status,400);
      assert.deepEqual((await Promise.all([correct(first),correct(first)])).map(r=>r.status).sort(),[201,409]);
      const next = await snapshot(outletId);
      assert.equal(next.kind,"quick_restock");
      assert.equal(next.gap,"27000.00");
      await query(other,"UPDATE inventory_balances SET qty_on_hand=6 WHERE product_id=$1",[id]);
      const last = {...first,movement:next.movement,amount:next.amount,source:"surplus"};
      assert.equal((await correct(last)).status,409);
      await query(other,"UPDATE inventory_balances SET qty_on_hand=7 WHERE product_id=$1",[id]);
      assert.equal((await correct(last)).status,201);
      assert.equal((await correct(last)).status,409);
      assert.deepEqual(await snapshot(outletId),state);
      assert.equal(await scalar(other,"SELECT count(*)::int r FROM stock_movements WHERE product_id=$1",[id]),2);
      assert.equal(await scalar(other,`SELECT count(*)::int r FROM journal_entries WHERE reference_type='stock_correction'
        AND entry_date=(now() AT TIME ZONE 'Asia/Jakarta')::date AND created_by=$1`,[other]),2);
      check("koreksi lama per mutasi, cegah nominal palsu, selisih ambigu dan pengiriman ganda tanpa menambah stok");

      const csv = {sku:"CSV-19",name:"Uji CSV",sellPrice:5000,directHpp:1200,stockQty:3};
      const importRow = row => send(products.POST,{action:"bulk_import",outletId,items:[row]});
      await importRow(csv);
      await importRow({...csv,directHpp:8888,stockQty:10});
      const afterImport = await snapshot(outletId);
      assert.equal(afterImport.value,"80600.00");
      assert.equal(afterImport.balance,afterImport.value);
      assert.equal(afterImport.pending,0);
      check("impor ulang SKU tidak menimpa HPP, menambah stok atau menggandakan jurnal");

      const [{id:manual}] = await query(other,`INSERT INTO journal_entries
        (business_id,outlet_id,reference_type,description,created_by) VALUES ($1,$2,'manual','Uji', $3) RETURNING id`,[b2,outletId,other]);
      await query(other,`INSERT INTO journal_lines (business_id,journal_entry_id,account_code,debit,credit)
        VALUES ($1,$2,'1201',1,0),($1,$2,'3101',0,1)`,[b2,manual]);
      assert.equal((await snapshot(outletId)).ambiguous,true);
      check("jurnal manual persediaan ditandai untuk diperiksa");
    } finally {
      Object.assign(admin,originalSession);
    }
  }
  const page = async outletId => (await (await staff.GET(new Request("http://localhost/api/owner/staff?outletId="+outletId))).json()).data;
  const listBranchOptions = async () => (await (await staff.GET(new Request("http://localhost/api/owner/staff?view=outlets"))).json()).data;
  const branches = await listBranchOptions();
  assert.deepEqual(Object.keys(branches),["outlets"]);
  assert.deepEqual(branches.outlets.map(row=>row.id).sort(),[a,z].sort());
  for (const row of branches.outlets) assert.deepEqual(Object.keys(row).sort(),["id","is_active","name"]);
  const staffHelpers = modules["@/lib/api/routeHelpers"];
  const originalRole = staffHelpers.requireRole;
  try {
    staffHelpers.requireRole = async () => ({session:{...admin,userId:manager,role:"outlet_manager",outletId:z}});
    assert.deepEqual((await listBranchOptions()).outlets.map(row=>row.id),[z]);
    staffHelpers.requireRole = async () => ({session:{...admin,businessId:reportBiz,userId:reportOwner,outletId:reports.o}});
    const getPayroll = async () => (await (await staff.GET(new Request("http://localhost/api/owner/staff?month=2026-01"))).json()).data;
    const payroll = await getPayroll();
    const employee = payroll.staffMemberships.find(row=>row.user_id===reportOwner);
    assert.equal(employee.shifts_this_month,54);
    assert.equal(employee.is_on_shift,true);
    assert.equal(Number(employee.auto_shortage_deduction),100);
    assert.equal(employee.last_shift_opened_at,"2026-01-11T21:00:00.000Z");

    const waive = (waived,shiftId=reports.shift) => staff.PATCH(new Request("http://localhost/api/owner/staff",{
      method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"toggle_shift_variance_waive",shiftId,waived}),
    }));
    const deduction = async () => Number((await getPayroll()).staffMemberships.find(row=>row.user_id===reportOwner).auto_shortage_deduction);
    const snapshot = () => scalar(reportOwner,"SELECT to_jsonb(s)-'variance_waived' AS r FROM cashier_shifts s WHERE id=$1",[reports.shift]);
    const before = await snapshot();
    const first = await waive(true);
    assert.equal(first.status,200,await first.clone().text());
    assert.equal((await first.json()).data.variance_waived,true);
    assert.equal((await waive(true)).status,200);
    assert.equal(await deduction(),0);
    assert.deepEqual(await snapshot(),before);
    for (const status of ["open","closed"]) {
      const ineligible = await scalar(reportOwner,"SELECT id r FROM cashier_shifts WHERE business_id=$1 AND status=$2 AND COALESCE(cash_variance,0)>=0 LIMIT 1",[reportBiz,status]);
      assert.equal((await waive(true,ineligible)).status,404);
    }
    staffHelpers.requireRole = async () => ({session:admin});
    assert.equal((await waive(false)).status,404);
    const rpc = "SELECT * FROM public.set_shift_variance_waived($1,$2,false)";
    assert.deepEqual(await query(clerk,rpc,[reportBiz,reports.shift]),[]);
    staffHelpers.requireRole = async () => ({session:{...admin,businessId:reportBiz,userId:reportFinance,role:"co_owner_finance",outletId:null}});
    assert.equal((await waive(false)).status,200);
    assert.equal(await deduction(),100);
    const audit = await query(reportOwner,`SELECT actor_id, new_data->'variance_waived' AS waived FROM audit_logs
      WHERE entity_id=$1 AND action='SHIFT_VARIANCE_WAIVER_CHANGED' ORDER BY id`,[reports.shift]);
    assert.deepEqual(audit,[{actor_id:reportOwner,waived:true},{actor_id:reportFinance,waived:false}]);
    check("Bebaskan dan Potong Lagi hanya mengubah potongan shift minus, audit sekali per perubahan");
  } finally { staffHelpers.requireRole=originalRole; }
  check("Daftar cabang ringkas dan terisolasi, shift terakhir serta potongan bulanan sesuai");
  const list=await page(a);
  assert.deepEqual(list.outlets.map(o=>o.id).sort(),[a,z].sort());
  await send(staff.POST,{action:"create_staff_account",fullName:"Staf uji",loginId:"stafbaru",
    pin:"157239",role:"cashier",outletId:z});
  assert.equal((await page(a)).staffMemberships.filter(m=>m.role==="cashier").length,1);
  assert.equal((await page(z)).staffMemberships.filter(m=>m.role==="cashier").length,1);
  await assert.rejects(send(staff.POST,{action:"create_staff_account",fullName:"Staf uji",loginId:"stafbaru",
    pin:"157239",role:"cashier",outletId:a}),{code:"P0001"});
  assert.equal(await scalar(owner,"SELECT count(*)::int r FROM audit_logs WHERE business_id=$1 AND action='STAFF_ACCOUNT_CREATED' AND new_data->>'outlet_id'=$2",[b,z]),1);
  check("pemilik melihat semua cabang aktif dan menempatkan pegawai di B saat filter A");
  const operations=loadTs("../app/api/pos/operations/route",resolve);
  const kdsHelpers = modules["@/lib/api/routeHelpers"];
  const savedRole = kdsHelpers.requireRole;
  const ticket = receipt.order_id;
  const advance = (actor, kdsStatus, outletId = a) => {
    kdsHelpers.requireRole = async () => ({session:actor});
    return operations.PATCH(new Request("http://localhost/api/pos/operations", {
      method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"update_kds_status",orderId:ticket,kdsStatus,outletId}),
    }));
  };
  const readTicket = () => query(clerk,"SELECT to_jsonb(o) - 'kds_status' AS original,kds_status FROM orders o WHERE id=$1",[ticket]);
  try {
    const [before] = await readTicket();
    assert.equal(before.kds_status,"queued");
    const first = await advance(scope,"preparing");
    assert.equal(first.status,200,await first.clone().text());
    assert.deepEqual((await first.json()).data,{id:ticket,kds_status:"preparing"});
    assert.equal((await advance(scope,"served")).status,409);
    assert.equal((await advance({...admin,userId:manager,role:"outlet_manager",outletId:z},"ready",z)).status,404);
    assert.equal((await advance({...admin,userId:other,businessId:b2,outletId:x},"ready",x)).status,404);
    assert.equal((await advance(admin,"ready",z)).status,404);
    assert.equal((await advance(scope,"ready")).status,200);
    assert.equal((await advance(admin,"ready")).status,200);
    assert.equal((await advance(scope,"preparing")).status,409);
    assert.equal((await advance(admin,"served")).status,200);
    assert.deepEqual(await readTicket(),[{...before,kds_status:"served"}]);
    check("KDS dine-in, urutan, pengulangan, isolasi cabang dan usaha");
  } finally { kdsHelpers.requireRole = savedRole; }
  await query(owner,"UPDATE staff_memberships SET outlet_id=$1 WHERE user_id=$2 AND business_id=$3",[z,clerk,b]);
  assert.equal(await withUserDbContext(clerk,c=>hasCurrentAssignment(c,scope)),false);
  assert.deepEqual(await branchList(clerk),["B"]);
  check("perubahan penugasan dan pembaruan akses");
  const { checkCashFlow } = await import("./check-cash-flow.mjs");
  modules["@/lib/api/routeHelpers"].requireRole = async () => ({
    session:{businessId:b2,outletId:x,userId:other,role:"owner"},
  });
  const financeRoute=loadTs("../app/api/owner/finance/route",resolve);
  const postFinance=body=>send(financeRoute.POST,body);
  const requestVoid=orderId=>send(operations.POST,{action:"request_void",orderId,reason:"Uji"});
  modules["@/lib/storage/tenantStorage"]={createScopedStorage:()=>undefined};
  modules["@/stores/useFinanceStore"]=loadTs("../stores/useFinanceStore",resolve);
  modules["@/lib/api/client"]={};
  modules["@/lib/utils"]={};
  const {computeLiveSakEmkmStatements,useOwnerFilterStore}=loadTs("../hooks/useOwnerLiveData",resolve);
  const order=await checkCashFlow({query,scalar,withUserDbContext,owner:other,b:b2,o:x,drawer:drawerX,
    check,postFinance,requestVoid,statements:computeLiveSakEmkmStatements});
  const security=loadTs("../app/api/owner/security/route",resolve);
  await checkApprovalExpiry({owner:other,b:b2,o:x,order,query,scalar,requestVoid,operations,security,check});
  await checkPosApprovals({admin,clerk,b,z,a,drawB,query,scalar,modules,send,security,operations,check});
  const records=loadTs("../app/api/owner/records/route",resolve);
  await checkOwnerRecords({admin,clerk,query,scalar,send,records,modules,check,b,a,z,p,draw,transfer,financeRoute});
  await checkReportPeriods({...reports,admin:{...admin,userId:reportOwner,businessId:reportBiz,outletId:reports.o},
    modules,loadTs,resolve,statements:computeLiveSakEmkmStatements,check});
  await checkMonthlyHistory({admin:monthAdmin,modules,loadTs,resolve,store:useOwnerFilterStore,scalar,check});
  await checkDrawerReconciliation({admin:financeAdmin,drawer:testDrawer,clerk:testCashier,
    scalar,postFinance,requestVoid,modules,check});
  const fa=[financeBiz,financeOutlet];
  const dash=await scalar(financeOwner,"SELECT get_owner_dashboard_overview($1,$2,current_date,current_date) r",fa);
  const stmt=await scalar(financeOwner,"SELECT get_financial_statements($1,current_date,current_date,$2) r",fa);
  const calc=computeLiveSakEmkmStatements(stmt);
  assert.equal(dash.kpis.net_profit,210000);
  assert.equal(dash.kpis.net_profit,calc.pnl.netProfit);
  assert.equal(dash.kpis.net_cash_flow,calc.cashFlow.netChange);
  check("Laba dasbor sama dengan laporan termasuk 4201, pembelian aset tetap arus investasi");
  const {checkLedgerIntegrity} = await import("./test-ledger-integrity.mjs");
  const accounting = loadTs("../app/api/owner/accounting/route",resolve);
  await checkLedgerIntegrity({admin:financeAdmin,drawer:testDrawer,foreignDrawer:draw,scalar,postFinance,
    settle:async body=>{
      const helpers=modules["@/lib/api/routeHelpers"];
      const original=helpers.requireRole;
      helpers.requireRole=async()=>({session:{...financeAdmin,role:"cashier",userId:testCashier}});
      try { return await send(operations.POST,body); } finally { helpers.requireRole=original; }
    },journal:body=>send(accounting.POST,body),statements:computeLiveSakEmkmStatements,check});
  const money = (sql,args) => scalar(financeOwner,sql,args);
  const registerBalance = () => money("SELECT current_balance::int r FROM financial_accounts WHERE id=$1",[testDrawer]);
  const openRegister = () => money("SELECT id r FROM open_cashier_shift($1,$2,10000)",fa);
  const closeRegister = (id,total) => money("SELECT close_shift_blind($1,$2) r",[id,total]);
  const decide = (id,action,variance,actor=financeOwner) => scalar(actor,
    "SELECT resolve_shift_variance($1,$2,$3,'Bukti uji',$4) r",[financeBiz,id,action,variance]);
  const summary = async () => (await money("SELECT get_owner_dashboard_overview($1,$2,current_date,current_date) r",fa)).kpis;
  const startingKpis=await summary();
  const startBalance = await registerBalance();
  const plus = await openRegister();
  assert.equal((await closeRegister(plus,11000)).cash_variance,1000);
  await assert.rejects(decide(plus,"repay",1000),/tindakan/);
  await assert.rejects(decide(plus,"return",1000,testCashier),/ditolak/);
  await assert.rejects(decide(plus,"return",1000,owner),/ditolak/);
  await assert.rejects(decide(plus,"return",999),/Periksa/);
  await decide(plus,"review",1000);
  assert.equal(await registerBalance(),startBalance+1000);
  const next = await openRegister();
  const race=await Promise.allSettled([decide(plus,"return",1000),decide(plus,"return",1000)]);
  assert.equal(race.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(await registerBalance(),startBalance);
  assert.equal((await closeRegister(next,9000)).cash_variance,0);
  const afterReturn=await summary();
  assert.equal(afterReturn.net_profit,startingKpis.net_profit);
  assert.equal(afterReturn.net_cash_flow,startingKpis.net_cash_flow);
  const minus = await openRegister();
  assert.equal((await closeRegister(minus,9200)).cash_variance,-800);
  await decide(minus,"repay",-800);
  assert.equal(await registerBalance(),startBalance);
  await assert.rejects(money("SELECT variance_waived r FROM set_shift_variance_waived($1,$2,false)",[financeBiz,minus]),/penyelesaian/);
  assert.equal(await money("SELECT variance_waived r FROM cashier_shifts WHERE id=$1",[minus]),true);
  assert.equal(await money("SELECT count(*)::int r FROM journal_entries WHERE business_id=$1 AND reference_type='shift_resolution'",[financeBiz]),2);
  for(const [total,action,waived] of [[10100,"keep",false],[9900,"absorb",true],[9900,"payroll",false],[10200,"recount",false]]){
    const id=await openRegister();
    await closeRegister(id,total);
    await decide(id,action,total-10000);
    assert.equal(await money("SELECT coalesce(variance_waived,false) r FROM cashier_shifts WHERE id=$1",[id]),waived);
  }
  assert.equal(await registerBalance(),startBalance-100);
  check("Surplus, ganti rugi, payroll, pemeriksaan, koreksi, shift aktif dan penyelesaian ganda");
  const productId=await money("INSERT INTO products(business_id,sku,name,sell_price,track_inventory) VALUES($1,'LAST','Last',1000,true) RETURNING id r",[financeBiz]);
  await query(financeOwner,"INSERT INTO inventory_balances(business_id,outlet_id,product_id,qty_on_hand) VALUES($1,$2,$3,1)",[...fa,productId]);
  const lastShift=await openRegister();
  const otherShift=await scalar(testCashier,"SELECT id r FROM open_cashier_shift($1,$2,0)",fa);
  const buyLast=(who,shiftId)=>scalar(who,"SELECT process_pos_checkout($1) r",[{business_id:financeBiz,outlet_id:financeOutlet,
    shift_id:shiftId,idempotency_key:randomUUID(),items:[{product_id:productId,qty:1}],
    payments:[{method:"cash",amount:1000,financial_account_id:testDrawer}]}]);
  const lastSales=await Promise.allSettled([buyLast(financeOwner,lastShift),buyLast(testCashier,otherShift)]);
  assert.equal(lastSales.filter(r=>r.status==="fulfilled").length,1);
  assert.match(lastSales.find(r=>r.status==="rejected").reason.message,/Stok produk tidak cukup/);
  assert.equal(await money("SELECT qty_on_hand::int r FROM inventory_balances WHERE product_id=$1",[productId]),0);
  check("Dua kasir memperebutkan satu stok terakhir, tepat satu transaksi berhasil");
} finally {
  await getDbPool().end();
  delete globalThis.__lumaposPgPool;
  await globalThis.__lumaposAuthPool?.end();
}
