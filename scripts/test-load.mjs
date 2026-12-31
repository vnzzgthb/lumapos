// Closed local exercise. No target URL, external database or real user credentials.
import assert from "node:assert/strict";
import { randomBytes, randomUUID, randomInt } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import pg from "pg";

// Ignore inherited PG defaults (including PGOPTIONS) from the operator shell.
for(const key of Object.keys(process.env)) if(key.startsWith("PG")) delete process.env[key];
const host = "127.0.0.1";
const secret = () => randomBytes(32).toString("hex");
const env = {PATH:process.env.PATH, TZ:"Asia/Jakarta", LANG:"C"};
const cli = (bin,args) => execFileSync(bin,args,{env,encoding:"utf8",timeout:60000});
const standalone = ".next/standalone";
const integration=process.argv[2]==="--integration";
const reliability=process.argv[2]==="--checkout";
const security=process.argv[2]==="--security";
const stress=process.argv[2]==="--stress";
const clerkCount=stress ? 20 : 16;
const renewal=process.argv[2]==="--renewal";
const billing=process.argv[2]==="--billing";
const qris=process.argv[2]==="--qris";
const commerce=process.argv[2]==="--commerce";
const register=process.argv[2]==="--register";
assert.equal(process.argv.length,integration || reliability || security || stress || register || commerce || billing || renewal || qris ? 3 : 2,"Uji lokal tidak menerima alamat target.");
assert.notEqual(process.getuid?.(),0,"Jalankan sebagai pengguna biasa pada mesin uji.");
assert.match(cli("initdb",["--version"]),/PostgreSQL\) 16\./);
if(stress) for(const tool of ["pg_dump","pg_restore"]) assert.match(cli(tool,["--version"]),/PostgreSQL\) 16\./);
const files = integration ? [] : readdirSync(standalone);
assert(integration || (files.includes("server.js") && !files.some(f=>/^\.env($|\.(?!example$))/.test(f))),
  "Siapkan build standalone bersih tanpa .env lokal.");
async function port() {
  const server = createServer().listen(0,host);
  await once(server,"listening");
  const n=server.address().port;
  await new Promise(resolve=>server.close(resolve));
  return n;
}

const dir=mkdtempSync(join(tmpdir(),"lumapos-load-"));
const data=join(dir,"data");
const cfg={...env, UPLOAD_DIR:join(dir,"uploads"), NODE_ENV:"production", HOSTNAME:host, NODE_OPTIONS:"--max-old-space-size=512",
  LUMAPOS_REQUIRE_RLS:"true", AUTH_SECRET:secret(), PLATFORM_ADMIN_PASSWORD:secret(),
  NEXT_PUBLIC_ENABLE_DEMO_PREVIEW:"false"};
let db, web, started=false, base;
const stop=new AbortController();
const cancel=()=>stop.abort();
process.once("SIGINT",cancel);
process.once("SIGTERM",cancel);

