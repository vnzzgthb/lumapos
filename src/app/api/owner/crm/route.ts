import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import {
  isUuid,
  parseDecimal,
  pgErrorResponse,
  readJson,
  requireRole,
  strField,
} from "@/lib/api/routeHelpers";

const GET_ROLES = ["owner", "co_owner_finance", "outlet_manager"] as const;
const VOUCHER_ROLES = ["owner", "outlet_manager"] as const;
const RFM_SEGMENTS = ["vip", "loyal", "potential", "new", "at_risk"] as const;

export async function GET() {
  const auth = await requireRole(GET_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      const [customers, vouchers] = await Promise.all([
        client.query(
          `SELECT id, name, phone_wa, email, address, points_balance, credit_enabled,
                  credit_limit, current_debt, total_spent, visit_count, last_visit_at,
                  rfm_segment, is_anonymized, created_at
           FROM public.customers
           WHERE business_id = $1
           ORDER BY total_spent DESC, created_at DESC`,
          [session.businessId]
        ),
        client.query(
          `SELECT id, promotion_id, code, name, discount_type, discount_value, max_discount_amount,
                  min_order_amount, usage_limit, usage_count, starts_at, ends_at, is_active, created_at
           FROM public.vouchers
           WHERE business_id = $1
           ORDER BY created_at DESC`,
          [session.businessId]
        ),
      ]);
      return { customers: customers.rows, vouchers: vouchers.rows };
    });

    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/crm");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(GET_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });

  try {
    if (body.action === "create_customer") {
      const name = strField(body.name, 140);
      const rawDigits = strField(body.phoneWa, 30).replace(/\D/g, "");
      const phoneWa = rawDigits.startsWith("0") ? `62${rawDigits.slice(1)}` : rawDigits;
      const creditLimit = parseDecimal(body.creditLimit ?? 0);
      const rfmSegment = (body.rfmSegment ?? "new") as (typeof RFM_SEGMENTS)[number];
      if (!name || phoneWa.length < 9 || !creditLimit || !RFM_SEGMENTS.includes(rfmSegment)) {
        return NextResponse.json(
          { error: "Nama pelanggan, nomor WhatsApp valid (min. 9 digit), dan limit >= 0 wajib diisi." },
          { status: 400 }
        );
      }

      const data = await withUserDbContext(session.userId, async (client) => {
        const dup = await client.query<{ id: string; name: string }>(
          `SELECT id, name FROM public.customers
           WHERE business_id = $1
             AND CASE
                   WHEN REGEXP_REPLACE(COALESCE(phone_wa, ''), '\D', '', 'g') LIKE '0%'
                   THEN '62' || SUBSTRING(REGEXP_REPLACE(COALESCE(phone_wa, ''), '\D', '', 'g') FROM 2)
                   ELSE REGEXP_REPLACE(COALESCE(phone_wa, ''), '\D', '', 'g')
                 END = $2
           LIMIT 1`,
          [session.businessId, phoneWa]
        );
        if (dup.rows[0]) {
          throw {
            code: "P0001",
            message: `Nomor WhatsApp ini sudah terdaftar atas nama member "${dup.rows[0].name}".`,
          };
        }

        const res = await client.query(
          `INSERT INTO public.customers
             (business_id, name, phone_wa, email, address, credit_enabled, credit_limit, rfm_segment)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING *`,
          [
            session.businessId,
            name,
            phoneWa,
            strField(body.email, 160) || null,
            strField(body.address, 300) || null,
            body.creditEnabled === true,
            creditLimit.toFixed(2),
            rfmSegment,
          ]
        );
        return res.rows[0];
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "create_voucher") {
      if (!VOUCHER_ROLES.includes(session.role as (typeof VOUCHER_ROLES)[number])) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const code = strField(body.code, 40).toUpperCase();
      const name = strField(body.name, 140) || null;
      const discountType = body.discountType === "percentage" ? "percentage" : body.discountType === "fixed_amount" ? "fixed_amount" : null;
      const discountValue = parseDecimal(body.discountValue, {
        allowZero: false,
        max: discountType === "percentage" ? new Decimal(100) : undefined,
      });
      const minOrderAmount = parseDecimal(body.minOrderAmount ?? 0);
      const maxDiscountAmount =
        body.maxDiscountAmount !== undefined && body.maxDiscountAmount !== null && body.maxDiscountAmount !== ""
          ? parseDecimal(body.maxDiscountAmount, { allowZero: false })
          : null;
      const startsAt = body.startsAt ? new Date(String(body.startsAt)) : new Date();
      const endsAt = body.endsAt ? new Date(String(body.endsAt)) : null;
      const usageLimit =
        body.usageLimit !== undefined && body.usageLimit !== null && body.usageLimit !== ""
          ? Number(body.usageLimit)
          : null;

      if (
        !code ||
        !discountType ||
        !discountValue ||
        !minOrderAmount ||
        (body.maxDiscountAmount && !maxDiscountAmount) ||
        Number.isNaN(startsAt.getTime()) ||
        !endsAt ||
        Number.isNaN(endsAt.getTime()) ||
        endsAt <= startsAt ||
        (usageLimit !== null && (!Number.isInteger(usageLimit) || usageLimit <= 0))
      ) {
        return NextResponse.json({ error: "Data voucher tidak valid." }, { status: 400 });
      }

      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `INSERT INTO public.vouchers
             (business_id, code, name, discount_type, discount_value, max_discount_amount, min_order_amount, usage_limit, starts_at, ends_at, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE)
           RETURNING *`,
          [
            session.businessId,
            code,
            name,
            discountType,
            discountValue.toFixed(2),
            maxDiscountAmount ? maxDiscountAmount.toFixed(2) : null,
            minOrderAmount.toFixed(2),
            usageLimit,
            startsAt.toISOString(),
            endsAt.toISOString(),
          ]
        );
        return res.rows[0];
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "delete_voucher") {
      if (!VOUCHER_ROLES.includes(session.role as (typeof VOUCHER_ROLES)[number])) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (!isUuid(body.voucherId)) {
        return NextResponse.json({ error: "voucherId tidak valid." }, { status: 400 });
      }
      const deleted = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `DELETE FROM public.vouchers
           WHERE id = $1 AND business_id = $2
           RETURNING id, code`,
          [body.voucherId, session.businessId]
        );
        return res.rows[0] ?? null;
      });
      if (!deleted) {
        return NextResponse.json({ error: "Voucher tidak ditemukan." }, { status: 404 });
      }
      return NextResponse.json({ data: deleted });
    }

    return NextResponse.json({ error: "Action tidak dikenali." }, { status: 400 });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/crm");
  }
}

export async function PATCH(request: Request) {
  const auth = await requireRole(VOUCHER_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body || !isUuid(body.voucherId) || typeof body.isActive !== "boolean") {
    return NextResponse.json({ error: "voucherId dan isActive (boolean) wajib diisi." }, { status: 400 });
  }

  try {
    const updated = await withUserDbContext(session.userId, async (client) => {
      const res = await client.query(
        `UPDATE public.vouchers
         SET is_active = $1
         WHERE id = $2 AND business_id = $3
         RETURNING id, code, is_active`,
        [body.isActive, body.voucherId, session.businessId]
      );
      return res.rows[0] ?? null;
    });
    if (!updated) {
      return NextResponse.json({ error: "Voucher tidak ditemukan." }, { status: 404 });
    }
    return NextResponse.json({ data: updated });
  } catch (err) {
    return pgErrorResponse(err, "PATCH /api/owner/crm");
  }
}
