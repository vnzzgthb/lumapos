import Decimal from "decimal.js";
import { platformQuery, withPlatformTransaction } from "@/lib/db/pool";
import { invalidateTenantAccessCache } from "@/lib/auth/platformAdmin";
import { settle } from "./settle";

export function snapConfig() {
  const mode = process.env.BILLING_MIDTRANS_MODE;
  const key = process.env.BILLING_MIDTRANS_SERVER_KEY?.trim();
  const merchant = process.env.BILLING_MIDTRANS_MERCHANT_ID?.trim();
  const site = process.env.BILLING_PUBLIC_URL?.trim();
  if (
    !key ||
    !merchant ||
    !site ||
    !/^https:\/\/[a-z0-9.-]+(:[0-9]+)?\/?$/i.test(site) ||
    (mode !== "sandbox" && mode !== "production") ||
    key.startsWith("SB-") !== (mode === "sandbox") ||
    process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true"
  )
    return null;
  const domain = mode === "sandbox" ? "sandbox.midtrans.com" : "midtrans.com";
  return {
    mode,
    key,
    merchant,
    site: site.replace(/\/$/, ""),
    base: "https://api." + domain,
    app: "https://app." + domain,
  };
}
type Config = NonNullable<ReturnType<typeof snapConfig>>;
function headers(c: Config) {
  return {
    Authorization: "Basic " + Buffer.from(c.key + ":").toString("base64"),
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}
export async function startSnap(c: Config, id: string, amount: number) {
  const r = await fetch(c.app + "/snap/v1/transactions", {
    method: "POST",
    headers: headers(c),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      transaction_details: { order_id: "LP-" + id, gross_amount: amount },
      callbacks: { finish: c.site + "/renew" },
      expiry: { unit: "minutes", duration: 30 },
      page_expiry: { unit: "minutes", duration: 30 },
    }),
  });
  if (!r.ok) throw Error("Snap unavailable");
  const url = new URL((await r.json()).redirect_url);
  if (url.origin !== c.app || url.username || url.password) throw Error("Invalid URL");
  const stored = await platformQuery(
    `UPDATE public.platform_snap SET state='pending',redirect_url=$2
   WHERE id=$1 AND state='creating' RETURNING id`,
    [id, url.href],
  );
  return stored.rowCount ? url.href : null;
}

// Use the authenticated status response even for signed webhook deliveries.
export async function syncSnap(id: string) {
  const c = snapConfig();
  if (!c) throw Error("Unavailable");
  const {
    rows: [row],
  } = await platformQuery(
    `SELECT s.*,i.license_id,i.amount FROM public.platform_snap s
   JOIN public.platform_invoices i ON i.id=s.invoice_id WHERE s.id=$1`,
    [id],
  );
  if (!row || row.mode !== c.mode || row.merchant !== c.merchant) throw Error("Missing payment");
  if (row.state === "paid" || row.state === "review") return row.state;
  await platformQuery("UPDATE public.platform_snap SET checked_at=now() WHERE id=$1", [id]);
  const order = "LP-" + id;
  const res = await fetch(c.base + "/v2/" + order + "/status", {
    headers: headers(c),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  const s = await res.json();
  if ((res.status === 404 || res.ok) && String(s.status_code) === "404") {
    // Before a payment method is selected Snap may have no Core API transaction.
    await platformQuery(
      `UPDATE public.platform_snap SET state='closed',redirect_url=NULL
      WHERE id=$1 AND state IN ('creating','pending') AND
      ((state='creating' AND started_at<now()-interval '2 minutes') OR started_at<now()-interval '35 minutes')`,
      [id],
    );
    return "waiting";
  }
  if (
    !res.ok ||
    s.order_id !== order ||
    s.merchant_id !== c.merchant ||
    s.currency !== "IDR" ||
    typeof s.transaction_id !== "string" ||
    !s.transaction_id ||
    !new Decimal(s.gross_amount).eq(row.amount)
  )
    throw Error("Payment mismatch");
  const success =
    String(s.status_code) === "200" &&
    (!s.fraud_status || s.fraud_status === "accept") &&
    (s.transaction_status === "settlement" ||
      (s.transaction_status === "capture" && s.fraud_status === "accept" && s.payment_type === "credit_card"));
  if (!success) {
    if (
      ["expire", "cancel"].includes(s.transaction_status) ||
      (s.transaction_status === "deny" && Date.now() - new Date(row.started_at).getTime() > 35 * 60000)
    ) {
      await platformQuery(
        "UPDATE public.platform_snap SET state='closed',redirect_url=NULL WHERE id=$1 AND state IN ('pending','creating')",
        [id],
      );
      return "closed";
    }
    return "waiting";
  }
  const state = await withPlatformTransaction("00000000-0000-0000-0000-000000000001", async (client) => {
    await client.query("SELECT id FROM public.platform_owner_whitelist WHERE id=$1 FOR UPDATE", [
      row.license_id,
    ]);
    const {
      rows: [bill],
    } = await client.query(
      `SELECT i.status,s.state,i.due_at=w.expires_at AND w.status='active'
     AND w.deleted_at IS NULL AS current_cycle FROM public.platform_invoices i JOIN public.platform_snap s ON s.invoice_id=i.id
     JOIN public.platform_owner_whitelist w ON i.license_id=w.id WHERE s.id=$1 FOR UPDATE OF i,s`,
      [id],
    );
    if (bill.state === "paid" || bill.state === "review") return bill.state;
    const valid = bill.status === "open" && bill.current_cycle && bill.state !== "closed";
    if (valid)
      await settle(client, row.license_id, row.invoice_id, "midtrans:" + c.mode, "SNAP:" + s.transaction_id);
    const result = valid ? "paid" : "review";
    await client.query(
      "UPDATE public.platform_snap SET state=$2,provider_ref=$3,redirect_url=NULL WHERE id=$1",
      [id, result, s.transaction_id],
    );
    return result;
  });
  if (state === "paid") invalidateTenantAccessCache();
  return state;
}

export async function refreshPending() {
  const c = snapConfig();
  if (!c) return;
  const queue = await platformQuery(
    `SELECT id FROM public.platform_snap WHERE mode=$1 AND merchant=$2
 AND state IN ('pending','creating') ORDER BY checked_at NULLS FIRST,started_at LIMIT 30`,
    [c.mode, c.merchant],
  );
  for (const r of queue.rows)
    try {
      await syncSnap(r.id);
    } catch {
      console.warn("Periksa rekonsiliasi Snap langganan.");
    }
}
