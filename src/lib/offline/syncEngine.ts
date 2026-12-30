import { lumaposApi } from "@/lib/api/client";
import { offlineDb, type OfflineOrderRecord } from "@/lib/offline/dexieDb";

export type QueueScope = { businessId: string; outletId: string; userId: string };

function scopedOrders(scope: QueueScope) {
  return offlineDb.offlineOrders.where("business_id").equals(scope.businessId)
    .filter((row) => row.outlet_id === scope.outletId &&
      (!row.cashier_id || row.cashier_id === scope.userId));
}

type SyncResult = { synced: number; remaining: number; conflicts: number };
const inFlight = new Map<string, Promise<SyncResult>>();

export function isTransportFailure(error: unknown) {
  const status = (error as { status?: number })?.status;
  return error instanceof TypeError || (error instanceof Error && error.name === "AbortError")
    || status === 408 || status === 429 || (status !== undefined && status >= 500);
}

export const OFFLINE_SYNC_EVENT = "lumapos:offline-sync-updated";

export function emitOfflineSyncUpdate() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFLINE_SYNC_EVENT));
    // Notify other tabs without putting any order data in localStorage.
    try { window.localStorage.setItem(OFFLINE_SYNC_EVENT, String(Date.now())); } catch { /* private mode */ }
  }
}

export async function getOfflineQueueCounts(scope: QueueScope | null, shiftId?: string): Promise<{
  pending: number;
  conflicts: number;
}> {
  if (typeof window === "undefined" || !scope) return { pending: 0, conflicts: 0 };
  const rows = await scopedOrders(scope)
    .filter((r) => r.sync_status !== "synced" && (shiftId === undefined || r.shift_id === shiftId))
    .toArray();
  let pending = 0;
  let conflicts = 0;
  for (const r of rows) {
    if (!r.cashier_id) conflicts += 1;
    else if (r.sync_status === "confirming" || r.sync_status === "pending" || r.sync_status === "syncing") pending += 1;
    else if (r.sync_status === "conflict") conflicts += 1;
  }
  return { pending, conflicts };
}

export async function listConflictOfflineOrders(
  scope: QueueScope | null
): Promise<OfflineOrderRecord[]> {
  if (typeof window === "undefined") return [];
  const rows = scope ? await scopedOrders(scope).toArray() : [];
  return rows
    .filter((r) => r.cashier_id === scope?.userId && r.sync_status === "conflict")
    .sort((a, b) => a.local_created_at.localeCompare(b.local_created_at));
}

export async function retryConflictOfflineOrders(scope: QueueScope | null, key?: string): Promise<{
  synced: number;
  remaining: number;
  conflicts: number;
}> {
  if (typeof window === "undefined" || !scope) {
    return { synced: 0, remaining: 0, conflicts: 0 };
  }
  await scopedOrders(scope)
    .filter((r) => r.cashier_id === scope.userId && r.sync_status === "conflict" && (key === undefined || key === r.idempotency_key))
    .modify({ sync_status: "pending", retry_count: 0 });
  emitOfflineSyncUpdate();
  return syncOfflineOrdersQueue(scope);
}

export async function dismissConflictOfflineOrder(scope: QueueScope | null, idempotencyKey: string): Promise<void> {
  if (typeof window === "undefined") return;
  if (!scope) return;
  await scopedOrders(scope).filter((r) => r.cashier_id === scope.userId && r.idempotency_key === idempotencyKey && r.sync_status === "conflict").delete();
  emitOfflineSyncUpdate();
}

// PostgreSQL also serializes each idempotency key if Web Locks are unavailable.
export async function syncOfflineOrdersQueue(scope: QueueScope | null): Promise<SyncResult> {
  if (typeof window === "undefined" || !scope) return { synced: 0, remaining: 0, conflicts: 0 };
  const key = `lumapos:checkout:${scope.businessId}:${scope.outletId}`;
  const task = `${key}:${scope.userId}`;
  const current = inFlight.get(task);
  if (current) return current;
  const run = () => flush(scope);
  const pending = navigator.locks ? Promise.resolve(navigator.locks.request(key, run)) : run();
  inFlight.set(task, pending);
  try {
    return await pending;
  } finally {
    inFlight.delete(task);
  }
}

// A browser can suspend or kill a tab at any await. Persist a bounded lease in IndexedDB.
const leaseMs = 45000;
function waiting(deadline?: number) {
  const left = (deadline ?? 0) - Date.now();
  return left > 0 && left <= leaseMs;
}

