import { authQuery } from "@/lib/db/pool";
import { active as activeAccount } from "@/lib/auth/accounts";
import crypto from "crypto";
import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import {
  getSessionCookieOptions,
  LAST_ACTIVE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  getServerSession,
  signSessionToken,
} from "@/lib/auth/session";
import { extractClientIp } from "@/lib/auth/rateLimit";
import { markSessionRevoked } from "@/lib/api/routeHelpers";
import { withUserDbContext } from "@/lib/db/pool";

const BUSINESS_TYPES = ["retail", "fnb", "service", "wholesale", "hybrid"] as const;
const TAX_ENTITY_TYPES = ["individual", "corporate"] as const;
const COSTING_METHODS = ["moving_average", "fifo"] as const;
const MAX_MONEY = new Decimal("999999999999999.99");

type BusinessType = (typeof BUSINESS_TYPES)[number];
type TaxEntityType = (typeof TAX_ENTITY_TYPES)[number];
type CostingMethod = (typeof COSTING_METHODS)[number];

function parseDecimalField(
  raw: unknown,
  label: string,
  max: Decimal
): { ok: true; value: Decimal } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: new Decimal(0) };
  }
  if (typeof raw !== "number" && typeof raw !== "string") {
    return { ok: false, error: `${label} tidak valid.` };
  }
  const str = String(raw).trim();
  if (!str) {
    return { ok: true, value: new Decimal(0) };
  }
  try {
    const val = new Decimal(str);
    if (!val.isFinite() || val.isNegative()) {
      return { ok: false, error: `${label} harus berupa angka >= 0.` };
    }
    if (val.decimalPlaces() > 2) {
      return { ok: false, error: `${label} maksimal 2 angka di belakang koma.` };
    }
    if (val.gt(max)) {
      return { ok: false, error: `${label} melebihi batas maksimum.` };
    }
    return { ok: true, value: val };
  } catch {
    return { ok: false, error: `${label} harus berupa angka yang valid.` };
  }
}

