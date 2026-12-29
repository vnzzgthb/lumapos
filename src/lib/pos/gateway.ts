import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import Decimal from "decimal.js";
import { withUserDbContext } from "@/lib/db/pool";
import { fail } from "@/lib/commerce";
import { isUuid } from "@/lib/api/routeHelpers";
import { writeOutlet } from "@/lib/api/outletScope";
import type { AuthedSession } from "@/lib/api/routeHelpers";

type Config = { key: string; signatureKey: string; merchant: string; base: string };
type Scope = { businessId: string; outletId: string; userId: string };
type RequestRow = {
  id: string;
  amount: string;
  state: string;
  request_key: string;
  provider_id: string | null;
  image_url: string | null;
  payload: Record<string, unknown>;
  invoice_number?: string;
};
type Status = {
  order_id: string;
  transaction_id: string;
  merchant_id: string;
  payment_type: string;
  gross_amount: string;
  currency: string;
  transaction_status: string;
  fraud_status?: string;
  status_code: string;
  actions?: { name: string; url: string }[];
};

export function gateway(scope: Scope): Config | null {
  const env = process.env;
  if (
    env.MIDTRANS_BUSINESS_ID !== scope.businessId ||
    env.MIDTRANS_OUTLET_ID !== scope.outletId ||
    !env.MIDTRANS_MERCHANT_ID ||
    !env.MIDTRANS_SERVER_KEY ||
    !["sandbox", "production"].includes(env.MIDTRANS_MODE ?? "")
  )
    return null;
  const production = env.MIDTRANS_MODE === "production";
  if (production === env.MIDTRANS_SERVER_KEY.startsWith("SB-")) return null;
  return {
    merchant: env.MIDTRANS_MERCHANT_ID,
    key: env.MIDTRANS_SERVER_KEY,
    signatureKey: env.MIDTRANS_SIGNATURE_SECRET_KEY?.trim() || env.MIDTRANS_SERVER_KEY,
    base: production ? "https://api.midtrans.com" : "https://api.sandbox.midtrans.com",
  };
}

// Only legacy merchants without a configured signature secret use the original server key.
export function signed(body: Record<string, unknown>, config: Pick<Config, "signatureKey">) {
  if (typeof body.signature_key !== "string" || !/^[0-9a-f]{128}$/i.test(body.signature_key)) return false;
  const calculated = createHash("sha512")
    .update(`${body.order_id}${body.status_code}${body.gross_amount}${config.signatureKey}`)
    .digest();
  return timingSafeEqual(calculated, Buffer.from(body.signature_key, "hex"));
}

function visible(row: RequestRow) {
  return {
    id: row.id,
    amount: row.amount,
    state: row.state,
    invoice: row.invoice_number,
    image: row.state === "pending" ? row.image_url : null,
  };
}

async function provider(config: Config, row: RequestRow, create: boolean): Promise<Status | null> {
  const response = await fetch(config.base + (create ? "/v2/charge" : "/v2/" + row.id + "/status"), {
    method: create ? "POST" : "GET",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(9000),
    headers: {
      Authorization: "Basic " + Buffer.from(config.key + ":").toString("base64"),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: create
      ? JSON.stringify({
          payment_type: "qris",
          transaction_details: {
            order_id: row.id,
            gross_amount: Number(row.amount),
          },
        })
      : undefined,
  });
  const data = await response.json();
  if (
    create &&
    ["400", "401", "403", "406"].includes(String(data.status_code)) &&
    !data.transaction_id &&
    !String(data.status_message).toLowerCase().includes("order_id")
  )
    return null;
  if (!response.ok || !data.transaction_id) throw new Error("unavailable");
  return data;
}

export async function startPayment(s: AuthedSession, scope: Scope, raw: Record<string, unknown>) {
  const key = raw.idempotency_key;
  const leg = Array.isArray(raw.payments) && raw.payments.length === 1 ? raw.payments[0] : null;
  if (
    !isUuid(key) ||
    !isUuid(raw.shift_id) ||
    !Array.isArray(raw.items) ||
    !raw.items.length ||
    raw.items.some((i) => !i || !isUuid(i.product_id)) ||
    leg?.method !== "qris" ||
    !isUuid(leg.financial_account_id) ||
    !Number.isSafeInteger(leg.amount) ||
    leg.amount <= 0 ||
    leg.surcharge_pct ||
    raw.table_number
  )
    return fail("Gunakan QRIS tunggal tanpa biaya tambahan atau nomor meja.");
  const id = randomUUID();
  const payload = {
    business_id: s.businessId,
    outlet_id: scope.outletId,
    shift_id: raw.shift_id,
    idempotency_key: randomUUID(),
    order_type: raw.order_type,
    customer_id: raw.customer_id,
    voucher_code: raw.voucher_code,
    items: raw.items.map(
      ({ product_id, variant_id, unit_id, conversion_factor, qty, item_discount_pct, kitchen_notes }) => ({
        product_id,
        variant_id,
        unit_id,
        conversion_factor,
        qty,
        item_discount_pct,
        kitchen_notes,
      }),
    ),
    payments: [{
      method: "qris", amount: leg.amount, financial_account_id: leg.financial_account_id,
      qris_mdr: leg.qris_mdr,
    }],
  };
  const first = await withUserDbContext(s.userId, async (c) => {
    await writeOutlet(c, s, scope.outletId);
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["payment:" + raw.shift_id]);
    const shift = await c.query(
      `SELECT id FROM public.cashier_shifts WHERE business_id=$1 AND outlet_id=$2
      AND id=$3 AND cashier_id=$4 AND status='open'`,
      [s.businessId, scope.outletId, raw.shift_id, s.userId],
    );
    if (!shift.rowCount) fail("Periksa shift aktif.");
    const prior = await c.query(
      `SELECT id,request_key FROM public.payment_requests WHERE business_id=$1 AND
      outlet_id=$2 AND (request_key=$3 OR (shift_id=$4 AND state IN ('pending','creating','review')))`,
      [s.businessId, scope.outletId, key, raw.shift_id],
    );
    if (prior.rowCount) {
      if (prior.rows[0].request_key !== key) fail("Selesaikan permintaan sebelumnya.");
      return { id: prior.rows[0].id as string, create: false };
    }
    await c.query(
      `INSERT INTO public.payment_requests
      (id,business_id,outlet_id,cashier_id,shift_id,request_key,amount,payload,state)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'creating')`,
      [id, s.businessId, scope.outletId, s.userId, raw.shift_id, key, leg.amount, payload],
    );
    // Ask the same checkout routine for an authoritative price. Discard every provisional write.
    await c.query("SAVEPOINT preview");
    const {
      rows: [{ sale }],
    } = await c.query("SELECT public.process_pos_checkout($1) AS sale", [payload]);
    await c.query("ROLLBACK TO SAVEPOINT preview");
    if (!new Decimal(sale.net_amount).eq(leg.amount)) fail("Tagihan berubah. Muat ulang keranjang.");
    return { id, create: true };
  });
  return reconcile(scope, first.id, first.create);
}