async function flush(scope: QueueScope): Promise<SyncResult> {
  let synced = 0;
  // A previous tab may have closed while waiting for the server.
  const queue = await scopedOrders(scope)
    .filter(r => r.cashier_id === scope.userId)
    .filter((r) => r.sync_status === "confirming" || r.sync_status === "pending" || r.sync_status === "syncing")
    .toArray();
  queue.sort((a, b) => a.local_created_at.localeCompare(b.local_created_at));

  for (const record of queue) {
    if (!navigator.onLine) break;
    const key = record.idempotency_key;
    // Another tab may still be receiving the original HTTP response.
    const confirming = record.sync_status === "confirming";
    if ((confirming && waiting(record.confirm_after)) ||
        (record.sync_status === "syncing" && waiting(record.sync_until))) break;
    const { payments, business_id, outlet_id, shift_id } = record.payload ?? {};
    const offlineEligible = Array.isArray(payments) && payments.length === 1 &&
      ["cash", "kasbon"].includes(payments[0]?.method);
    const verifyOnly = confirming || record.verify_only === true || !offlineEligible;
    const owner = crypto.getRandomValues(new Uint32Array(4)).join("-");
    const byKey = () => offlineDb.offlineOrders.where("idempotency_key").equals(key);
    // Compare and claim in a single Dexie write transaction, even without Web Locks.
    const claimed = await byKey().filter(r => r.business_id === scope.businessId &&
      r.outlet_id === scope.outletId && r.cashier_id === scope.userId &&
      r.sync_status === record.sync_status && r.sync_owner === record.sync_owner &&
      r.verify_only === record.verify_only && !waiting(r.sync_until))
      .modify({ sync_status: "syncing", verify_only: verifyOnly, sync_owner: owner,
        sync_until: Date.now() + leaseMs, last_error: undefined });
    if (!claimed) break; // Another tab changed the FIFO head. Re-read before advancing.
    const owned = () => byKey().filter(r => r.sync_status === "syncing" && r.sync_owner === owner);
    const release = { sync_owner: undefined, sync_until: undefined };
    let receipt;
    try {
      if (business_id !== scope.businessId || outlet_id !== scope.outletId || shift_id !== record.shift_id) {
        throw new Error("Data usaha, cabang atau shift tidak cocok. Periksa nota bersama pemilik.");
      }
      receipt = await lumaposApi.checkoutPos({
        ...record.payload,
        idempotency_key: key,
        is_offline_synced: true,
        local_created_at: record.local_created_at,
        offline_check: {
          cashier_id: scope.userId,
          net_amount: record.net_amount,
          verify_only: verifyOnly,
        },
      });
      if (!receipt?.invoice_number || !receipt.order_id) throw new TypeError("Nota belum diterima.");
      if (receipt.status && receipt.status !== "completed") {
        throw Object.assign(new Error("Nota dibatalkan atau direfund. Periksa riwayat sebelum melanjutkan."), { status: 409 });
      }
    } catch (err) {
      const status = (err as {status?: number})?.status;
      const transient = !navigator.onLine || isTransportFailure(err) || status === 401 || status === 423 || status === 403;
      const changed = await owned().modify({
        ...release,
        sync_status: transient ? "pending" : "conflict",
        retry_count: record.retry_count + (transient ? 0 : 1),
        last_error: transient ? undefined : (err instanceof Error ? err.message.slice(0, 200) : "Periksa transaksi."),
      });
      if (transient || !changed) break;
      continue;
    }
    // A failed local write must leave this key recoverable, even after a server commit.
    const confirmed = await owned().modify({
      ...release, synced_at: Date.now(),
      sync_status: "synced", server_invoice: receipt.invoice_number, payload: {}, last_error: undefined,
    });
    if (!confirmed) break;
    synced++;
  }
  if (queue.length) emitOfflineSyncUpdate();
  const counts = await getOfflineQueueCounts(scope);
  return { synced, remaining: counts.pending, conflicts: counts.conflicts };
}

export function startOfflineSyncEngine(
  scope: QueueScope | null,
  onSynced?: (result: SyncResult) => void
): () => void {
  if (typeof window === "undefined" || !scope) return () => {};

  let stopped = false;
  let timer: number | undefined;
  let delay = 5000;
  let running = false;
  let rerun = false;
  const schedule = () => {
    window.clearTimeout(timer);
    if (stopped || !navigator.onLine) return;
    timer = window.setTimeout(triggerSync, delay);
    delay = Math.min(delay * 2, 60000);
  };
  const triggerSync = () => {
    if (stopped || !navigator.onLine) return;
    if (running) { rerun = true; return; }
    running = true;
    window.clearTimeout(timer);
    void syncOfflineOrdersQueue(scope).then((res) => {
      if (stopped) return;
      if (res.synced) onSynced?.(res);
      if (res.remaining) schedule();
      else delay = 5000;
    }).catch(schedule).finally(() => {
      running = false;
      if (rerun) { rerun = false; triggerSync(); }
    });
  };
  triggerSync();
  window.addEventListener("online", triggerSync);
  window.addEventListener("pageshow", triggerSync);
  window.addEventListener("focus", triggerSync);
  window.addEventListener("lumapos:server-restored", triggerSync);
  window.addEventListener("lumapos:offline-enqueued", triggerSync);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    window.removeEventListener("online", triggerSync);
    window.removeEventListener("pageshow", triggerSync);
    window.removeEventListener("focus", triggerSync);
    window.removeEventListener("lumapos:server-restored", triggerSync);
    window.removeEventListener("lumapos:offline-enqueued", triggerSync);
  };
}

// Present only this operator's unresolved receipts and the most recent confirmations.
export async function listLocalReceipts(scope: QueueScope | null) {
  if (!scope) return [];
  const rows = await scopedOrders(scope).filter(r => r.cashier_id === scope.userId).toArray();
  const sorted = rows.sort((a,b) => a.local_created_at.localeCompare(b.local_created_at));
  return [...sorted.filter(r => r.sync_status !== "synced"),
    ...sorted.filter(r => r.sync_status === "synced").slice(-10).reverse()]
    .map(({ idempotency_key, local_invoice_ref, net_amount, sync_status, server_invoice, local_created_at, synced_at, verify_only }) =>
      ({ idempotency_key, local_invoice_ref, net_amount, sync_status, server_invoice, local_created_at, synced_at, verify_only }));
}
