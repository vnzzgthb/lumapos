import { lumaposApi } from "@/lib/api/client";
import { offlineDb } from "@/lib/offline/dexieDb";

let isFlushing = false;

/**
 * Menyinkronkan antrean transaksi offline (Dexie IndexedDB) secara FIFO ke POST /api/pos/checkout
 * KHUSUS untuk business_id yang sedang login (isolasi tenant lintas akun di 1 browser).
 */
export async function syncOfflineOrdersQueue(businessId?: string | null): Promise<{
  synced: number;
  remaining: number;
}> {
  if (typeof window === "undefined" || !businessId) {
    return { synced: 0, remaining: 0 };
  }

  const countPendingForTenant = async () =>
    offlineDb.offlineOrders
      .where("business_id")
      .equals(businessId)
      .filter((r) => r.sync_status === "pending")
      .count();

  if (!navigator.onLine || isFlushing) {
    return { synced: 0, remaining: await countPendingForTenant() };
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
  }

  return { synced, remaining: await countPendingForTenant() };
}

export function startOfflineSyncEngine(
  businessId: string | null | undefined,
  onSynced?: (result: { synced: number; remaining: number }) => void
): () => void {
  if (typeof window === "undefined" || !businessId) return () => {};

  const triggerSync = () => {
    void syncOfflineOrdersQueue(businessId).then((res) => {
      if (res.synced > 0 && onSynced) onSynced(res);
    });
  };

  if (navigator.onLine) triggerSync();
  window.addEventListener("online", triggerSync);
  return () => {
    window.removeEventListener("online", triggerSync);
  };
}
