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
  "vouchers",
  "financial_accounts",
  "fixed_assets",
  "expenses",
  "inventory_balances",
  "orders",
  "order_items",
  "order_payments",
  "journal_entries",
  "journal_lines",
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
    const datePart = new Date().toISOString().slice(0, 10);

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
  if (body.checksumSha256 && body.checksumSha256 !== expectedChecksum) {
    return NextResponse.json(
      { error: "Checksum SHA-256 tidak cocok. File backup mungkin rusak atau telah diubah." },
      { status: 400 }
    );
  }

  try {
    const result = await withUserDbContext(session.userId, async (client) => {
      const importedCounts: Record<string, number> = {};
      let totalInserted = 0;

      for (const table of BACKUP_TABLES) {
        const rows = rawData[table as BackupTable];
        if (!Array.isArray(rows) || rows.length === 0) {
          importedCounts[table] = 0;
          continue;
        }

        // Ambil kolom valid dari skema PostgreSQL agar aman dari injeksi nama kolom
        const colRes = await client.query<{ column_name: string }>(
          `SELECT column_name
           FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = $1`,
          [table]
        );
        const validCols = new Set(colRes.rows.map((r) => r.column_name));
        let inserted = 0;

        for (const rawRow of rows) {
          if (!rawRow || typeof rawRow !== "object" || Array.isArray(rawRow)) continue;
          const row = { ...(rawRow as Record<string, unknown>) };
          // Paksa business_id milik tenant aktif (mencegah import lintas akun/tenant)
          if (validCols.has("business_id")) {
            row.business_id = session.businessId;
          }

          const cols = Object.keys(row).filter((c) => validCols.has(c) && isSafeColumn(c));
          if (cols.length === 0) continue;

          const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(", ");
          const values = cols.map((c) => {
            const v = row[c];
            if (v !== null && typeof v === "object" && !Array.isArray(v)) {
              return JSON.stringify(v);
            }
            return v;
          });

          const ins = await client.query(
            `INSERT INTO public.${table} (${cols.join(", ")})
             VALUES (${placeholders})
             ON CONFLICT DO NOTHING`,
            values
          );
          inserted += ins.rowCount ?? 0;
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