async function start() {
  const options={user:"lumapos",password:secret(),host,port:await port(),database:"postgres"};
  const passwordFile=join(dir,"pw");
  writeFileSync(passwordFile,options.password,{mode:0o600});
  cli("initdb",["-D",data,"-U",options.user,"--auth-host=scram-sha-256","--auth-local=scram-sha-256",
    "--pwfile="+passwordFile,"-E","UTF8","--locale=C"]);
  cli("pg_ctl",["-D",data,"-o",`-c unix_socket_directories= -h ${host} -p ${options.port} -c shared_buffers=96MB -c work_mem=4MB -c effective_cache_size=256MB -c max_connections=60`,
    "-l",join(dir,"server.log"),"-w","start"]);
  started=true;
  db=new pg.Client(options);
  await db.connect();
  const dbName="branch_test_"+randomInt(100000,999999);
  await db.query("CREATE DATABASE "+dbName);
  await db.end();
  db=new pg.Client({...options,database:dbName});
  await db.connect();
  const read=path=>readFileSync("db/"+path,"utf8");
  for(const name of readdirSync("db/init").filter(f=>f.endsWith(".sql")).sort()) {
    await db.query(read("init/"+name));
  }
  for(const [role,key] of [["lumapos_app","DATABASE_URL"],["lumapos_auth","AUTH_DATABASE_URL"],["lumapos_platform","PLATFORM_DATABASE_URL"]]){
    const pw=secret();
    await db.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${pw}'`);
    cfg[key]=`postgresql://${role}:${pw}@${host}:${options.port}/${dbName}`;
  }
  for(const name of ["auth-role","runtime-roles"]) await db.query(read("admin/"+name+".sql"));
  const roleCheck = await db.query(read("admin/readiness.sql"));
  assert.equal(roleCheck.find(r=>r.command==="SELECT").rows[0].isolated,true);
  if(integration){
    const fixtureEnv={...env, DATABASE_URL:`postgresql://lumapos:${options.password}@${host}:${options.port}/${dbName}`,
      TEST_APP_DATABASE_URL:cfg.DATABASE_URL, AUTH_DATABASE_URL:cfg.AUTH_DATABASE_URL};
    execFileSync(process.execPath,["scripts/test-outlet-scope.mjs"],{env:fixtureEnv,stdio:"inherit",timeout:180000});
    return;
  }
  if(security){
    cfg.AUTH_MFA_KEY=secret();
    cfg.PLATFORM_SECURITY_EMAIL="admin@example.invalid";
    cfg.BILLING_PUBLIC_URL="https://example.invalid";
    cfg.BILLING_RESEND_KEY=secret();
    cfg.BILLING_EMAIL_FROM="test@example.invalid";
    cfg.TEST_MAIL_FILE=join(dir,"mail");
    cfg.TEST_STATUS_FILE=join(dir,"test-snap");
    cfg.NODE_OPTIONS+=" --require ./scripts/mock-snap.cjs";
  }
  if(renewal){
    cfg.PLATFORM_SECURITY_EMAIL="pengelola@example.invalid";
    cfg.BILLING_MIDTRANS_MODE="sandbox";
    cfg.BILLING_MIDTRANS_MERCHANT_ID=secret();
    cfg.BILLING_MIDTRANS_SERVER_KEY="SB-"+secret();
    if(!process.env.LUMAPOS_TEST_LEGACY_KEYS) cfg.BILLING_MIDTRANS_SIGNATURE_SECRET_KEY=secret();
    cfg.BILLING_PUBLIC_URL="https://example.invalid";
    cfg.LUMAPOS_BILLING_WORKER="true";
    cfg.BILLING_RESEND_KEY=secret();
    cfg.BILLING_EMAIL_FROM="test@example.invalid";
    cfg.TEST_MAIL_FILE=join(dir,"mail");
    cfg.TEST_STATUS_FILE=join(dir,"test-snap");
    writeFileSync(cfg.TEST_STATUS_FILE,"pending");
    cfg.NODE_OPTIONS+=" --require ./scripts/mock-snap.cjs";
  }
  if(billing) {
    cfg.LUMAPOS_BILLING_WORKER="true";
    const u=await id("INSERT INTO app_users(email,full_name,password_hash) VALUES ('auto@owner.lumapos.local','Uji Otomatis',crypt($1,gen_salt('bf')))",[secret()]);
    await db.query("INSERT INTO businesses(name,owner_user_id) VALUES ('Uji Otomatis',$1)",[u]);
    await db.query(`INSERT INTO platform_owner_whitelist(user_id,email,expires_at,billing_enabled,billing_days,billing_amount)
      VALUES ($1,'auto@owner.lumapos.local',now()+interval '1 day',true,30,50000)`,[u]);
  }
  cfg.PORT=String(await port());
  base=`http://${host}:${cfg.PORT}`;
  web=spawn(process.execPath,[standalone+"/server.js"],{env:cfg,stdio:"ignore"});
  for(let i=0;i<60;i++){
    await wait(200);
    assert.equal(web.exitCode,null,"Server lokal berhenti");
    const res=await fetch(base+"/api/health",{signal:AbortSignal.timeout(2000),redirect:"error"}).catch(()=>null);
    if(res?.ok && (await res.json()).database==="connected") return;
  }
  throw Error("Kesehatan web lokal gagal");
}

