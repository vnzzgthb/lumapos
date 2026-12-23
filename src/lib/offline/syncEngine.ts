import { lumaposApi } from "@/lib/api/client";
import { offlineDb, type OfflineOrderRecord } from "@/lib/offline/dexieDb";

let isFlushing = false;

export const OFFLINE_SYNC_EVENT = "lumapos:offline-sync-updated";

function emitOfflineSyncUpdate() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFLINE_SYNC_EVENT));
  }
}

export async function getOfflineQueueCounts(businessId?: string | null): Promise<{
  pending: number;
  conflicts: number;
}> {
  if (typeof window === "undefined") return { pending: 0, conflicts: 0 };
  const rows = businessId
    ? await offlineDb.offlineOrders.where("business_id").equals(businessId).toArray()
    : await offlineDb.offlineOrders.toArray();
  let pending = 0;
  let conflicts = 0;
  for (const r of rows) {
    if (r.sync_status === "pending" || r.sync_status === "syncing") pending += 1;
    else if (r.sync_status === "conflict") conflicts += 1;
  }
  return { pending, conflicts };
}

export async function listConflictOfflineOrders(
  businessId?: string | null
): Promise<OfflineOrderRecord[]> {
  if (typeof window === "undefined") return [];
  const rows = businessId
    ? await offlineDb.offlineOrders.where("business_id").equals(businessId).toArray()
    : await offlineDb.offlineOrders.toArray();
  return rows
    .filter((r) => r.sync_status === "conflict")
    .sort((a, b) => a.local_created_at.localeCompare(b.local_created_at));
}

export async function retryConflictOfflineOrders(businessId?: string | null): Promise<{
  synced: number;
  remaining: number;
  conflicts: number;
}> {
  if (typeof window === "undefined" || !businessId) {
    return { synced: 0, remaining: 0, conflicts: 0 };
  }
  await offlineDb.offlineOrders
    .where("business_id")
    .equals(businessId)
    .filter((r) => r.sync_status === "conflict")
    .modify({ sync_status: "pending", retry_count: 0 });
  return syncOfflineOrdersQueue(businessId);
}

export async function dismissConflictOfflineOrder(idempotencyKey: string): Promise<void> {
  if (typeof window === "undefined") return;
  await offlineDb.offlineOrders.delete(idempotencyKey);
  emitOfflineSyncUpdate();
}

/**
 * Menyinkronkan antrean transaksi offline (Dexie IndexedDB) secara FIFO ke POST /api/pos/checkout
 * KHUSUS untuk business_id yang sedang login (isolasi tenant lintas akun di 1 browser).
 */
export async function syncOfflineOrdersQueue(businessId?: string | null): Promise<{
  synced: number;
  remaining: number;
  conflicts: number;
}> {
  if (typeof window === "undefined" || !businessId) {
    return { synced: 0, remaining: 0, conflicts: 0 };
  }

  if (!navigator.onLine || isFlushing) {
    const counts = await getOfflineQueueCounts(businessId);
    return { synced: 0, remaining: counts.pending, conflicts: counts.conflicts };
  }

  isFlushing = true;
  let synced = 0;

  try {
    // Pulihkan record milik tenant ini yang sempat terputus saat status 'syncing'
    await offlineDb.offlineOrders
      .where("business_id")
      .equals(businessId)
      .filter((r) => r.sync_status === "syncing")
      .modify({ sync_status: "pending" });

    const queue = (
      await offlineDb.offlineOrders
        .where("business_id")
        .equals(businessId)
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

  const counts = await getOfflineQueueCounts(businessId);
  return { synced, remaining: counts.pending, conflicts: counts.conflicts };
}

export function startOfflineSyncEngine(
  businessId: string | null | undefined,
  onSynced?: (result: { synced: number; remaining: number; conflicts: number }) => void
): () => void {
  if (typeof window === "undefined" || !businessId) return () => {};

  const triggerSync = () => {
    void syncOfflineOrdersQueue(businessId).then((res) => {
      if (onSynced) onSynced(res);
    });
  };

  if (navigator.onLine) triggerSync();
  window.addEventListener("online", triggerSync);
  return () => {
    window.removeEventListener("online", triggerSync);
  };
}
