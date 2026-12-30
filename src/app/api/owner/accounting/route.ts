import { reconciledStatements } from "@/lib/db/reconciliation";
import { writeOutlet } from "@/lib/api/outletScope";
import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import {
  docCode,
  isDateStr,
  isUuid,
  parseDecimal,
  pgErrorResponse,
  readJson,
  requireRole,
  strField,
} from "@/lib/api/routeHelpers";

const FINANCE_ROLES = ["owner", "co_owner_finance"] as const;
const COA_CODE_RE = /^\d{4}$/;
const wibDateStr = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

export async function GET(request: Request) {
  const auth = await requireRole(FINANCE_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const { searchParams } = new URL(request.url);
  const defaultEnd = wibDateStr();
  const defaultStart = `${defaultEnd.slice(0, 7)}-01`;
  const startParam = searchParams.get("startDate");
  const endParam = searchParams.get("endDate");
  const rawOutletId = searchParams.get("outletId");
  const page = Number(searchParams.get("page") ?? 1);
  const summaryOnly = searchParams.get("view") === "summary";
  if ((rawOutletId !== null && !isUuid(rawOutletId)) || !Number.isSafeInteger(page) || page < 1 ||
      (startParam !== null && !isDateStr(startParam)) || (endParam !== null && !isDateStr(endParam))) {
    return NextResponse.json({ error: "Periode, cabang atau halaman tidak valid." }, { status: 400 });
  }
  const filterOutletId = rawOutletId;
  const rawStart = isDateStr(startParam) ? startParam : defaultStart;
  const rawEnd = isDateStr(endParam) ? endParam : defaultEnd;
  const [startDate, endDate] = rawStart <= rawEnd ? [rawStart, rawEnd] : [rawEnd, rawStart];

  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      const params = [session.businessId, startDate, endDate, filterOutletId];
      let statements: Record<string, unknown> = {};
      if (summaryOnly || page === 1) {
        const result = await client.query(
          searchParams.get("integrity") === "1" ? reconciledStatements :
          "SELECT public.get_financial_statements($1, $2::date, $3::date, $4::uuid) AS statements",
          params
        );
        statements = result.rows[0]?.statements;
        if (!statements?.cash_flow || statements.journal_count == null) {
          throw { code: "P0001", message: "Periksa migrasi database 07 dan 08." };
        }
        if (summaryOnly) return statements;
      }

      const journals = await client.query(
        `SELECT je.id,
                COALESCE(je.entry_number, 'JRN-' || UPPER(SUBSTRING(je.id::text FROM 1 FOR 6))) AS entry_number,
                je.entry_date::text AS entry_date,
                je.reference_type,
                je.description,
                COALESCE((
                  SELECT jsonb_agg(jsonb_build_object(
                    'accountCode', jl.account_code,
                    'debit', jl.debit,
                    'credit', jl.credit,
                    'memo', jl.memo
                  ) ORDER BY jl.debit DESC, jl.account_code ASC, jl.id)
                  FROM public.journal_lines jl
                  WHERE jl.journal_entry_id = je.id AND jl.business_id = je.business_id
                ), '[]'::jsonb) AS lines
         FROM public.journal_entries je
         WHERE je.business_id = $1
           AND je.entry_date BETWEEN $2::date AND $3::date
           AND ($4::uuid IS NULL OR je.outlet_id = $4::uuid)
         ORDER BY je.entry_date DESC, je.created_at DESC, je.id DESC
         LIMIT 200 OFFSET ($5::bigint - 1) * 200`,
        [...params, page]
      );
      return { ...statements, journals: journals.rows };
    });

    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/accounting");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(FINANCE_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body || !Array.isArray(body.lines)) {
    return NextResponse.json({ error: "Payload jurnal tidak valid." }, { status: 400 });
  }

  const description = strField(body.description, 240) || "Jurnal Penyesuaian Manual";
  const entryDate = isDateStr(body.entryDate) ? body.entryDate : wibDateStr();
  if (body.outletId != null && !isUuid(body.outletId)) {
    return NextResponse.json({ error: "Cabang tidak valid." }, { status: 400 });
  }

  const parsedLines: { accountCode: string; accountId: string | null; debit: Decimal; credit: Decimal; memo: string | null }[] = [];
  let totalDr = new Decimal(0);
  let totalCr = new Decimal(0);

  for (const raw of body.lines) {
    if (!raw || typeof raw !== "object") {
      return NextResponse.json({ error: "Format baris jurnal tidak valid." }, { status: 400 });
    }
    const ln = raw as Record<string, unknown>;
    const accountCode = strField(ln.accountCode, 4);
    const debit = parseDecimal(ln.debit ?? 0);
    const credit = parseDecimal(ln.credit ?? 0);
    if (!COA_CODE_RE.test(accountCode) || !debit || !credit) {
      return NextResponse.json({ error: "Kode akun CoA atau nominal baris jurnal tidak valid." }, { status: 400 });
    }
    if (debit.gt(0) && credit.gt(0)) {
      return NextResponse.json({ error: "Satu baris jurnal tidak boleh mengisi Debit dan Kredit sekaligus." }, { status: 400 });
    }
    if (debit.isZero() && credit.isZero()) continue;

    const needsAccount = /^110[1-4]$/.test(accountCode);
    const accountId = isUuid(ln.financialAccountId) ? ln.financialAccountId.toLowerCase() : null;
    if (needsAccount ? !accountId : ln.financialAccountId != null) {
      return NextResponse.json({ error: "Pilih rekening cabang yang sesuai untuk setiap baris kas, bank atau settlement." }, { status: 400 });
    }

    totalDr = totalDr.plus(debit);
    totalCr = totalCr.plus(credit);
    parsedLines.push({
      accountCode,
      accountId,
      debit,
      credit,
      memo: strField(ln.memo, 160) || null,
    });
  }

  if (parsedLines.length < 2 || totalDr.lte(0) || !totalDr.equals(totalCr)) {
    return NextResponse.json(
      { error: "Jurnal wajib minimal 2 baris dan total Debit harus sama persis dengan total Kredit." },
      { status: 400 }
    );
  }

  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      // Validasi semua kode CoA terdaftar pada bagan akun bisnis agar Neraca tidak korup
      const uniqueCodes = Array.from(new Set(parsedLines.map((l) => l.accountCode)));
      const coaRes = await client.query<{ code: string }>(
        "SELECT code FROM public.chart_of_accounts WHERE business_id = $1 AND code = ANY($2::text[])",
        [session.businessId, uniqueCodes]
      );
      const validCodes = new Set(coaRes.rows.map((r) => r.code));
      const invalidCode = uniqueCodes.find((c) => !validCodes.has(c));
      if (invalidCode) {
        throw {
          code: "P0001",
          message: `Kode akun CoA ${invalidCode} tidak terdaftar pada bagan akun SAK EMKM usaha ini.`,
        };
      }

      // Lock all target accounts in a consistent order before posting either side.
      const ids = parsedLines.flatMap(line => line.accountId ? [line.accountId] : []);
      let outletId: string | null = session.outletId ?? null;
      if (ids.length) {
        const accounts = await client.query<{ id: string; outlet_id: string | null; coa_code: string }>(
          `SELECT id, outlet_id, coa_code FROM public.financial_accounts
           WHERE business_id=$1 AND is_active AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE`,
          [session.businessId, ids]
        );
        outletId = await writeOutlet(client, session, body.outletId ?? accounts.rows[0]?.outlet_id);
        const byId = new Map(accounts.rows.map(a => [a.id, a]));
        for (const line of parsedLines) {
          if (!line.accountId) continue;
          const account = byId.get(line.accountId);
          if (!account || account.outlet_id !== outletId || account.coa_code !== line.accountCode) {
            throw { code: "P0001", message: "Rekening jurnal harus aktif, sesuai kode akun dan berada di cabang yang sama." };
          }
        }
      } else if (body.outletId != null) {
        outletId = await writeOutlet(client, session, body.outletId);
      }

      const entryNumber = docCode("JRN-MNL");
      const jRes = await client.query<{ id: string }>(
        `INSERT INTO public.journal_entries
           (business_id, outlet_id, entry_number, entry_date, reference_type, description, created_by)
         VALUES ($1, $2, $3, $4::date, 'manual', $5, $6)
         RETURNING id`,
        [session.businessId, outletId, entryNumber, entryDate, description, session.userId]
      );
      const journalId = jRes.rows[0].id;

      for (const ln of parsedLines) {
        if (ln.accountId) {
          await client.query(
            `UPDATE public.financial_accounts SET current_balance = current_balance + $1::numeric
             WHERE id=$2 AND business_id=$3`,
            [ln.debit.minus(ln.credit).toFixed(2), ln.accountId, session.businessId]
          );
        }
        // The existing drawer trigger also links the movement to the active shift.
        await client.query(
          `INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo, financial_account_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [journalId, session.businessId, ln.accountCode, ln.debit.toFixed(2), ln.credit.toFixed(2), ln.memo, ln.accountId]
        );
      }

      return { id: journalId, entryNumber };
    });

    return NextResponse.json({ data }, { status: 201 });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/accounting");
  }
}
