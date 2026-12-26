import { lumaposApi } from "@/lib/api/client";
import { offlineDb, type OfflineOrderRecord } from "@/lib/offline/dexieDb";

export type QueueScope = { businessId: string; outletId: string; userId: string };

function scopedOrders(scope: QueueScope) {
  return offlineDb.offlineOrders.where("business_id").equals(scope.businessId)
    .filter((row) => row.outlet_id === scope.outletId &&
      (!row.cashier_id || row.cashier_id === scope.userId));
}

let isFlushing = false;

export const OFFLINE_SYNC_EVENT = "lumapos:offline-sync-updated";

function emitOfflineSyncUpdate() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFLINE_SYNC_EVENT));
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
    if (r.sync_status === "pending" || r.sync_status === "syncing") pending += 1;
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
    .filter((r) => r.sync_status === "conflict")
    .sort((a, b) => a.local_created_at.localeCompare(b.local_created_at));
}

export async function retryConflictOfflineOrders(scope: QueueScope | null): Promise<{
  synced: number;
  remaining: number;
  conflicts: number;
}> {
  if (typeof window === "undefined" || !scope) {
    return { synced: 0, remaining: 0, conflicts: 0 };
  }
  await scopedOrders(scope)
    .filter((r) => r.sync_status === "conflict")
    .modify({ sync_status: "pending", retry_count: 0 });
  return syncOfflineOrdersQueue(scope);
}

export async function dismissConflictOfflineOrder(scope: QueueScope | null, idempotencyKey: string): Promise<void> {
  if (typeof window === "undefined") return;
  if (!scope) return;
  await scopedOrders(scope).filter((r) => r.idempotency_key === idempotencyKey && r.sync_status === "conflict").delete();
  emitOfflineSyncUpdate();
}

/**
 * Menyinkronkan antrean transaksi offline (Dexie IndexedDB) secara FIFO ke POST /api/pos/checkout
 * Pilih usaha, cabang dan kasir aktif. Data lama tanpa cashier_id tetap terikat cabang dan shift.
 */
export async function syncOfflineOrdersQueue(scope: QueueScope | null): Promise<{
  synced: number;
  remaining: number;
  conflicts: number;
}> {
  if (typeof window === "undefined" || !scope) {
    return { synced: 0, remaining: 0, conflicts: 0 };
  }

  if (!navigator.onLine || isFlushing) {
    const counts = await getOfflineQueueCounts(scope);
    return { synced: 0, remaining: counts.pending, conflicts: counts.conflicts };
  }

  isFlushing = true;
  let synced = 0;

  try {
    // Pulihkan record milik tenant ini yang sempat terputus saat status 'syncing'
    await scopedOrders(scope)
      .filter((r) => r.sync_status === "syncing")
      .modify({ sync_status: "pending" });

    const queue = (
      await scopedOrders(scope)
        .filter((r) => r.sync_status === "pending")
        .toArray()
    ).sort((a, b) => a.local_created_at.localeCompare(b.local_created_at));

    for (const record of queue) {
      if (!navigator.onLine) break;

      await offlineDb.offlineOrders.update(record.idempotency_key, {
        sync_status: "syncing",
      });

      try {
        await lumaposApi.checkoutPos({
          ...record.payload,
          idempotency_key: record.idempotency_key,
          is_offline_synced: true,
          local_created_at: record.local_created_at,
        });

        await offlineDb.offlineOrders.update(record.idempotency_key, {
          sync_status: "synced",
        });
        synced += 1;
      } catch (err) {
        const nextRetry = record.retry_count + 1;
        const isNetworkDrop = !navigator.onLine || err instanceof TypeError;

        await offlineDb.offlineOrders.update(record.idempotency_key, {
          sync_status: !isNetworkDrop && nextRetry >= 3 ? "conflict" : "pending",
          retry_count: nextRetry,
        });

        if (isNetworkDrop) break;
      }
    }
  } finally {
    isFlushing = false;
    emitOfflineSyncUpdate();
  }

  const counts = await getOfflineQueueCounts(scope);
  return { synced, remaining: counts.pending, conflicts: counts.conflicts };
}

export function startOfflineSyncEngine(
  scope: QueueScope | null,
  onSynced?: (result: { synced: number; remaining: number; conflicts: number }) => void
): () => void {
  if (typeof window === "undefined" || !scope) return () => {};

  const triggerSync = () => {
    void syncOfflineOrdersQueue(scope).then((res) => {
      if (onSynced) onSynced(res);
    });
  };

  if (navigator.onLine) triggerSync();
  window.addEventListener("online", triggerSync);
  return () => {
    window.removeEventListener("online", triggerSync);
  };
}