export async function reconcile(scope: Scope, id?: string, create = false) {
  const cfg = gateway(scope);
  if (!cfg) return null;
  const args = [scope.businessId, scope.outletId, scope.userId, id ?? null];
  const row = await withUserDbContext(
    scope.userId,
    async (c) =>
      (
        await c.query<RequestRow>(
          `SELECT p.*,o.invoice_number FROM public.payment_requests p LEFT JOIN public.orders o ON p.order_id=o.id
      WHERE p.business_id=$1 AND p.outlet_id=$2 AND p.cashier_id=$3 AND
       (p.id=$4 OR p.request_key=$4 OR ($4 IS NULL AND p.state IN ('creating','pending','review'))) LIMIT 1`,
          args,
        )
      ).rows[0],
  );
  if (!row) return null;
  if (["settled", "failed"].includes(row.state)) return visible(row);
  let result: Status | null;
  try {
    result = await provider(cfg, row, create);
  } catch {
    return { ...visible(row), delayed: true };
  }
  return withUserDbContext(scope.userId, async (c) => {
    const {
      rows: [current],
    } = await c.query<RequestRow>(
      `SELECT p.*,o.invoice_number FROM public.payment_requests p LEFT JOIN public.orders o ON p.order_id=o.id
       WHERE p.business_id=$1 AND p.outlet_id=$2 AND p.cashier_id=$3 AND p.id=$4 FOR UPDATE OF p`,
      [...args.slice(0, 3), row.id],
    );
    if (!current || ["settled", "failed"].includes(current.state)) return current ? visible(current) : null;
    const valid =
      result &&
      result.order_id === row.id &&
      result.payment_type === "qris" &&
      result.merchant_id === cfg.merchant &&
      result.currency === "IDR" &&
      typeof result.gross_amount === "string" &&
      /^\d+(\.\d{1,2})?$/.test(result.gross_amount) &&
      new Decimal(result.gross_amount).eq(row.amount) &&
      (!current.provider_id || result.transaction_id === current.provider_id);
    let state = "review",
      orderId = null;
    if (!result) state = "failed";
    else if (valid) {
      current.provider_id = result.transaction_id;
      if (["deny", "cancel", "expire", "failure"].includes(result.transaction_status)) state = "failed";
      else if (result.transaction_status === "pending") {
        state = "pending";
        const image = result.actions?.find((a) => a.name === "generate-qr-code")?.url;
        if (
          image === cfg.base + "/v2/qris/" + result.transaction_id + "/qr-code" ||
          image === cfg.base + "/v2/qris/" + row.id + "/qr-code"
        )
          current.image_url = image;
      } else if (
        result.transaction_status === "settlement" &&
        result.status_code === "200" &&
        (!result.fraud_status || result.fraud_status === "accept")
      ) {
        await c.query("SAVEPOINT booking");
        try {
          const {
            rows: [{ sale }],
          } = await c.query("SELECT public.process_pos_checkout($1) AS sale", [current.payload]);
          if (sale.status !== "completed" || !new Decimal(sale.net_amount).eq(row.amount))
            throw new Error("changed");
          state = "settled";
          orderId = sale.order_id;
          current.invoice_number = sale.invoice_number;
        } catch {
          await c.query("ROLLBACK TO SAVEPOINT booking");
          // A paid charge stays visible for reconciliation. Never create a second charge.
        }
      }
    }
    await c.query(
      `UPDATE public.payment_requests SET state=$2,provider_id=$3,image_url=$4,order_id=$5,
      updated_at=now(),payload=CASE WHEN $2 IN ('settled','failed') THEN '{}'::jsonb ELSE payload END WHERE id=$1`,
      [row.id, state, current.provider_id, current.image_url, orderId],
    );
    return visible({ ...current, state });
  });
}