export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session || (process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW!=="true" && !(await activeAccount(session)))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.businessId || session.isPlatformAdmin) {
    return NextResponse.json(
      { error: "Akun Anda sudah terdaftar pada sebuah usaha." },
      { status: 409 }
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });
  }

  const businessName = typeof body.businessName === "string" ? body.businessName.trim() : "";
  const businessType = body.businessType as BusinessType;
  const taxEntityType = body.taxEntityType as TaxEntityType;
  const costingMethod = body.costingMethod as CostingMethod;
  const outletName = typeof body.outletName === "string" ? body.outletName.trim() : "";
  const outletCode =
    typeof body.outletCode === "string" ? body.outletCode.trim().toUpperCase() : "";

  if (businessName.length < 2 || businessName.length > 120) {
    return NextResponse.json(
      { error: "Nama usaha wajib 2 sampai 120 karakter." },
      { status: 400 }
    );
  }
  if (!BUSINESS_TYPES.includes(businessType)) {
    return NextResponse.json({ error: "Tipe usaha tidak valid." }, { status: 400 });
  }
  if (!TAX_ENTITY_TYPES.includes(taxEntityType)) {
    return NextResponse.json({ error: "Tipe entitas pajak tidak valid." }, { status: 400 });
  }
  if (!COSTING_METHODS.includes(costingMethod)) {
    return NextResponse.json({ error: "Metode HPP tidak valid." }, { status: 400 });
  }
  if (outletName.length < 2 || outletName.length > 100) {
    return NextResponse.json(
      { error: "Nama cabang pertama wajib 2 sampai 100 karakter." },
      { status: 400 }
    );
  }
  if (!/^[A-Z0-9_-]{2,20}$/.test(outletCode)) {
    return NextResponse.json(
      { error: "Kode cabang harus 2-20 karakter (huruf besar, angka, - atau _)." },
      { status: 400 }
    );
  }

  const taxRateRes = parseDecimalField(body.taxRate, "Tarif pajak", new Decimal(100));
  if (!taxRateRes.ok) {
    return NextResponse.json({ error: taxRateRes.error }, { status: 400 });
  }
  const cashRes = parseDecimalField(body.initialCash, "Saldo awal Kas Laci", MAX_MONEY);
  if (!cashRes.ok) {
    return NextResponse.json({ error: cashRes.error }, { status: 400 });
  }
  const bankRes = parseDecimalField(body.initialBank, "Saldo awal Rekening Bank", MAX_MONEY);
  if (!bankRes.ok) {
    return NextResponse.json({ error: bankRes.error }, { status: 400 });
  }

  const initialCash = cashRes.value;
  const initialBank = bankRes.value;
  const totalCapital = initialCash.plus(initialBank);
  if (totalCapital.gt("9999999999999999.99")) {
    return NextResponse.json(
      { error: "Total modal awal melebihi batas kolom NUMERIC(18,2)." },
      { status: 400 }
    );
  }

  const enabledModes =
    businessType === "hybrid"
      ? ["retail", "fnb", "wholesale", "service"]
      : [businessType];

  try {
    const result = await withUserDbContext(session.userId, async (client) => {
      const existing = await client.query<{ business_id: string }>(
        `SELECT business_id
         FROM public.staff_memberships
         WHERE user_id = $1 AND is_active = TRUE
         LIMIT 1`,
        [session.userId]
      );
      if (existing.rows[0]) {
        return null;
      }

      // Generate UUID upfront so INSERT avoids RETURNING before AFTER INSERT trigger seeds owner membership for RLS.
      const businessId = crypto.randomUUID();
      const codePrefix = outletCode.replace(/[^A-Z0-9]/g, "").slice(0, 3) || "LMP";
      const storeCode = `${codePrefix}${crypto.randomBytes(2).toString("hex").toUpperCase().slice(0, 3)}`;
      await client.query(
        `INSERT INTO public.businesses
           (id, name, store_code, business_type, tax_entity_type, costing_method, owner_user_id)
         VALUES ($1, $2, $3, $4, $5, $6::public.costing_method, $7)`,
        [businessId, businessName, storeCode, businessType, taxEntityType, costingMethod, session.userId]
      );

      const outletRes = await client.query<{ id: string }>(
        `INSERT INTO public.outlets (business_id, name, code, tax_rate, enabled_modes)
         VALUES ($1, $2, $3, $4, $5::text[])
         RETURNING id`,
        [businessId, outletName, outletCode, taxRateRes.value.toFixed(2), enabledModes]
      );
      const outletId = outletRes.rows[0].id;

      const memberUpdate = await client.query(
        `UPDATE public.staff_memberships
         SET outlet_id = $1
         WHERE business_id = $2 AND user_id = $3`,
        [outletId, businessId, session.userId]
      );
      if (memberUpdate.rowCount === 0) {
        throw new Error("Keanggotaan owner gagal dibuat oleh trigger database.");
      }

      const initialCashStr = initialCash.toFixed(2);
      const initialBankStr = initialBank.toFixed(2);

      const openingAccounts = await client.query<{id:string; coa_code:string}>(
        `INSERT INTO public.financial_accounts
           (business_id, outlet_id, coa_code, name, account_type, mdr_rate_pct, mdr_min_amount, current_balance, card_gradient_variant)
         VALUES
           ($1, $2, '1101', 'Kas Laci', 'cash_drawer', 0.00, 0.00, $3, 'lavender_orchid'),
           ($1, $2, '1103', 'Rekening Bank', 'bank', 0.00, 0.00, $4, 'periwinkle_lavender'),
           ($1, $2, '1104', 'QRIS Toko', 'qris_settlement', 0.30, 500000.00, 0.00, 'lilac_pink') RETURNING id, coa_code`,
        [businessId, outletId, initialCashStr, initialBankStr]
      );

      if (totalCapital.gt(0)) {
        const journalRes = await client.query<{ id: string }>(
          `INSERT INTO public.journal_entries
             (business_id, outlet_id, entry_number, reference_type, reference_id, description, created_by)
           VALUES ($1, $2, 'JRN-OPEN-001', 'capital', $1, 'Modal Awal Usaha (Onboarding)', $3)
           RETURNING id`,
          [businessId, outletId, session.userId]
        );
        const journalEntryId = journalRes.rows[0].id;

        if (initialCash.gt(0)) {
          await client.query(
            `INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
             VALUES ($1, $2, '1101', $3, 0.00, 'Saldo awal Kas Laci')`,
            [journalEntryId, businessId, initialCashStr]
          );
        }
        if (initialBank.gt(0)) {
          const bank = openingAccounts.rows.find(row => row.coa_code === "1103");
          if (!bank) throw new Error("Rekening saldo awal belum tersedia.");
          await client.query(
            `INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo, financial_account_id)
             VALUES ($1, $2, '1103', $3, 0.00, 'Saldo awal Rekening Bank', $4)`,
            [journalEntryId, businessId, initialBankStr, bank.id]
          );
        }
        await client.query(
          `INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
           VALUES ($1, $2, '3101', 0.00, $3, 'Modal disetor awal pemilik')`,
          [journalEntryId, businessId, totalCapital.toFixed(2)]
        );
      }

      // Catat active_sessions untuk sesi pertama pasca-onboarding agar muncul di Security Hub & Single-Device Login
      const ua = request.headers.get("user-agent") || "Unknown Device";
      const clientIp = extractClientIp(request);
      const revokedOld = await client.query<{ id: string }>(
        `UPDATE public.active_sessions
         SET is_revoked = TRUE
         WHERE user_id = $1 AND is_revoked = FALSE
         RETURNING id`,
        [session.userId]
      );
      for (const r of revokedOld.rows) {
        markSessionRevoked(r.id);
      }
      const sesRow = await client.query<{ id: string }>(
        `INSERT INTO public.active_sessions
           (business_id, user_id, outlet_id, device_fingerprint, device_name, ip_address, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [
          businessId,
          session.userId,
          outletId,
          `owner-${session.userId.slice(0, 8)}`,
          ua.slice(0, 60),
          clientIp,
          ua,
        ]
      );

      return { businessId, outletId, sessionId: sesRow.rows[0]?.id ?? null };
    });

    if (!result) {
      return NextResponse.json(
        { error: "Akun Anda sudah terdaftar pada sebuah usaha." },
        { status: 409 }
      );
    }

    if(session.sessionId) await authQuery("UPDATE public.auth_devices SET revoked_at=now() WHERE id=$1 AND user_id=$2",[session.sessionId,session.userId]);
    const token = await signSessionToken({
      userId: session.userId,
      email: session.email,
      fullName: session.fullName,
      role: "owner",
      businessId: result.businessId,
      outletId: result.outletId,
      sessionId: result.sessionId ?? session.sessionId ?? null,
      isPlatformAdmin: false,
    });

    const cookieOpts = getSessionCookieOptions(request);
    const response = NextResponse.json({ data: result }, { status: 201 });
    response.cookies.set(SESSION_COOKIE_NAME, token, cookieOpts);
    response.cookies.set(LAST_ACTIVE_COOKIE_NAME, String(Date.now()), cookieOpts);
    return response;
  } catch {
    console.error("Onboarding Error");
    return NextResponse.json(
      { error: "Gagal menyimpan setup usaha ke database." },
      { status: 500 }
    );
  }
}