const stats=new Map();
async function request(path,cookie="",body,label,expected=200) {
  const start=performance.now();
  // Several browser fixtures block the Node runner while Chromium exercises the server.
  // Avoid reusing an idle socket after those tests. Keep load/stress connections unchanged.
  const browser = process.env.LUMAPOS_CHROMIUM && (billing || renewal || security || commerce || qris);
  const response=await fetch(base+path,{method:body?"POST":"GET",headers:{cookie,origin:base,"Content-Type":"application/json",
    ...(browser ? {connection:"close"} : {})},
    body:body && JSON.stringify(body),redirect:"error",signal:AbortSignal.any([stop.signal,AbortSignal.timeout(15000)])});
  const result=await response.json();
  assert.equal(response.status,expected,`${path.split("?")[0]} HTTP ${response.status} ${result.error ?? ""}`);
  if(label) stats.get(label).push(performance.now()-start);
  if(path==="/api/auth/login"){
    const session=response.headers.getSetCookie().map(x=>x.split(";")[0]).join("; ");
    assert(session.includes("lumapos_session="));
    return session;
  }
  return result.data;
}

const id=async (sql,values)=>(await db.query(sql+" RETURNING id",values)).rows[0].id;
const owners=[],branches=[],clerks=[];
const catalogSize=200,initial=1000,price=5000,cost=1200;
async function seed(){
  for(let i=0;i<2;i++){
    const email="owner"+i+"@owner.lumapos.local", pw=secret();
    const u=await id("INSERT INTO app_users(email,full_name,password_hash) VALUES ($1,'Pemilik Uji',crypt($2,gen_salt('bf')))",[email,pw]);
    await db.query("INSERT INTO platform_owner_whitelist(user_id,email,max_outlets,max_staff,expires_at) VALUES ($1,$2,2,8,now()+interval '30 days')",[u,email]);
    const b=await id("INSERT INTO businesses(name,owner_user_id,id) VALUES ('Uji',$1,$2)",[u,randomUUID()]);
    const cookie=await request("/api/auth/login","",{identifier:email,secret:pw,loginKind:"owner"});
    owners.push({b,cookie,events:new Map()});
    for(let j=0;j<2;j++){
      const code="CB"+i+j;
      const o=await id("INSERT INTO outlets(business_id,code,name,id) VALUES ($1,$2,$2,$3)",[b,code,randomUUID()]);
      const drawer=await id("INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code) VALUES ($1,$2,'Laci','cash_drawer','1101')",[b,o]);
      const products=await db.query(`INSERT INTO products(business_id,sku,name,sell_price,track_inventory,outlet_overrides)
        SELECT $1, $2::text||'-'||n, $2::text||' Produk '||n,$3,true,jsonb_build_object('allowed_outlet_ids',jsonb_build_array($4::text))
        FROM generate_series(1,$5) n RETURNING id`,[b,code,price,o,catalogSize]);
      const product=products.rows[0].id;
      await db.query("INSERT INTO inventory_balances(business_id,outlet_id,product_id,qty_on_hand,avg_cost) VALUES ($1,$2,$3,$4,$5)",[b,o,product,initial,cost]);
      branches.push({b,o,drawer,product,code,owner:owners[i],sales:0});
    }
  }
  for(let n=0;n<clerkCount;n++){
    const branch=branches[n%4], {b,o}=branch;
    const email="kasir"+n+"@test.invalid", pin=String(randomInt(100000,1000000));
    const uid=await id("INSERT INTO app_users(email,full_name) VALUES ($1,'Kasir Uji')",[email]);
    await db.query("INSERT INTO staff_memberships(user_id,business_id,outlet_id,role,pin_hash) VALUES($1,$2,$3,'cashier',crypt($4,gen_salt('bf')))",[uid,b,o,pin]);
    const shift=await id("INSERT INTO cashier_shifts(business_id,outlet_id,cashier_id) VALUES($1,$2,$3)",[b,o,uid]);
    const cookie=await request("/api/auth/login","",{identifier:email,secret:pin,loginKind:"staff"});
    clerks.push({branch,shift,cookie});
  }
}

async function subscribe(owner) {
  const response=await fetch(base+"/api/events",{headers:{cookie:owner.cookie},redirect:"error",
    signal:AbortSignal.any([stop.signal,AbortSignal.timeout(180000)])});
  assert.equal(response.status,200);
  let buffer="";
  try{
    for await(const block of response.body.pipeThrough(new TextDecoderStream())){
      buffer+=block;
      const parts=buffer.split("\n\n");
      buffer=parts.pop();
      for(const frame of parts){
        if(!frame.startsWith("data: ")) continue;
        const e=JSON.parse(frame.slice(6));
        if(e.event==="connected") owner.connected=e.businessId===owner.b;
        if(e.event==="order_created"){
          assert.equal(e.business_id,owner.b);
          assert(!owner.events.has(e.order_id),"Notifikasi ganda");
          owner.events.set(e.order_id,performance.now());
        }
      }
    }
  } catch(err){if(!stop.signal.aborted) throw err;}
}

