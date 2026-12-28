import { randomBytes } from "node:crypto";
import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import { isUuid, pgErrorResponse, readJson, requireRole, strField } from "@/lib/api/routeHelpers";
import { writeOutlet } from "@/lib/api/outletScope";
import { channels, fail, type Ticket } from "@/lib/commerce";
import { calculatePosTotals } from "@/lib/calculators/posMath";
import type { PoolClient } from "pg";

const roles = ["owner", "outlet_manager", "cashier"] as const;

async function prices(client: PoolClient, business: string, outlet: string) {
  const {
    rows: [rates],
  } = await client.query(
    `SELECT o.tax_rate,o.tax_inclusive,o.service_charge_rate,b.rounding_unit
     FROM public.outlets o JOIN public.businesses b ON b.id=o.business_id
     WHERE o.business_id=$1 AND o.id=$2`,
    [business, outlet],
  );
  return (ticket: Ticket) =>
    calculatePosTotals({
      items: ticket.items.map((i) => ({
        qty: i.qty,
        unitPrice: i.price,
        modifiersTotal: 0,
        itemDiscountPct: 0,
      })),
      taxRatePct: rates.tax_rate,
      taxInclusive: rates.tax_inclusive,
      serviceChargePct: rates.service_charge_rate,
      roundingUnit: rates.rounding_unit,
    }).netAmount;
}

