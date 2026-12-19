import { lumaposApi } from "@/lib/api/client";
import { offlineDb } from "@/lib/offline/dexieDb";

let isFlushing = false;

/**
 * Menyinkronkan antrean transaksi offline (Dexie IndexedDB) secara FIFO ke POST /api/pos/checkout.
 * Mengandalkan idempotency_key UUID v4 di sisi PostgreSQL agar 100% bebas duplikasi.
 */
export async function syncOfflineOrdersQueue(): Promise<{
  synced: number;
  remaining: number;
}> {
  if (typeof window === "undefined" || !navigator.onLine || isFlushing) {
    const pending =
      typeof window === "undefined"
        ? 0
        : await offlineDb.offlineOrders.where("sync_status").equals("pending").count();
    return { synced: 0, remaining: pending };
  }

  isFlushing = true;
  let synced = 0;

  try {
    // Pulihkan record yang sempat terputus saat status 'syncing'
    await offlineDb.offlineOrders
      .where("sync_status")
      .equals("syncing")
      .modify({ sync_status: "pending" });

    const queue = await offlineDb.offlineOrders
      .where("sync_status")
      .equals("pending")
      .sortBy("local_created_at");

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

  const remaining = await offlineDb.offlineOrders
    .where("sync_status")
    .equals("pending")
    .count();
  return { synced, remaining };
}

export function startOfflineSyncEngine(
  onSynced?: (result: { synced: number; remaining: number }) => void
): () => void {
  if (typeof window === "undefined") return () => {};

  const triggerSync = () => {
    void syncOfflineOrdersQueue().then((res) => {
      if (res.synced > 0 && onSynced) onSynced(res);
    });
  };

  if (navigator.onLine) triggerSync();
  window.addEventListener("online", triggerSync);
  return () => {
    window.removeEventListener("online", triggerSync);
  };
}