async function until(condition){
  for(let i=0;i<100;i++){
    if(await condition()) return;
    await wait(50,{},{signal:stop.signal});
  }
  throw Error("Batas tunggu notifikasi terlewati");
}

const sales=new Map();
function payload({branch,shift}){
  return {business_id:branch.b,outlet_id:branch.o,shift_id:shift,idempotency_key:randomUUID(),
    items:[{product_id:branch.product,qty:1}],payments:[{method:"cash",amount:price,financial_account_id:branch.drawer}]};
}
const checkout="/api/pos/checkout";
async function sell(c,replay=false){
  const body=payload(c);
  const start=performance.now();
  const submit=()=>request(checkout,c.cookie,body,replay?"retry":"checkout");
  const results=await Promise.all(replay?[submit(),submit()]:[submit()]);
  const sale=results[0];
  assert(sale.order_id && sale.invoice_number && !sales.has(sale.order_id));
  assert.equal(sale.net_amount,price);
  if(replay){
    assert.equal(results[1].order_id,sale.order_id);
    assert.equal(results.filter(r=>r.idempotent_replay).length,1);
  }
  c.branch.sales++;
  sales.set(sale.order_id,{start,owner:c.branch.owner});
}
async function catalog(c,label){
  const items=await request("/api/pos/catalog?outletId="+c.branch.o,c.cookie,null,label);
  assert.equal(items.length,catalogSize);
  assert(items.every(i=>i.sku.startsWith(c.branch.code+"-")));
  assert(!/"(cost|avg_cost|cost_price|gross_profit|last_purchase_cost|total_cogs)"\s*:/.test(JSON.stringify(items)));
}
async function dashboard(owner,label){
  const data=await request("/api/owner/overview",owner.cookie,null,label);
  assert(data.kpis && data.active_shifts.length===clerkCount/2);
  return Number(data.kpis.net_sales);
}

function percentile(values,p){
  assert(values.length>0);
  return Math.ceil([...values].sort((a,b)=>a-b)[Math.ceil(values.length*p/100)-1]);
}
async function round(count,iterations=12,bursts=false){
  stats.clear();
  for(const name of ["catalog","checkout","dashboard",...(bursts?["retry"]:[])]) stats.set(name,[]);
  const start=performance.now();
  const workers=clerks.slice(0,count).map(async c=>{
    for(let j=0;j<iterations;j++){
      await catalog(c,"catalog");
      await sell(c,bursts && j%4===0);
    }
  });
  const readers=owners.map(async owner=>{
    for(let j=0;j<iterations;j++) await dashboard(owner,"dashboard");
  });
  await Promise.all([...workers,...readers]);
  const elapsed=(performance.now()-start)/1000;
  console.log(count,"kasir + 2 pemilik", (count*iterations/elapsed).toFixed(1),"nota/detik");
  for(const [name,times] of stats) {
    const pairs=bursts ? count*Math.ceil(iterations/4) : 0;
    const expected={catalog:iterations*count,checkout:iterations*count-pairs,dashboard:iterations*2,retry:pairs*2};
    assert.equal(times.length,expected[name]);
    console.log(name,times.length,"p50/p95/p99 ms",...[50,95,99].map(p=>percentile(times,p)));
  }
}