export async function GET(request: Request) {
  const auth = await requireRole(roles);
  if ("response" in auth) return auth.response;
  const { session: s } = auth;
  try {
    const data = await withUserDbContext(s.userId, async (c) => {
      const outlet = await writeOutlet(c, s, new URL(request.url).searchParams.get("outletId"));
      const args = [s.businessId, outlet];
      const { rows: tickets } = await c.query<Ticket>(
        `SELECT t.id,t.channel,t.label,t.external_id,t.items,t.state,t.created_at,o.invoice_number,o.net_amount AS total
         FROM public.channel_orders t LEFT JOIN public.orders o ON o.id=t.order_id
         WHERE t.business_id=$1 AND t.outlet_id=$2 AND
         (t.state IN ('new','accepted') OR t.updated_at>now()-interval '1 day')
         ORDER BY (t.state IN ('new','accepted')) DESC,
          CASE WHEN t.state IN ('new','accepted') THEN t.created_at END ASC,t.updated_at DESC LIMIT 100`,
        args,
      );
      const quote = await prices(c, s.businessId, outlet);
      for (const t of tickets) if (t.total == null) t.total = quote(t);
      const links =
        s.role === "owner"
          ? (
              await c.query(
                "SELECT id,channel,label FROM public.channel_links WHERE business_id=$1 AND outlet_id=$2 ORDER BY channel,label",
                args,
              )
            ).rows
          : [];
      const { rows: accounts } = await c.query(
        `SELECT id,name,account_type FROM public.financial_accounts WHERE business_id=$1 AND outlet_id=$2 AND is_active AND
         ((account_type='cash_drawer' AND coa_code='1101') OR
          (account_type IN ('ojol_settlement','ewallet') AND coa_code='1104')) ORDER BY name`,
        args,
      );
      const {
        rows: [shift],
      } = await c.query(
        "SELECT id FROM public.cashier_shifts WHERE business_id=$1 AND outlet_id=$2 AND cashier_id=$3 AND status='open'",
        [...args, s.userId],
      );
      return { tickets, links, accounts, shift: shift?.id ?? null };
    });
    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET commerce");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(roles);
  if ("response" in auth) return auth.response;
  const { session: s } = auth;
  const body = await readJson(request);
  if (!body || !isUuid(body.outletId)) return NextResponse.json({ error: "Pilih cabang." }, { status: 400 });
  try {
    const data = await withUserDbContext(s.userId, async (c) => {
      const outlet = await writeOutlet(c, s, body.outletId);
      const args = [s.businessId, outlet];
      if (body.action === "connect" || body.action === "disconnect") {
        if (s.role !== "owner") throw { code: "42501" };
        if (body.action === "disconnect") {
          if (!isUuid(body.id)) fail("Pilih tautan.");
          await c.query("DELETE FROM public.channel_links WHERE business_id=$1 AND outlet_id=$2 AND id=$3", [
            ...args,
            body.id,
          ]);
          return { removed: true };
        }
        if (!channels.some((x) => x === body.channel)) fail("Kanal tidak valid.");
        const label = body.channel === "menu" ? strField(body.label, 40) : "";
        const key = randomBytes(32).toString("hex");
        await c.query(
          `INSERT INTO public.channel_links(business_id,outlet_id,channel,label,key_hash)
          VALUES($1,$2,$3,$4,public.digest($5::text,'sha256'))`,
          [...args, body.channel, label, key],
        );
        return { key };
      }
      if (!isUuid(body.id)) fail("Pilih pesanan.");
      const {
        rows: [t],
      } = await c.query<Ticket>(
        "SELECT * FROM public.channel_orders WHERE business_id=$1 AND outlet_id=$2 AND id=$3 FOR UPDATE",
        [...args, body.id],
      );
      if (!t) fail("Pesanan tidak tersedia.");
      if (t.state === "completed" && body.action === "complete") return { completed: true };
      if (
        (body.action === "accept" && t.state === "new") ||
        (body.action === "cancel" && ["new", "accepted"].includes(t.state))
      ) {
        await c.query("UPDATE public.channel_orders SET state=$2,operator_id=$3,updated_at=now() WHERE id=$1", [
          t.id,
          body.action === "accept" ? "accepted" : "cancelled",
          s.userId,
        ]);
        return { updated: true };
      }
      if (
        body.action !== "complete" ||
        t.state !== "accepted" ||
        body.confirm !== true ||
        !isUuid(body.shiftId)
      ) {
        fail("Terima pesanan, buka shift dan konfirmasi pembayaran terlebih dahulu.");
      }
      const total = (await prices(c, s.businessId, outlet))(t);
      if (total <= 0 || total !== body.total) fail("Tagihan berubah. Periksa ulang.");
      if (!isUuid(body.accountId)) fail("Pilih rekening.");
      const {
        rows: [acc],
      } = await c.query(
        `SELECT account_type FROM public.financial_accounts WHERE business_id=$1 AND outlet_id=$2 AND id=$3
          AND is_active AND ((account_type='cash_drawer' AND coa_code='1101') OR
          (account_type IN ('ojol_settlement','ewallet') AND coa_code='1104'))`,
        [...args, body.accountId],
      );
      if (!acc || (t.channel === "menu" && acc.account_type !== "cash_drawer"))
        fail("Pilih rekening sesuai kanal.");
      const payload = {
        business_id: s.businessId,
        outlet_id: outlet,
        shift_id: body.shiftId,
        idempotency_key: t.id,
        order_type:
          t.channel === "menu"
            ? t.label
              ? "dine_in"
              : "takeaway"
            : ["gofood", "grabfood", "shopeefood"].includes(t.channel)
              ? "ojol"
              : "delivery",
        table_number: t.label || null,
        items: t.items.map(({ product_id, variant_id, qty }) => ({ product_id, variant_id, qty })),
        payments: [
          {
            method: acc.account_type === "cash_drawer" ? "cash" : "ewallet",
            amount: total,
            financial_account_id: body.accountId,
          },
        ],
      };
      const {
        rows: [{ sale }],
      } = await c.query("SELECT public.process_pos_checkout($1::jsonb) AS sale", [payload]);
      if (!new Decimal(sale.net_amount).eq(total) || sale.status !== "completed")
        fail("Harga atau status berubah. Tinjau pesanan sebelum menagih.");
      await c.query(
        "UPDATE public.channel_orders SET state='completed',order_id=$2,operator_id=$3,updated_at=now() WHERE id=$1",
        [t.id, sale.order_id, s.userId],
      );
      return { invoice: sale.invoice_number };
    });
    return NextResponse.json({ data }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return pgErrorResponse(err, "POST commerce");
  }
}
