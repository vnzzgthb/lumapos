import Dexie, { type EntityTable } from "dexie";

export interface OfflineOrderRecord {
  idempotency_key: string;
  business_id: string;
  outlet_id: string;
  shift_id: string;
  cashier_id?: string;
  payload: Record<string, unknown>;
  local_invoice_ref: string;
  net_amount: number;
  confirm_after?: number;
  sync_owner?: string;
  sync_until?: number;
  synced_at?: number;
  sync_status: "confirming" | "pending" | "syncing" | "synced" | "conflict";
  retry_count: number;
  verify_only?: boolean;
  last_error?: string;
  server_invoice?: string;
  local_created_at: string;
}

class LumaPosOfflineDB extends Dexie {
  offlineOrders!: EntityTable<OfflineOrderRecord, "idempotency_key">;

  constructor() {
    super("LumaPosOfflineDB");
    this.version(1).stores({
      offlineOrders: "idempotency_key, sync_status, local_created_at",
    });
    this.version(2).stores({
      offlineOrders: "idempotency_key, business_id, sync_status, local_created_at",
    });
  }
}

export const offlineDb = new LumaPosOfflineDB();
