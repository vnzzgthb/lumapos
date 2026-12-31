import { queueAccountMail } from "./mail";
import type { PoolClient } from "pg";
import { recordChange } from "./admin";

// Both callers hold the license lock followed by the invoice lock.
export async function settle(client: PoolClient, id: string, invoiceId: string, actor: string, ref: string) {
  const paid = await client.query(
    `UPDATE public.platform_invoices i SET status='paid',closed_at=now(),closed_by=$3,
   payment_ref=$4,renewed_until=greatest(now(),i.due_at)+i.days*interval '24 hours'
   FROM public.platform_owner_whitelist w
   WHERE i.id=$2 AND i.status='open' AND i.license_id=$1 AND w.id=i.license_id AND w.status='active'
   AND w.deleted_at IS NULL AND w.expires_at=i.due_at`,
    [id, invoiceId, actor, ref],
  );
  if (!paid.rowCount) throw Error("Stale invoice");
  await client.query(
    `UPDATE public.platform_owner_whitelist SET expires_at=(
   SELECT renewed_until FROM public.platform_invoices WHERE id=$2) WHERE id=$1`,
    [id, invoiceId],
  );
  await recordChange(client, id, "paid", actor);
  await queueAccountMail(client, id, invoiceId);
}
