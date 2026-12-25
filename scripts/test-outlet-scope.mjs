// Only for an ephemeral database initialized with db/init/01 through 04.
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

const { dbQuery, getDbPool, withUserDbContext } = loadTs("db/pool");
const { hasCurrentAssignment, isUuid, productScope, writeOutlet } = loadTs("api/outletScope");
const seed = new URL(process.env.DATABASE_URL);
const app = new URL(process.env.TEST_APP_DATABASE_URL);
assert.match(seed.pathname, /^\/branch_test_[0-9]+$/);
assert.equal(seed.hostname, "127.0.0.1");
assert.equal(app.host, seed.host);
assert.equal(app.pathname, seed.pathname);
assert.notEqual(app.username, seed.username);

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
const draw = await account(b,a), drawB = await account(b,z);
await account(b,null);
await account(b2,x);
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
await getDbPool().end();
delete globalThis.__lumaposPgPool;
process.env.DATABASE_URL=app.href;
try {
  const role = await scalar(owner,`SELECT NOT rolsuper AND NOT rolbypassrls AND oid <>
    (SELECT relowner FROM pg_class WHERE oid='public.outlets'::regclass) AS r
    FROM pg_roles WHERE rolname=current_user`);
  assert.ok(role);
  const branchList = async (u) => (await query(u,"SELECT code FROM outlets ORDER BY code")).map(r=>r.code);
  assert.deepEqual(await branchList(owner),["A","B"]);
  assert.deepEqual(await branchList(finance),["A","B"]);
  assert.deepEqual(await branchList(clerk),["A"]);
  assert.deepEqual(await branchList(manager),["B"]);
  assert.deepEqual(await branchList(warehouse),["B"]);
  assert.deepEqual(await branchList(other),["X"]);
  check("5 peran, 2 usaha, 3 cabang");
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
  assert.deepEqual(await query(warehouse,"SELECT id FROM purchase_orders"),[{id:docB}]);
  const received=await scalar(warehouse,"SELECT receive_purchase_order($1,0,NULL) r",[docB]);
  assert.equal(received.financial_account_id,drawB);
  assert.equal(received.total_capitalized,2000);
  assert.equal(await scalar(owner,"SELECT current_balance r FROM financial_accounts WHERE id=$1",[drawB]),"-2000.00");
  check("katalog, PO gudang dan rekening penerima");
  const shift=await scalar(clerk,"SELECT id r FROM open_cashier_shift($1,$2,0)",[b,a]);
  const payload={business_id:b,outlet_id:a,shift_id:shift,idempotency_key:randomUUID(),items:[{product_id:p,qty:1}],payments:[{method:"cash",amount:10000,financial_account_id:draw}]};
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
      method:"POST",body:JSON.stringify(body),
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
  await query(owner,"UPDATE staff_memberships SET outlet_id=$1 WHERE user_id=$2 AND business_id=$3",[z,clerk,b]);
  assert.equal(await withUserDbContext(clerk,c=>hasCurrentAssignment(c,scope)),false);
  assert.deepEqual(await branchList(clerk),["B"]);
  check("perubahan penugasan dan pembaruan akses");
} finally {
  await getDbPool().end();
  delete globalThis.__lumaposPgPool;
}