async function reconcile(expectedSales,source=db){
  for(const {b,o,product,drawer,sales:n} of branches){
    const {rows:[r]}=await source.query(`SELECT
      count(*)::int AS orders,count(distinct invoice_number)::int AS invoices,
      sum(net_amount)::int AS total,
      (SELECT qty_on_hand FROM inventory_balances WHERE outlet_id=$1 AND product_id=$2)::int AS stock,
      (SELECT current_balance FROM financial_accounts WHERE id=$3)::int AS balance,
      (SELECT sum(gross_profit) FROM order_financial_metrics WHERE outlet_id=$1)::int AS profit
      FROM orders WHERE outlet_id=$1 AND business_id=$4 AND status='completed'`,[o,product,drawer,b]);
    assert.deepEqual(r,{orders:n,invoices:n,total:n*price,stock:initial-n,balance:n*price,profit:n*(price-cost)});
  }
  const invalid=await source.query(`SELECT count(*)::int AS n FROM orders o WHERE
    (SELECT count(*) FROM order_payments p WHERE p.order_id=o.id AND p.amount=o.net_amount)<>1 OR
    (SELECT count(*) FROM journal_entries j WHERE j.reference_id=o.id AND j.reference_type='pos_order')<>1 OR
    NOT EXISTS (SELECT 1 FROM journal_entries j JOIN journal_lines l ON l.journal_entry_id=j.id
       WHERE j.reference_id=o.id AND j.reference_type='pos_order'
       GROUP BY j.id HAVING sum(l.debit)=sum(l.credit) AND sum(l.debit)>0)`);
  assert.equal(invalid.rows[0].n,0);
  const ledger = await source.query(readFileSync("db/admin/ledger-review.sql","utf8"));
  const review = ledger.find(r=>r.command==="SELECT").rows[0];
  assert.deepEqual(Object.values(review).map(Number), [0,0,0,0,0]);
  const commercial=await source.query(readFileSync("db/admin/launch-review.sql","utf8"));
  assert.deepEqual(commercial.find(r=>r.command==="SELECT").rows[0],
    {signup_open:false,plans:"0",gaps:"0",issues:"0",mismatch:"0",overdue:"0",simulated:"0",unresolved:"0"});
  assert.equal(sales.size,expectedSales);
  assert.equal((await source.query("SELECT count(*)::int AS n FROM order_payments")).rows[0].n,sales.size);
  if(source!==db) return;
  for(const owner of owners){
    const n=branches.filter(b=>b.owner===owner).reduce((a,b)=>a+b.sales,0);
    assert.equal(await dashboard(owner),n*price);
    const {integrity}=await request("/api/owner/accounting?view=summary&integrity=1",owner.cookie);
    assert.deepEqual({...integrity,profit:Number(integrity.profit)},{
      sales:n,saleIssues:0,example:null,missingMoves:0,stockIssues:0,
      cashIssues:0,unallocated:0,journalIssues:0,profit:n*(price-cost),
    });
    await until(()=>owner.events.size>=n);
    assert.equal(owner.events.size,n);
  }
  const times=Array.from(sales,([id,{start,owner}])=>owner.events.get(id)-start);
  assert(times.every(t=>Number.isFinite(t)&&t>=0));
  console.log("Checkout → SSE p95/max ms",percentile(times,95),percentile(times,100));
  console.log("Rekonsiliasi lulus",sales.size,"nota,",sales.size*price,"IDR");
  return Math.max(...times);
}

// Both databases are created inside this run's private, disposable loopback cluster.
async function restoreStressSnapshot(){
  const {user,password,database,port:serverPort}=db;
  assert.match(database,/^branch_test_[0-9]+$/);
  assert.equal(db.host,host);
  const scratch=database+"_restore";
  const archive=join(dir,"stress.dump");
  const run=(command,args)=>execFileSync(command,args,{
    env:{...env,PGHOST:host,PGPORT:String(serverPort),PGUSER:user,PGPASSWORD:password},
    timeout:90000,stdio:["ignore","ignore","pipe"],
  });
  run("pg_dump",["-Fc","--no-acl","--no-owner","-f",archive,database]);
  await db.query("CREATE DATABASE "+scratch);
  run("pg_restore",["--exit-on-error","--single-transaction","--no-acl","--no-owner","-d",scratch,archive]);
  const restored=new pg.Client({host,user,password,port:serverPort,database:scratch});
  await restored.connect();
  try{
    // Simulate an overly broad default grant on the restored copy only.
    const privateTables = ["platform_tickets", "platform_promo_preferences", "platform_campaigns", "platform_email_jobs"];
    for (const table of privateTables) await restored.query("GRANT SELECT ON public." + table + " TO PUBLIC");
    for(const script of ["restore-access","auth-role","runtime-roles"]){
      await restored.query(readFileSync("db/admin/"+script+".sql","utf8"));
      if(script==="restore-access"){
        for (const table of privateTables) {
          const grants=await restored.query("SELECT has_table_privilege('lumapos_auth',$1::text,'SELECT') AS exposed",["public."+table]);
          assert.equal(grants.rows[0].exposed,false,table);
        }
      }
    }
    assert.equal((await restored.query("SELECT 1 FROM active_sessions WHERE NOT is_revoked")).rowCount,0);
    const review=await restored.query(readFileSync("db/admin/release-review.sql","utf8"));
    assert.deepEqual(review.find(r=>r.command==="SELECT").rows[0],
      {rls:true,grants_ok:true,worker_recent:false,billing_ok:true});
    await reconcile(1297,restored);
    const orderIds=await restored.query("SELECT id FROM orders");
    assert.deepEqual(new Set(orderIds.rows.map(row=>row.id)),new Set(sales.keys()));
    console.log("OK Pemulihan PostgreSQL, sesi dicabut, RLS aktif dan 1297 nota identik");
  } finally {await restored.end();}
}

