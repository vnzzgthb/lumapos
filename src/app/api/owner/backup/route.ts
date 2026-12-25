import crypto from "crypto";
import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import { pgErrorResponse, readJson, requireRole } from "@/lib/api/routeHelpers";

const OWNER_ONLY = ["owner"] as const;
const BACKUP_FORMAT = "lumapos-tenant-backup";
const BACKUP_VERSION = 1;

// Urutan parent -> child agar aman saat import (FK terjaga) dan bebas kolom kredensial sensitif.
const BACKUP_TABLES = [
  "outlets",
  "categories",
  "units",
  "products",
  "product_variants",
  "recipes_bom",
  "product_price_tiers",
  "product_uom_conversions",
  "suppliers",
  "customers",
  "ap_ar_ledgers",
  "vouchers",
  "financial_accounts",
  "fixed_assets",
  "expenses",
  "inventory_balances",
  "inventory_batches",
  "cashier_shifts",
  "orders",
  "order_items",
  "order_payments",
  "order_financial_metrics",
  "refunds_voids",
  "approval_requests",
  "journal_entries",
  "journal_lines",
  "shift_cash_logs",
] as const;

type BackupTable = (typeof BACKUP_TABLES)[number];

function computeChecksum(data: Record<string, unknown[]>): string {
  return crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

function isSafeColumn(name: string): boolean {
  return /^[a-z_][a-z0-9_]*$/.test(name);
}

export async function GET() {
  const auth = await requireRole(OWNER_ONLY);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  try {
    const payload = await withUserDbContext(session.userId, async (client) => {
      const bizRes = await client.query<{ name: string }>(
        "SELECT name FROM public.businesses WHERE id = $1 LIMIT 1",
        [session.businessId]
      );
      const businessName = bizRes.rows[0]?.name ?? "UMKM";

      const data: Record<string, unknown[]> = {};
      for (const table of BACKUP_TABLES) {
        const res = await client.query(
          `SELECT * FROM public.${table} WHERE business_id = $1`,
          [session.businessId]
        );
        data[table] = res.rows;
      }

      const checksumSha256 = computeChecksum(data);
      const totalRows = Object.values(data).reduce((s, rows) => s + rows.length, 0);

      return {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        businessId: session.businessId,
        businessName,
        exportedAt: new Date().toISOString(),
        totalRows,
        checksumSha256,
        data,
      };
    });

    const slug = payload.businessName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "usaha";
    const datePart = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="lumapos-backup-${slug}-${datePart}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/backup");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(OWNER_ONLY);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) {
    return NextResponse.json({ error: "File backup JSON tidak valid." }, { status: 400 });
  }

  if (body.format !== BACKUP_FORMAT || body.version !== BACKUP_VERSION) {
    return NextResponse.json(
      { error: "Format file backup tidak dikenali (wajib lumapos-tenant-backup v1)." },
      { status: 400 }
    );
  }

  if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
    return NextResponse.json({ error: "Struktur data backup tidak lengkap." }, { status: 400 });
  }

  const rawData = body.data as Record<string, unknown[]>;
  const expectedChecksum = computeChecksum(rawData);
  if (typeof body.checksumSha256 !== "string" || body.checksumSha256 !== expectedChecksum) {
    return NextResponse.json(
      { error: "Checksum SHA-256 wajib ada dan cocok. File backup mungkin rusak atau telah diubah." },
      { status: 400 }
    );
  }

  try {
    const result = await withUserDbContext(session.userId, async (client) => {
      // Restore the original shift logs after their journal lines, without
      // re-posting a historical expense to a register that is open today.
      await client.query("SET LOCAL app.importing_shift_logs = 'on'");
      const importedCounts: Record<string, number> = {};
      let totalInserted = 0;

      // Daftar user yang ada di DB agar FK cashier_id / created_by tidak gagal saat restore ke akun baru
      const userRes = await client.query<{ id: string }>("SELECT id FROM public.app_users");
      const existingUsers = new Set(userRes.rows.map((u) => u.id));
      const userFkCols = new Set([
        "cashier_id",
        "created_by",
        "approved_by",
        "requested_by",
        "decided_by",
        "assigned_staff_id",
        "conducted_by",
        "sent_by",
        "received_by",
        "revoked_by",
        "invited_by",
      ]);

      for (const table of BACKUP_TABLES) {
        const rows = rawData[table as BackupTable];
        if (!Array.isArray(rows) || rows.length === 0) {
          importedCounts[table] = 0;
          continue;
        }

        // Ambil kolom non-generated beserta tipe datanya (kecualikan GENERATED ALWAYS seperti monthly_depreciation)
        const colRes = await client.query<{ column_name: string; data_type: string }>(
          `SELECT column_name, data_type
           FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = $1
             AND is_generated = 'NEVER'`,
          [table]
        );
        const colTypes = new Map(colRes.rows.map((r) => [r.column_name, r.data_type]));
        let inserted = 0;

        for (const rawRow of rows) {
          if (!rawRow || typeof rawRow !== "object" || Array.isArray(rawRow)) continue;
          const row = { ...(rawRow as Record<string, unknown>) };
          // Paksa business_id milik tenant aktif (mencegah import lintas akun/tenant)
          if (colTypes.has("business_id")) {
            row.business_id = session.businessId;
          }
          // Fallback user FK yang sudah tidak ada di app_users ke Owner yang melakukan restore
          for (const fkCol of userFkCols) {
            if (colTypes.has(fkCol) && typeof row[fkCol] === "string" && !existingUsers.has(row[fkCol] as string)) {
              row[fkCol] = session.userId;
            }
          }

          const cols = Object.keys(row).filter((c) => colTypes.has(c) && isSafeColumn(c));
          if (cols.length === 0) continue;

          const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(", ");
          const values = cols.map((c) => {
            const v = row[c];
            const dt = colTypes.get(c);
            if (v !== null && typeof v === "object") {
              if (dt === "jsonb" || dt === "json" || !Array.isArray(v)) {
                return JSON.stringify(v);
              }
            }
            return v;
          });

          await client.query("SAVEPOINT sp_backup_row");
          try {
            const ins = await client.query(
              `INSERT INTO public.${table} (${cols.join(", ")})
               VALUES (${placeholders})
               ON CONFLICT DO NOTHING`,
              values
            );
            await client.query("RELEASE SAVEPOINT sp_backup_row");
            inserted += ins.rowCount ?? 0;
          } catch (rowErr) {
            await client.query("ROLLBACK TO SAVEPOINT sp_backup_row");
            const pgCode = (rowErr as { code?: string })?.code;
            // Lewati baris anak yatim (23503) jika parent tidak ikut terimpor (mis. akun baru), error lain tetap dilempar
            if (pgCode !== "23503") throw rowErr;
          }
        }

        importedCounts[table] = inserted;
        totalInserted += inserted;
      }

      await client.query(
        `INSERT INTO public.audit_logs
           (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
         VALUES ($1, $2, $3, 'TENANT_BACKUP_IMPORTED', 'businesses', $1, $4::jsonb)`,
        [
          session.businessId,
          session.userId,
          session.role,
          JSON.stringify({ totalInserted, sourceBusinessId: body.businessId ?? null }),
        ]
      );

      return { totalInserted, importedCounts };
    });

    return NextResponse.json({ data: result });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/backup");
  }
}
