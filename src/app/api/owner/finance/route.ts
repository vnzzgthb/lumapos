import { writeOutlet } from "@/lib/api/outletScope";
import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import {
  docCode,
  isDateStr,
  isUuid, ownerPeriod,
  parseDecimal,
  pgErrorResponse,
  readJson,
  requireRole,
  strField,
} from "@/lib/api/routeHelpers";

const FINANCE_ROLES = ["owner", "co_owner_finance"] as const;
const ACCOUNT_TYPES = [
  "cash_drawer",
  "cash_vault",
  "bank",
  "qris_settlement",
  "edc_settlement",
  "ojol_settlement",
  "ewallet",
] as const;
const ENTRY_KINDS = ["opex", "prive", "capital_injection", "other_income"] as const;
const DEFAULT_COA_BY_KIND: Record<(typeof ENTRY_KINDS)[number], string> = {
  opex: "6103",
  prive: "3102",
  capital_injection: "3101",
  other_income: "4201",
};
const VALID_COA_CODE_RE = /^\d{4}$/;
const CASH_ACCOUNT_TYPES = new Set(["cash_drawer", "cash_vault"]);
const wibDateStr = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

export async function GET(request: Request) {
  const auth = await requireRole(FINANCE_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const { searchParams } = new URL(request.url);
  const period = ownerPeriod(searchParams);
  if (!period) return NextResponse.json({ error: "Rentang tanggal tidak valid." }, { status: 400 });
  const rawOutletId = searchParams.get("outletId");
  if (rawOutletId && !isUuid(rawOutletId)) {
    return NextResponse.json({ error: "Cabang tidak valid." }, { status: 400 });
  }
  const filterOutletId = isUuid(rawOutletId) ? rawOutletId : null;

  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      const [accounts, expenses, fixedAssets, apArLedgers] = await Promise.all([
        client.query(
          `SELECT fa.*, o.name AS outlet_name
           FROM public.financial_accounts fa
           LEFT JOIN public.outlets o ON o.id = fa.outlet_id
           WHERE fa.business_id = $1 AND fa.is_active
             AND ($2::uuid IS NULL OR fa.outlet_id = $2::uuid)
           ORDER BY fa.created_at ASC`,
          [session.businessId, filterOutletId]
        ),
        client.query(
          `SELECT e.*, TO_CHAR(e.expense_date, 'YYYY-MM-DD') AS expense_date,
                  fa.name AS account_name, o.name AS outlet_name
           FROM public.expenses e
           JOIN public.financial_accounts fa ON fa.id = e.financial_account_id
           LEFT JOIN public.outlets o ON o.id = e.outlet_id
           WHERE e.business_id = $1
             AND ($2::uuid IS NULL OR e.outlet_id = $2::uuid)
             AND e.expense_date BETWEEN $3::date AND $4::date
           ORDER BY e.expense_date DESC, e.created_at DESC, e.id DESC`,
          [session.businessId, filterOutletId, period.start, period.end]
        ),
        client.query(
          `SELECT fa.*,
                  TO_CHAR(fa.purchase_date, 'YYYY-MM-DD') AS purchase_date,
                  TO_CHAR(fa.last_depreciated_month, 'YYYY-MM-DD') AS last_depreciated_month
           FROM public.fixed_assets fa
           WHERE fa.business_id = $1
             AND ($2::uuid IS NULL OR fa.outlet_id = $2::uuid)
           ORDER BY fa.purchase_date DESC`,
          [session.businessId, filterOutletId]
        ),
        client.query(
          `SELECT l.*,
             TO_CHAR(l.due_date, 'YYYY-MM-DD') AS due_date,
             CASE
               WHEN l.ledger_type = 'ap_supplier' THEN s.name
               ELSE c.name
             END AS party_name
           FROM public.ap_ar_ledgers l
           LEFT JOIN public.suppliers s ON l.ledger_type = 'ap_supplier' AND s.id = l.party_id
           LEFT JOIN public.customers c ON l.ledger_type = 'ar_customer' AND c.id = l.party_id
           WHERE l.business_id = $1
             AND ($2::uuid IS NULL OR l.outlet_id = $2::uuid)
           ORDER BY l.status ASC, l.due_date ASC, l.id`,
          [session.businessId, filterOutletId]
        ),
      ]);

      return {
        accounts: accounts.rows,
        expenses: expenses.rows,
        fixedAssets: fixedAssets.rows,
        apArLedgers: apArLedgers.rows,
      };
    });

    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/finance");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(FINANCE_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });

  const action = body.action;

  try {
    if (action === "create_account") {
      const name = strField(body.name, 120);
      const accountType = body.accountType as (typeof ACCOUNT_TYPES)[number];
      const coaCode = (accountType === "cash_drawer" ? "1101" : accountType === "cash_vault" ? "1102" : accountType === "bank" ? "1103" : "1104");
      const openingBalance = parseDecimal(body.openingBalance ?? 0);
      const isCashType = CASH_ACCOUNT_TYPES.has(accountType);
      const mdrRatePct = isCashType
        ? new Decimal(0)
        : parseDecimal(body.mdrRatePct ?? 0, { max: new Decimal(50) });
      const mdrMinAmount = isCashType ? new Decimal(0) : parseDecimal(body.mdrMinAmount ?? 0);

      if (
        !name ||
        !ACCOUNT_TYPES.includes(accountType) ||
        (body.coaCode != null && body.coaCode !== coaCode) ||
        !openingBalance ||
        !mdrRatePct ||
        !mdrMinAmount
      ) {
        return NextResponse.json({ error: "Data akun keuangan tidak valid." }, { status: 400 });
      }

      const data = await withUserDbContext(session.userId, async (client) => {
        const coaCheck = await client.query(
          "SELECT 1 FROM public.chart_of_accounts WHERE business_id = $1 AND code = $2",
          [session.businessId, coaCode]
        );
        if (coaCheck.rowCount === 0) {
          throw { code: "P0001", message: `Kode CoA ${coaCode} tidak terdaftar pada bagan akun usaha.` };
        }
        const outletId = await writeOutlet(client, session, body.outletId);
        const res = await client.query<{ id: string }>(
          `INSERT INTO public.financial_accounts
             (business_id, outlet_id, coa_code, name, account_type, account_number, bank_or_provider, mdr_rate_pct, mdr_min_amount, current_balance, card_gradient_variant)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING id`,
          [
            session.businessId,
            outletId,
            coaCode,
            name,
            accountType,
            strField(body.accountNumber, 80) || null,
            strField(body.bankOrProvider, 80) || null,
            mdrRatePct.toFixed(2),
            mdrMinAmount.toFixed(2),
            openingBalance.toFixed(2),
            strField(body.cardGradientVariant, 40) || "lavender_orchid",
          ]
        );
        const accountId = res.rows[0].id;

        if (openingBalance.gt(0)) {
          const jRes = await client.query<{ id: string }>(
            `INSERT INTO public.journal_entries
               (business_id, outlet_id, entry_number, reference_type, reference_id, description, created_by)
             VALUES ($1, $2, $3, 'capital', $4, $5, $6)
             RETURNING id`,
            [session.businessId, outletId, docCode("JRN-ACC"), accountId, `Saldo Awal Akun: ${name}`, session.userId]
          );
          await client.query(
            `INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo, financial_account_id)
             VALUES
               ($1, $2, $3, $4, 0.00, 'Saldo awal akun', $5),
               ($1, $2, '3101', 0.00, $4, 'Modal disetor', NULL)`,
            [jRes.rows[0].id, session.businessId, coaCode, openingBalance.toFixed(2), accountId]
          );
        }

        return { id: accountId };
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (action === "update_account_mdr") {
      const allowCustom = body.allowPosQrisMdr;
      if (allowCustom !== undefined && (session.role !== "owner" || typeof allowCustom !== "boolean")) {
        return NextResponse.json({ error: "Izin MDR kasir hanya dapat diatur pemilik." }, { status: 403 });
      }
      const mdrRatePct = parseDecimal(body.mdrRatePct ?? 0, { max: new Decimal(50) });
      const mdrMinAmount = parseDecimal(body.mdrMinAmount ?? 0);
      if (!isUuid(body.accountId) || !mdrRatePct || !mdrMinAmount) {
        return NextResponse.json(
          { error: "accountId, MDR % (0-50), dan batas minimal MDR >= 0 wajib valid." },
          { status: 400 }
        );
      }
      const updated = await withUserDbContext(session.userId, async (client) => {
        const accCheck = await client.query<{ account_type: string; allow_pos_qris_mdr: boolean }>(
          "SELECT account_type, allow_pos_qris_mdr FROM public.financial_accounts WHERE is_active AND id = $1 AND business_id = $2 FOR UPDATE",
          [body.accountId, session.businessId]
        );
        if (!accCheck.rows[0]) return null;
        if (allowCustom !== undefined && accCheck.rows[0].account_type !== "qris_settlement") {
          throw { code: "P0001", message: "Pilih rekening QRIS untuk izin MDR kasir." };
        }
        if (CASH_ACCOUNT_TYPES.has(accCheck.rows[0].account_type) && mdrRatePct.gt(0)) {
          throw { code: "P0001", message: "Akun Kas Tunai (Laci/Brankas) tidak dapat dikenakan biaya MDR." };
        }
        const res = await client.query(
          `UPDATE public.financial_accounts
           SET mdr_rate_pct = $1, mdr_min_amount = $2, allow_pos_qris_mdr = COALESCE($5,allow_pos_qris_mdr)
           WHERE id = $3 AND business_id = $4 AND is_active
           RETURNING id, name, mdr_rate_pct, mdr_min_amount, allow_pos_qris_mdr`,
          [mdrRatePct.toFixed(2), mdrMinAmount.toFixed(2), body.accountId, session.businessId, allowCustom ?? null]
        );
        if (allowCustom !== undefined && allowCustom !== accCheck.rows[0].allow_pos_qris_mdr) {
          await client.query(
            `INSERT INTO public.audit_logs(business_id,actor_id,actor_role,action,entity_name,entity_id,new_data)
             VALUES($1,$2,'owner','QRIS_MDR_PERMISSION','financial_accounts',$3,$4)`,
            [session.businessId, session.userId, body.accountId, { allowPosQrisMdr: allowCustom }]
          );
        }
        return res.rows[0] ?? null;
      });
      if (!updated) return NextResponse.json({ error: "Akun tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: updated });
    }

    if (action === "transfer") {
      const amount = parseDecimal(body.amount, { allowZero: false });
      if (!isUuid(body.fromAccountId) || !isUuid(body.toAccountId) || body.fromAccountId === body.toAccountId || !amount) {
        return NextResponse.json({ error: "Rekening asal, tujuan (berbeda), dan nominal > 0 wajib valid." }, { status: 400 });
      }
      const description = strField(body.description, 240) || "Transfer Antar Akun Kas/Bank";

      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query<{ id: string; account_type: string; current_balance: string; outlet_id: string | null; coa_code: string; name: string }>(
          "SELECT id, coa_code, name, outlet_id, account_type, current_balance FROM public.financial_accounts WHERE is_active AND business_id = $1 AND id = ANY($2::uuid[]) FOR UPDATE",
          [session.businessId, [body.fromAccountId, body.toAccountId]]
        );
        const fromAcc = res.rows.find((r) => r.id === body.fromAccountId);
        const toAcc = res.rows.find((r) => r.id === body.toAccountId);
        if (!fromAcc || !toAcc) throw { code: "P0001", message: "Rekening asal atau tujuan tidak ditemukan." };
        if (fromAcc.account_type === "qris_settlement" && amount.gt(fromAcc.current_balance)) {
          throw { code: "P0001", message: "Pencairan melebihi saldo QRIS bersih. Periksa riwayat pencairan." };
        }
        if (fromAcc.outlet_id !== toAcc.outlet_id) {
          throw {
            code: "P0001",
            message: "Transfer antar rekening hanya dapat dilakukan di dalam cabang yang sama agar neraca tiap cabang tetap seimbang.",
          };
        }

        const amtStr = amount.toFixed(2);
        await client.query(
          "UPDATE public.financial_accounts SET current_balance = current_balance - $1 WHERE id = $2",
          [amtStr, fromAcc.id]
        );
        await client.query(
          "UPDATE public.financial_accounts SET current_balance = current_balance + $1 WHERE id = $2",
          [amtStr, toAcc.id]
        );

        const jRes = await client.query<{ id: string }>(
          `INSERT INTO public.journal_entries
             (business_id, outlet_id, entry_number, reference_type, reference_id, description, created_by)
           VALUES ($1, $2, $3, 'transfer', $4, $5, $6)
           RETURNING id`,
          [session.businessId, fromAcc.outlet_id ?? toAcc.outlet_id, docCode("JRN-TRF"), toAcc.id, `${description} (${fromAcc.name} -> ${toAcc.name})`, session.userId]
        );
        await client.query(
          `INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo, financial_account_id)
           VALUES
             ($1, $2, $3, $5, 0.00, 'Dana masuk transfer', $6),
             ($1, $2, $4, 0.00, $5, 'Dana keluar transfer', $7)`,
          [jRes.rows[0].id, session.businessId, toAcc.coa_code, fromAcc.coa_code, amtStr, toAcc.id, fromAcc.id]
        );

        return { journalEntryId: jRes.rows[0].id, amount: amtStr };
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (action === "create_expense") {
      const entryKind = (body.entryKind ?? "opex") as (typeof ENTRY_KINDS)[number];
      const amount = parseDecimal(body.amount, { allowZero: false });
      const description = strField(body.description, 300);
      if (!ENTRY_KINDS.includes(entryKind) || !isUuid(body.financialAccountId) || !amount || !description) {
        return NextResponse.json({ error: "Data transaksi kas/OPEX tidak lengkap atau tidak valid." }, { status: 400 });
      }
      const coaCode = strField(body.coaCode, 4) || DEFAULT_COA_BY_KIND[entryKind];
      if (!VALID_COA_CODE_RE.test(coaCode) ||
          (entryKind === "opex" ? !/^610[1-8]$/.test(coaCode) : coaCode !== DEFAULT_COA_BY_KIND[entryKind])) {
        return NextResponse.json({ error: "Kode akun tidak sesuai jenis transaksi." }, { status: 400 });
      }
      const expenseDate = isDateStr(body.expenseDate) ? body.expenseDate : wibDateStr();
      const isRecurring = body.isRecurring === true;
      const recurringDay = isRecurring ? Number(body.recurringDayOfMonth) : null;
      if (isRecurring && (!Number.isInteger(recurringDay) || recurringDay! < 1 || recurringDay! > 28)) {
        return NextResponse.json({ error: "recurringDayOfMonth harus 1-28." }, { status: 400 });
      }
      const outletId = isUuid(body.outletId) ? body.outletId : null;

      const data = await withUserDbContext(session.userId, async (client) => {
        const coaCheck = await client.query(
          "SELECT 1 FROM public.chart_of_accounts WHERE business_id = $1 AND code = $2",
          [session.businessId, coaCode]
        );
        if (coaCheck.rowCount === 0) {
          throw { code: "P0001", message: `Kode CoA ${coaCode} tidak terdaftar pada bagan akun usaha.` };
        }
        const accRes = await client.query<{ id: string; coa_code: string; outlet_id: string | null }>(
          "SELECT id, coa_code, outlet_id FROM public.financial_accounts WHERE is_active AND id = $1 AND business_id = $2 FOR UPDATE",
          [body.financialAccountId, session.businessId]
        );
        const acc = accRes.rows[0];
        if (!acc) throw { code: "P0001", message: "Akun keuangan tidak ditemukan." };
        if (outletId && acc.outlet_id !== outletId) {
          throw { code: "P0001", message: "Akun pembayaran harus milik cabang yang sama." };
        }

        const resolvedOutletId = outletId ?? acc.outlet_id;
        const amtStr = amount.toFixed(2);
        const isInflow = entryKind === "capital_injection" || entryKind === "other_income";

        const expRes = await client.query<{ id: string }>(
          `INSERT INTO public.expenses
             (business_id, outlet_id, financial_account_id, coa_code, entry_kind, amount, expense_date, description, receipt_photo_path, is_recurring, recurring_day_of_month, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10, $11, $12)
           RETURNING id`,
          [
            session.businessId,
            resolvedOutletId,
            acc.id,
            coaCode,
            entryKind,
            amtStr,
            expenseDate,
            description,
            strField(body.receiptPhotoPath, 300) || null,
            isRecurring,
            recurringDay,
            session.userId,
          ]
        );
        const expenseId = expRes.rows[0].id;

        await client.query(
          `UPDATE public.financial_accounts
           SET current_balance = current_balance ${isInflow ? "+" : "-"} $1
           WHERE id = $2`,
          [amtStr, acc.id]
        );

        const refType = entryKind === "capital_injection" ? "capital" : entryKind === "prive" ? "prive" : "expense";
        const jRes = await client.query<{ id: string }>(
          `INSERT INTO public.journal_entries
             (business_id, outlet_id, entry_number, entry_date, reference_type, reference_id, description, created_by)
           VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8)
           RETURNING id`,
          [session.businessId, resolvedOutletId, docCode("JRN-FIN"), expenseDate, refType, expenseId, description, session.userId]
        );

        const debitCode = isInflow ? acc.coa_code : coaCode;
        const creditCode = isInflow ? coaCode : acc.coa_code;
        await client.query(
          `INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo, financial_account_id)
           VALUES
             ($1, $2, $3, $5, 0.00, $6, $7),
             ($1, $2, $4, 0.00, $5, $6, $8)`,
          [jRes.rows[0].id, session.businessId, debitCode, creditCode, amtStr, description, isInflow ? acc.id : null, isInflow ? null : acc.id]
        );

        return { id: expenseId };
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (action === "create_asset") {
      const assetName = strField(body.assetName, 140);
      const assetCode = strField(body.assetCode, 60) || docCode("AST");
      const purchaseDate = isDateStr(body.purchaseDate) ? body.purchaseDate : wibDateStr();
      const acquisitionCost = parseDecimal(body.acquisitionCost, { allowZero: false });
      const salvageValue = parseDecimal(body.salvageValue ?? 0);
      const usefulLifeMonths = Number(body.usefulLifeMonths);

      if (
        !assetName ||
        !acquisitionCost ||
        !salvageValue ||
        salvageValue.gt(acquisitionCost) ||
        !Number.isInteger(usefulLifeMonths) ||
        usefulLifeMonths <= 0
      ) {
        return NextResponse.json({ error: "Data aset tetap tidak valid." }, { status: 400 });
      }
      const outletId = isUuid(body.outletId) ? body.outletId : null;
      if (!isUuid(body.financialAccountId)) {
        return NextResponse.json({ error: "Pilih rekening pembayaran aset agar pembelian tercatat di jurnal." }, { status: 400 });
      }
      const data = await withUserDbContext(session.userId, async (client) => {
        const { rows: [payAcc] } = await client.query<{ id: string; coa_code: string; outlet_id: string | null }>(
          "SELECT id, coa_code, outlet_id FROM public.financial_accounts WHERE is_active AND id = $1 AND business_id = $2 FOR UPDATE",
          [body.financialAccountId, session.businessId]
        );
        if (!payAcc?.outlet_id || (outletId && payAcc.outlet_id !== outletId)) {
          throw { code: "P0001", message: "Rekening pembayaran aset harus aktif dan milik cabang yang sama." };
        }
        const resolvedOutletId = await writeOutlet(client, session, payAcc.outlet_id);

        const res = await client.query<{ id: string }>(
          `INSERT INTO public.fixed_assets
             (business_id, outlet_id, asset_name, asset_code, purchase_date, acquisition_cost, salvage_value, useful_life_months)
           VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8)
           RETURNING id`,
          [
            session.businessId,
            resolvedOutletId,
            assetName,
            assetCode,
            purchaseDate,
            acquisitionCost.toFixed(2),
            salvageValue.toFixed(2),
            usefulLifeMonths,
          ]
        );
        const assetId = res.rows[0].id;

        const amtStr = acquisitionCost.toFixed(2);
        await client.query(
          "UPDATE public.financial_accounts SET current_balance = current_balance - $1 WHERE id = $2",
          [amtStr, payAcc.id]
        );
        const jRes = await client.query<{ id: string }>(
          `INSERT INTO public.journal_entries
             (business_id, outlet_id, entry_number, entry_date, reference_type, reference_id, description, created_by)
           VALUES ($1, $2, $3, $4::date, 'manual', $5, $6, $7)
           RETURNING id`,
          [session.businessId, resolvedOutletId, docCode("JRN-AST"), purchaseDate, assetId, `Pembelian Aset: ${assetName}`, session.userId]
        );
        await client.query(
          `INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo, financial_account_id)
           VALUES
             ($1, $2, '1301', $4, 0.00, 'Perolehan aset tetap', NULL),
             ($1, $2, $3, 0.00, $4, 'Pembayaran aset tetap', $5)`,
          [jRes.rows[0].id, session.businessId, payAcc.coa_code, amtStr, payAcc.id]
        );

        return { id: assetId, assetCode };
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (action === "settle_apar") {
      const amount = parseDecimal(body.amount, { allowZero: false });
      if (!isUuid(body.ledgerId) || !isUuid(body.financialAccountId) || !amount) {
        return NextResponse.json({ error: "ledgerId, financialAccountId, dan nominal > 0 wajib valid." }, { status: 400 });
      }

      const data = await withUserDbContext(session.userId, async (client) => {
        const lRes = await client.query<{
          id: string;
          outlet_id: string | null;
          ledger_type: "ap_supplier" | "ar_customer";
          party_id: string;
          original_amount: string;
          paid_amount: string;
          remaining_amount: string;
        }>(
          "SELECT id, outlet_id, ledger_type, party_id, original_amount, paid_amount, remaining_amount FROM public.ap_ar_ledgers WHERE id = $1 AND business_id = $2 FOR UPDATE",
          [body.ledgerId, session.businessId]
        );
        const ledger = lRes.rows[0];
        if (!ledger) throw { code: "P0001", message: "Tagihan AP/AR tidak ditemukan." };

        const remaining = new Decimal(ledger.remaining_amount);
        if (amount.gt(remaining)) {
          throw { code: "P0001", message: "Nominal pembayaran melebihi sisa tagihan." };
        }
        const accRes = await client.query<{ id: string; coa_code: string; outlet_id: string | null }>(
          "SELECT id, coa_code, outlet_id FROM public.financial_accounts WHERE is_active AND id = $1 AND business_id = $2 FOR UPDATE",
          [body.financialAccountId, session.businessId]
        );
        const acc = accRes.rows[0];
        if (!acc) throw { code: "P0001", message: "Akun kas/bank tidak ditemukan." };
        if (acc.outlet_id !== ledger.outlet_id) {
          throw {
            code: "P0001",
            message: "Rekening pembayaran harus milik cabang yang sama dengan tagihan AP/AR ini.",
          };
        }

        const amtStr = amount.toFixed(2);
        const newPaid = new Decimal(ledger.paid_amount).plus(amount);
        const nextStatus = newPaid.gte(ledger.original_amount) ? "paid" : "partial";
        const isAp = ledger.ledger_type === "ap_supplier";

        await client.query(
          "UPDATE public.ap_ar_ledgers SET paid_amount = $1, status = $2 WHERE id = $3",
          [newPaid.toFixed(2), nextStatus, ledger.id]
        );
        await client.query(
          `UPDATE public.financial_accounts
           SET current_balance = current_balance ${isAp ? "-" : "+"} $1
           WHERE id = $2`,
          [amtStr, acc.id]
        );
        if (!isAp) {
          await client.query(
            "UPDATE public.customers SET current_debt = GREATEST(0, current_debt - $1) WHERE id = $2 AND business_id = $3",
            [amtStr, ledger.party_id, session.businessId]
          );
        }

        const jRes = await client.query<{ id: string }>(
          `INSERT INTO public.journal_entries
             (business_id, outlet_id, entry_number, reference_type, reference_id, description, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [
            session.businessId,
            ledger.outlet_id,
            docCode(isAp ? "JRN-AP" : "JRN-AR"),
            isAp ? "ap_payment" : "ar_payment",
            ledger.id,
            isAp ? "Pelunasan Hutang Supplier (AP)" : "Pembayaran Piutang Kasbon (AR)",
            session.userId,
          ]
        );
        await client.query(
          `INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo, financial_account_id)
           VALUES
             ($1, $2, $3, $5, 0.00, $6, $7),
             ($1, $2, $4, 0.00, $5, $6, $8)`,
          [
            jRes.rows[0].id,
            session.businessId,
            isAp ? "2101" : acc.coa_code,
            isAp ? acc.coa_code : "1105",
            amtStr,
            isAp ? "Pelunasan AP supplier" : "Penerimaan AR pelanggan",
            isAp ? null : acc.id,
            isAp ? acc.id : null,
          ]
        );

        return { id: ledger.id, status: nextStatus, paidAmount: newPaid.toFixed(2) };
      });
      return NextResponse.json({ data });
    }

    if (action === "run_depreciation") {
      const defaultMonth = `${wibDateStr().slice(0, 7)}-01`;
      const runMonth = body.runMonth ? String(body.runMonth) : defaultMonth;
      if (!isDateStr(runMonth)) {
        return NextResponse.json({ error: "Format runMonth harus YYYY-MM-DD." }, { status: 400 });
      }
      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query<{ depreciated_count: number }>(
          "SELECT public.run_monthly_asset_depreciation_for_business($1, $2::date) AS depreciated_count",
          [session.businessId, runMonth]
        );
        return { depreciatedCount: res.rows[0]?.depreciated_count ?? 0, runMonth };
      });
      return NextResponse.json({ data });
    }

    return NextResponse.json({ error: "Action tidak dikenali." }, { status: 400 });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/finance");
  }
}