async function exercise(){
  await seed();
  for(const owner of owners) subscribe(owner).catch(err=>{console.error(err.message);cancel();});
  await until(()=>owners.every(o=>o.connected));
  await until(async()=> (await db.query(
    "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND usename='lumapos_app' AND state='idle' AND query='LISTEN lumapos_events'"
  )).rowCount===1);
  await catalog(clerks[0]);
  await dashboard(owners[0]);
  await request("/api/owner/overview",clerks[0].cookie,null,null,403);
  await request(checkout,clerks[0].cookie,{...payload(clerks[0]),outlet_id:branches[1].o},null,403);
  stats.set("retry",[]);
  await sell(clerks[0],true);
  if(stress){
    await round(4);
    await round(20,60,true);
    await round(4);
  } else {
    for(const count of [1,4,8,16]) await round(count);
  }
  const maxLatency=await reconcile(stress ? 1297 : 349);
  if(stress) await restoreStressSnapshot();
  assert(maxLatency<500,"Target lokal 500 ms terlampaui");
}

// Browser tests share the disposable server and isolated database with the load suite.
async function registerTest() {
  const email="register@test.invalid", pw=secret();
  const u=await id("INSERT INTO app_users(email,full_name,password_hash) VALUES ($1,'Uji Kasir',crypt($2,gen_salt('bf')))",[email,pw]);
  await db.query("INSERT INTO platform_owner_whitelist(user_id,email,max_outlets,max_staff,expires_at) VALUES ($1,$2,2,8,now()+interval '30 days')",[u,email]);
  const login=()=>request("/api/auth/login","",{identifier:email,secret:pw,loginKind:"owner"});
  const {businessId:b,outletId:o}=await request("/api/onboarding",await login(),{
    businessName:"Uji perangkat",businessType:"retail",taxEntityType:"individual",costingMethod:"moving_average",
    outletName:"Cabang A",outletCode:"CAB1",taxRate:"0",initialCash:"100000",initialBank:"0",
  },null,201);
  const cookie=await login();
  const {id:product}=await request("/api/owner/products",cookie,{
    sku:"R01",barcode:"89900011",name:"Roti uji",productType:"single",sellPrice:20000,trackInventory:true,
    stockQty:10,directHpp:8000,categoryName:"Roti",outletId:o,outletOverrides:{allowed_outlet_ids:[o]},
  },null,201);
  await db.query("INSERT INTO cashier_shifts(business_id,outlet_id,cashier_id,opening_cash) VALUES($1,$2,$3,100000)",[b,o,u]);
  execFileSync("python3",["scripts/test-register.py"],{
    input:JSON.stringify({base,cookie}),stdio:["pipe","inherit","inherit"],timeout:150000,
  });
  const {rows}=await db.query(`SELECT
    (SELECT count(*)::int FROM orders WHERE business_id=$1) AS receipts,
    (SELECT current_balance::int FROM financial_accounts WHERE business_id=$1 AND coa_code='1101') AS cash,
    (SELECT qty_on_hand::int FROM inventory_balances WHERE product_id=$2) AS stock,
    (SELECT sum(debit-credit)::int FROM journal_lines WHERE business_id=$1 AND account_code='1201') AS inventory`,[b,product]);
  assert.deepEqual(rows[0],{receipts:4,cash:180000,stock:6,inventory:48000});
  console.log("OK 4 nota unik, kas Rp180.000, sisa 6 unit dan jurnal Rp48.000");
}

