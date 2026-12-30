import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// Run the real synchronization code with a small in-memory Dexie adapter.
function fixture(rows, checkoutPos) {
  const collection = (items) => ({
    toArray: async () => structuredClone(items),
    filter: (predicate) => collection(items.filter(predicate)),
    modify: async (fields) => { items.forEach((row) => Object.assign(row, fields)); return items.length; },
    delete: async () => items.forEach((row) => rows.splice(rows.indexOf(row), 1)),
  });
  const offlineOrders = {
    where: (field) => ({ equals: (value) => collection(rows.filter((row) => row[field] === value)) }),
    update: async (key, fields) => Object.assign(rows.find((r) => r.idempotency_key === key), fields),
  };
  const modules = {
    "@/lib/api/client": { lumaposApi: { checkoutPos } },
    "@/lib/offline/dexieDb": { offlineDb: { offlineOrders } },
  };
  const source = readFileSync(new URL("../src/lib/offline/syncEngine.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const api = {};
  new Function("exports", "require", "window", "navigator", "CustomEvent", js)(
    api, (id) => modules[id], { dispatchEvent() {} }, { onLine: true }, class {}
  );
  return api;
}
const scope = { businessId: "shop", outletId: "A", userId: "one" };
const row = (key, fields = {}) => ({
  idempotency_key: key, local_created_at: key, business_id: "shop", outlet_id: "A",
  cashier_id: "one", shift_id: "shift", retry_count: 0, sync_status: "pending", ...fields,
  payload: { business_id: "shop", outlet_id: "A", shift_id: "shift", payments: [{method:"cash"}], ...fields.payload },
});

test("Antrean FIFO hanya memulihkan dan mengirim pesanan sesuai penugasan", async () => {
  const outside = [row("c", { outlet_id: "B" }), row("d", { cashier_id: "two" }),
    row("e", { business_id: "other", sync_status: "syncing" })];
  const rows = [row("b"), row("a", { sync_status: "syncing" }), ...structuredClone(outside)];
  const sent = [];
  const api = fixture(rows, async (p) => { sent.push(p.idempotency_key); return { order_id: p.idempotency_key, invoice_number: "INV" }; });
  assert.equal((await api.getOfflineQueueCounts(null)).pending, 0);
  assert.equal((await api.syncOfflineOrdersQueue(scope)).synced, 2);
  assert.deepEqual(sent, ["a", "b"]);
  assert.deepEqual(rows.slice(2), outside);
});

test("Daftar, hapus dan coba ulang konflik tetap di cabang dan kasir aktif", async () => {
  const rows = [row("a"), row("b", { outlet_id: "B" }), row("c", { cashier_id: "two" })];
  rows.forEach((r) => { r.sync_status = "conflict"; });
  const sent = [];
  const api = fixture(rows, async (p) => { sent.push(p.idempotency_key); return { order_id: p.idempotency_key, invoice_number: "INV" }; });
  assert.deepEqual((await api.listConflictOfflineOrders(scope)).map(r => r.idempotency_key), ["a"]);
  await api.dismissConflictOfflineOrder(scope, "b");
  await api.dismissConflictOfflineOrder(scope, "c");
  await api.retryConflictOfflineOrders(scope);
  assert.deepEqual(sent, ["a"]);
  assert.deepEqual(rows.map(r => r.sync_status), ["synced", "conflict", "conflict"]);
});

test("Tutup shift hanya menunggu transaksi lokal shift, usaha, cabang dan kasir terkait", async () => {
  const rows = [
    row("a", { shift_id: "now" }),
    row("b", { shift_id: "now", sync_status: "syncing" }),
    row("c", { shift_id: "now", sync_status: "conflict", cashier_id: undefined }),
    row("d", { shift_id: "now", sync_status: "synced" }),
    row("e", { shift_id: "old" }),
    row("f", { shift_id: "now", outlet_id: "B" }),
    row("g", { shift_id: "now", cashier_id: "two" }),
    row("h", { shift_id: "now", business_id: "other" }),
  ];
  const api = fixture(rows);
  assert.deepEqual(await api.getOfflineQueueCounts(scope), { pending: 3, conflicts: 1 });
  assert.deepEqual(await api.getOfflineQueueCounts(scope, "now"), { pending: 2, conflicts: 1 });
  for (const order of rows.slice(0, 3)) order.sync_status = "synced";
  assert.deepEqual(await api.getOfflineQueueCounts(scope, "now"), { pending: 0, conflicts: 0 });
});

test("Gangguan sementara tidak menghabiskan jatah konflik dan menjaga FIFO", async () => {
  for (const status of [401, 423, 429, 502, 503]) {
    const rows = [row("a", {retry_count: 2}), row("b")];
    const calls = [];
    const api = fixture(rows, async (p) => {
      calls.push(p.idempotency_key);
      throw Object.assign(new Error("transient"), { status });
    });
    const result = await api.syncOfflineOrdersQueue(scope);
    assert.deepEqual(calls, ["a"]);
    assert.equal(result.remaining, 2);
    assert.equal(rows[0].retry_count, 2);
  }
});

test("Tanpa bukti nota server, antrean tidak boleh dianggap terkirim", async () => {
  const rows = [row("a")];
  const api = fixture(rows, async () => null);
  const result = await api.syncOfflineOrdersQueue(scope);
  assert.equal(result.synced, 0);
  assert.equal(rows[0].sync_status, "pending");
});

test("Data penolakan tersimpan, coba ulang memakai kunci dan nominal yang sama", async () => {
  const rows = [row("a", { net_amount: 5000, shift_id: "shift", payload: {items: [1]} })];
  let attempt = 0;
  const api = fixture(rows, async (p) => {
    assert.equal(p.idempotency_key, "a");
    assert.equal(p.offline_check.net_amount, 5000);
    assert.equal(p.offline_check.cashier_id, "one");
    if (!attempt++) throw Object.assign(new Error("Harga berubah"), { status: 400 });
    return {invoice_number:"INV-A", order_id:"order-a"};
  });
  assert.equal((await api.syncOfflineOrdersQueue(scope)).conflicts, 1);
  assert.equal(rows[0].last_error,"Harga berubah");
  assert.equal((await api.retryConflictOfflineOrders(scope)).synced, 1);
  assert.equal(rows[0].server_invoice,"INV-A");
  assert.deepEqual(rows[0].payload, {});
});

test("Kirim serentak hanya menghasilkan satu checkout", async () => {
  const calls = [];
  const api = fixture([row("a")], async (p) => {
    calls.push(p.idempotency_key);
    return {invoice_number:"INV-A", order_id:"order-a"};
  });
  await Promise.all([api.syncOfflineOrdersQueue(scope), api.syncOfflineOrdersQueue(scope)]);
  assert.deepEqual(calls, ["a"]);
});

test("Tab ditutup saat menunggu server: tunggu tenggat, lalu hanya verifikasi nota", async () => {
  const rows = [row("a",{sync_status:"confirming",confirm_after: Date.now()+45000}),row("b")];
  const sent = [];
  const api = fixture(rows,async p => {
    sent.push([p.idempotency_key,p.offline_check.verify_only]);
    return {order_id:"ok",invoice_number:"INV"};
  });
  assert.equal((await api.syncOfflineOrdersQueue(scope)).remaining,2);
  assert.deepEqual(sent,[]);
  rows[0].confirm_after=Date.now()-1;
  await api.syncOfflineOrdersQueue(scope);
  assert.deepEqual(sent,[["a",true],["b",false]]);
});

test("Kasir bisa mengulang satu konflik tanpa mengirim konflik lainnya", async () => {
  const rows = ["a","b"].map(k=>row(k,{sync_status:"conflict"}));
  const sent = [];
  const api = fixture(rows,async p => {
    sent.push(p.idempotency_key);
    return {order_id:"ok",invoice_number:"INV"};
  });
  await api.retryConflictOfflineOrders(scope,"b");
  assert.deepEqual(sent,["b"]);
  assert.equal(rows[0].sync_status,"conflict");
});

test("Nota yang sudah dibatalkan tidak muncul sebagai penjualan berhasil", async () => {
  const rows=[row("a")];
  const api=fixture(rows,async()=>({order_id:"ok",invoice_number:"INV",status:"voided"}));
  assert.equal((await api.syncOfflineOrdersQueue(scope)).conflicts,1);
  assert.equal(rows[0].sync_status,"conflict");
});

test("Riwayat lokal memetakan referensi sementara tanpa menyertakan isi pembayaran",async()=>{
  const rows=[row("c",{cashier_id:"two"}),row("b",{sync_status:"synced",server_invoice:"INV-2"}),
    row("a",{payload:{secret:"private"}}),row("d",{outlet_id:"B"})];
  const api=fixture(rows);
  const log=await api.listLocalReceipts(scope);
  assert.deepEqual(log.map(r=>r.idempotency_key),["a","b"]);
  assert.equal(log[1].server_invoice,"INV-2");
  assert.ok(log.every(r=>!("payload" in r)));
});

test("Tanpa Web Locks, kegagalan tab lama tidak mengembalikan nota terkonfirmasi ke antrean", async () => {
  const rows=[row("a")];
  let fail;
  let signal;
  const entered=new Promise(resolve=>{signal=resolve;});
  const first=fixture(rows,async()=>{signal();return new Promise((_,reject)=>{fail=reject;});});
  const second=fixture(rows,async()=>({order_id:"o",invoice_number:"INV-OK"}));
  const old=first.syncOfflineOrdersQueue(scope);
  await entered;
  assert.equal((await second.syncOfflineOrdersQueue(scope)).synced, 0);
  assert.equal(rows[0].sync_status, "syncing");
  rows[0].sync_until=Date.now()-1;
  await second.syncOfflineOrdersQueue(scope);
  fail(new TypeError("Koneksi putus"));
  await old;
  assert.equal(rows[0].sync_status,"synced");
  assert.equal(rows[0].server_invoice,"INV-OK");
  assert.deepEqual(rows[0].payload,{});
});

test("PWA menyajikan halaman pemulihan publik saat gerbang kasir gagal, melewati API dan POST",async()=>{
  const handlers={};
  const origin="https://local.invalid";
  const self={location:{origin},addEventListener:(name,fn)=>{handlers[name]=fn;}};
  const fallback={status:200};
  const caches={match:async url=>{assert.equal(url,"/offline.html");return fallback;}};
  let status=503;
  new Function("self","caches","fetch",readFileSync("public/sw.js","utf8"))(
    self,caches,async()=>({status}));
  function visit(path,method="GET",mode="navigate"){
    let response;
    handlers.fetch({request:{mode,method,url:origin+path},respondWith(value){response=value;}});
    return response;
  }
  assert.equal(await visit("/pos"),fallback);
  assert.equal(visit("/api/pos/checkout"),undefined);
  assert.equal(visit("/pos","POST"),undefined);
  assert.equal(visit("/pos","GET","cors"),undefined);
  assert.equal((await visit("/owner")).status,503);
  status=401;
  assert.equal((await visit("/pos")).status,401);
});

test("Respons lama tidak menimpa konflik pemulihan setelah sewa habis",async()=>{
  const rows=[row("a")];
  let resolve;
  const first=fixture(rows,()=>new Promise(done=>{resolve=done;}));
  const pending=first.syncOfflineOrdersQueue(scope);
  await new Promise(done=>setImmediate(done));
  rows[0].sync_until=Date.now()-1;
  const second=fixture(rows,async()=>{throw new Error("Periksa stok");});
  assert.equal((await second.syncOfflineOrdersQueue(scope)).conflicts,1);
  resolve({order_id:"late",invoice_number:"INV"});
  assert.equal((await pending).synced,0);
  assert.equal(rows[0].last_error,"Periksa stok");
  assert.ok(rows[0].payload.payments);
});

test("Jangan kirim nota tanpa kasir, salah cabang atau salah shift",async()=>{
  const rows=[row("a",{cashier_id:undefined}),row("b",{payload:{outlet_id:"B"}}),
    row("c",{payload:{shift_id:"wrong"}})];
  let sent=0;
  const api=fixture(rows,async()=>{sent++;});
  assert.equal((await api.syncOfflineOrdersQueue(scope)).conflicts,3);
  assert.equal((await api.listConflictOfflineOrders(scope)).length,2);
  await api.retryConflictOfflineOrders(scope);
  assert.equal(sent,0);
  assert.equal(rows[0].sync_status,"pending");
});

test("Pemulihan QRIS, transfer dan split hanya mengecek nota walau penanda lama hilang",async()=>{
  const rows=[["qris"],["bank_transfer"],["cash","kasbon"],["kasbon"]].map((methods,i)=>
    row(String(i),{payload:{payments:methods.map(method=>({method}))}}));
  const flags=[];
  const api=fixture(rows,async p=>{
    flags.push(p.offline_check.verify_only);
    return {order_id:"ok",invoice_number:"INV"};
  });
  assert.equal((await api.syncOfflineOrdersQueue(scope)).synced,4);
  assert.deepEqual(flags,[true,true,true,false]);
  assert.ok((await api.listLocalReceipts(scope)).every(r=>r.synced_at));
});
