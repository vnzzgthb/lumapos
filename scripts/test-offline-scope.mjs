import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// Run the real synchronization code with a small in-memory Dexie adapter.
function fixture(rows, checkoutPos) {
  const collection = (items) => ({
    toArray: async () => [...items],
    filter: (predicate) => collection(items.filter(predicate)),
    modify: async (fields) => items.forEach((row) => Object.assign(row, fields)),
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
  cashier_id: "one", payload: {}, retry_count: 0, sync_status: "pending", ...fields,
});

test("Antrean FIFO hanya memulihkan dan mengirim pesanan sesuai penugasan", async () => {
  const outside = [row("c", { outlet_id: "B" }), row("d", { cashier_id: "two" }),
    row("e", { business_id: "other", sync_status: "syncing" })];
  const rows = [row("b"), row("a", { sync_status: "syncing" }), ...structuredClone(outside)];
  const sent = [];
  const api = fixture(rows, async (p) => sent.push(p.idempotency_key));
  assert.equal((await api.getOfflineQueueCounts(null)).pending, 0);
  assert.equal((await api.syncOfflineOrdersQueue(scope)).synced, 2);
  assert.deepEqual(sent, ["a", "b"]);
  assert.deepEqual(rows.slice(2), outside);
});

test("Daftar, hapus dan coba ulang konflik tetap di cabang dan kasir aktif", async () => {
  const rows = [row("a"), row("b", { outlet_id: "B" }), row("c", { cashier_id: "two" })];
  rows.forEach((r) => { r.sync_status = "conflict"; });
  const sent = [];
  const api = fixture(rows, async (p) => sent.push(p.idempotency_key));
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