try {
  await start();
  if(renewal){
    await seed();
    const {testRenewal}=await import("./test-renewal.mjs");
    await testRenewal({base,db,cfg,request,owners,clerks});
  } else if(reliability) {
    await seed();
    const {testCheckout}=await import("./test-checkout.mjs");
    await testCheckout({base,db,request,clerks,payload,price,initial,until});
  } else if(security) {
    await seed();
    const {testSecurity}=await import("./test-security.mjs");
    await testSecurity({base,db,request,branches,clerks,until});
    const {testAccounts}=await import("./test-accounts.mjs");
    await testAccounts({base,db,cfg,request,owners,clerks,until});
  } else if(billing) {
    await seed();
    const {testBilling}=await import("./test-billing.mjs");
    await testBilling({base,db,cfg,request,branches,clerks});
  } else if(qris) {
    await db.query(readFileSync("db/init/26-register-controls.sql","utf8"));
    await seed();
    const {b,o,owner,product}=branches[0];
    await db.query(readFileSync("db/init/24-native-qris.sql","utf8"));
    await db.query(readFileSync("db/init/25-qris-mdr.sql","utf8"));
    const account=await id(`INSERT INTO financial_accounts
      (business_id,outlet_id,name,account_type,coa_code,mdr_rate_pct,mdr_min_amount)
      VALUES($1,$2,'QR Toko','qris_settlement','1104',0.7,0)`,[b,o]);
    const bank=await id(`INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code)
      VALUES($1,$2,'Bank Uji','bank','1103')`,[b,o]);
    execFileSync("python3",["scripts/test-native-qris.py"],{
      stdio:["pipe","inherit","inherit"],timeout:120000,
      input:JSON.stringify({base,owner:owner.cookie,cashier:clerks[0].cookie,outlet:o,account,bank,second:branches[1].o})
    });
    const {rows}=await db.query(`SELECT net_amount::int,payment_surcharge_amount::int,
        p.method,p.amount::int,p.mdr_fee_amount::int,p.net_settlement_amount::int,p.financial_account_id,
        (SELECT qty_on_hand::int FROM inventory_balances WHERE product_id=$1) stock
      FROM orders o JOIN order_payments p ON o.id=p.order_id`,[product]);
    assert.deepEqual(rows,[{net_amount:5000,payment_surcharge_amount:0,method:"qris",amount:5000,
      mdr_fee_amount:50,net_settlement_amount:4950,financial_account_id:account,stock:initial-1}]);
    assert.equal((await db.query("SELECT count(*)::int n FROM audit_logs WHERE action IN ('QRIS_ACTIVATE','QRIS_DISABLE')")).rows[0].n,2);
    assert.equal((await db.query("SELECT count(*)::int n FROM audit_logs WHERE action='QRIS_MDR_OVERRIDE'")).rows[0].n,1);
    assert.equal((await db.query("SELECT count(*)::int n FROM audit_logs WHERE action='QRIS_MDR_PERMISSION'")).rows[0].n,1);
    const balances=await db.query("SELECT current_balance::int AS balance FROM financial_accounts WHERE id IN ($1,$2) ORDER BY coa_code",[bank,account]);
    assert.deepEqual(balances.rows,[{balance:4950},{balance:0}]);
    const {integrity}=await request("/api/owner/accounting?view=summary&integrity=1",owner.cookie);
    assert.deepEqual([integrity.sales,integrity.saleIssues,integrity.cashIssues,Number(integrity.profit)],
      [1,0,0,price-cost-50]);
    console.log("OK Satu nota, pembayaran Rp5.000, MDR toko Rp50, settlement Rp4.950, stok dan audit sesuai");
  } else if(commerce) {
    await seed();
    const {testCommerce}=await import("./test-commerce.mjs");
    await testCommerce({base,db,cfg,request,id,clerks,branches,payload,price,initial});
  } else if(register) await registerTest();
  else if(!integration) await exercise();
} finally {
  cancel();
  if(web && web.exitCode===null && !web.signalCode){
    web.kill();
    await Promise.race([once(web,"exit"),wait(2500,undefined,{ref:false})]);
    if(web.exitCode===null) web.kill("SIGKILL");
  }
  await db?.end();
  if(started) cli("pg_ctl",["-D",data,"-m","fast","-w","stop"]);
  rmSync(dir,{recursive:true,force:true});
}
