import Decimal from "decimal.js";
import { platformQuery, withPlatformTransaction } from "@/lib/db/pool";
import { recordChange } from "./admin";
import { isPlatformAdminEmail, invalidateTenantAccessCache } from "@/lib/auth/platformAdmin";
import { settle } from "./settle";

export function snapConfig() {
  const mode = process.env.BILLING_MIDTRANS_MODE;
  const key = process.env.BILLING_MIDTRANS_SERVER_KEY?.trim();
  const merchant = process.env.BILLING_MIDTRANS_MERCHANT_ID?.trim();
  const site = process.env.BILLING_PUBLIC_URL?.trim();
  if (
    !key || /mid-client-/i.test(key) ||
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
    signatureKey: process.env.BILLING_MIDTRANS_SIGNATURE_SECRET_KEY?.trim() || key,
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
function validPayment(s: Record<string, unknown>, c: Config, id: string, amount: string | number) {
  return (
    s.order_id === "LP-" + id &&
    s.merchant_id === c.merchant &&
    s.currency === "IDR" &&
    typeof s.transaction_id === "string" &&
    /^[a-zA-Z0-9_-]{1,120}$/.test(s.transaction_id) &&
    typeof s.gross_amount === "string" &&
    new Decimal(s.gross_amount).eq(amount)
  );
}

async function storeQr(id: string, ref: string, image: string) {
  await platformQuery(
    `UPDATE public.platform_snap SET state='pending',redirect_url=$2,charge_ref=$3,
 qr_until=started_at+interval '15 minutes' WHERE id=$1 AND state='creating'`,
    [id, image, ref],
  );
}

async function closeAttempt(id: string, missing = false) {
  await platformQuery(
    `WITH closed AS (
 UPDATE public.platform_snap SET state='closed',redirect_url=NULL
 WHERE id=$1 AND state IN ('creating','pending') AND (NOT $2 OR
 (state='creating' AND started_at<now()-interval '2 minutes') OR started_at<now()-interval '35 minutes')
 RETURNING signup_id)
 UPDATE public.platform_signups SET active=false,password_hash=NULL
 WHERE id IN (SELECT signup_id FROM closed)`,
    [id, missing],
  );
}

export async function startQris(c: Config, id: string, amount: number) {
  const res = await fetch(c.base + "/v2/charge", {
    method: "POST",
    headers: headers(c),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      payment_type: "qris",
      transaction_details: { order_id: "LP-" + id, gross_amount: amount },
      custom_expiry: { expiry_duration: 15, unit: "minute" },
    }),
  });
  const data = await res.json();
  if (
    !res.ok ||
    !validPayment(data, c, id, amount) ||
    data.payment_type !== "qris" ||
    data.transaction_status !== "pending"
  ) {
    if (!data.transaction_id && ["400", "401", "403"].includes(String(data.status_code)))
      await closeAttempt(id);
    throw Error("QRIS unavailable");
  }
  const image = data.actions?.find((a: { name: string }) => a.name === "generate-qr-code")?.url;
  if (image !== c.base + "/v2/qris/" + data.transaction_id + "/qr-code") throw Error("Invalid QRIS link");
  await storeQr(id, data.transaction_id, image);
  return { order: "LP-" + id };
}

async function activate(id: string, ref: string, c: Config) {
  return withPlatformTransaction("00000000-0000-0000-0000-000000000001", async (client) => {
    const {
      rows: [r],
    } = await client.query(
      `SELECT g.email,g.active,s.state FROM public.platform_snap s
   JOIN public.platform_signups g ON g.id=s.signup_id WHERE s.id=$1 FOR UPDATE OF s,g`,
      [id],
    );
    if (r.state === "paid" || r.state === "review") return r.state;
    const conflict =
      !r.active ||
      r.state === "closed" ||
      isPlatformAdminEmail(r.email) ||
      (
        await client.query(
          `SELECT 1 FROM public.app_users WHERE lower(email)=$1
    UNION ALL SELECT 1 FROM public.platform_owner_whitelist WHERE lower(email)=$1 LIMIT 1`,
          [r.email],
        )
      ).rowCount;
    const state = conflict ? "review" : "paid";
    await client.query(
      "UPDATE public.platform_snap SET state=$2,provider_ref=$3,redirect_url=NULL WHERE id=$1",
      [id, state, ref],
    );
    if (conflict) {
      await client.query(
        `UPDATE public.platform_signups SET active=false,password_hash=NULL
        WHERE id=(SELECT signup_id FROM public.platform_snap WHERE id=$1)`,
        [id],
      );
    } else {
      const {
        rows: [{ license }],
      } = await client.query("SELECT public.provision_signup($1) AS license", [id]);
      await recordChange(client, license, "create", "midtrans:" + c.mode);
    }
    return state;
  });
}

// Use the authenticated status response even for signed webhook deliveries.
export async function syncSnap(id: string) {
  const c = snapConfig();
  if (!c) throw Error("Unavailable");
  const {
    rows: [row],
  } = await platformQuery(
    `SELECT s.*,i.license_id,coalesce(i.amount,g.amount) AS amount FROM public.platform_snap s
   LEFT JOIN public.platform_invoices i ON i.id=s.invoice_id LEFT JOIN public.platform_signups g ON g.id=s.signup_id WHERE s.id=$1`,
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
    await closeAttempt(id, true);
    return "waiting";
  }
  if (
    !res.ok ||
    !validPayment(s, c, id, row.amount) ||
    (row.qris && (s.payment_type !== "qris" || (row.charge_ref && row.charge_ref !== s.transaction_id)))
  )
    throw Error("Payment mismatch");
  if (row.qris && row.state === "creating" && s.transaction_status === "pending") {
    await storeQr(id, s.transaction_id, c.base + "/v2/qris/" + s.transaction_id + "/qr-code");
  }
  const success =
    String(s.status_code) === "200" &&
    (!s.fraud_status || s.fraud_status === "accept") &&
    (s.transaction_status === "settlement" ||
      (s.transaction_status === "capture" &&
        s.fraud_status === "accept" &&
        s.payment_type === "credit_card"));
  if (!success) {
    if (
      ["expire", "cancel"].includes(s.transaction_status) ||
      (s.transaction_status === "deny" && Date.now() - new Date(row.started_at).getTime() > 35 * 60000)
    ) {
      await closeAttempt(id);
      return "closed";
    }
    return "waiting";
  }
  if (row.signup_id) return activate(id, s.transaction_id, c);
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
      await settle(
        client,
        row.license_id,
        row.invoice_id,
        "midtrans:" + c.mode,
        (row.qris ? "QRIS:" : "SNAP:") + s.transaction_id,
      );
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
 AND state IN ('pending','creating') AND (checked_at IS NULL OR checked_at<now()-interval '45 seconds') ORDER BY checked_at NULLS FIRST,started_at LIMIT 30`,
    [c.mode, c.merchant],
  );
  for (const r of queue.rows)
    try {
      await syncSnap(r.id);
    } catch {
      console.warn("Periksa rekonsiliasi Midtrans langganan.");
    }
}
