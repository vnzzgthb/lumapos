import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import { checkTenantAccessByBusinessId } from "@/lib/auth/platformAdmin";
import {
  isUuid,
  markSessionRevoked,
  parseDecimal,
  pgErrorResponse,
  readJson,
  requireRole,
  strField,
  type StaffRole,
} from "@/lib/api/routeHelpers";

const GET_ROLES = ["owner", "co_owner_finance", "outlet_manager"] as const;
const POST_ROLES = ["owner", "co_owner_finance", "outlet_manager"] as const;
const INVITE_ROLES = ["owner", "outlet_manager"] as const;
const ALL_STAFF_ROLES: readonly StaffRole[] = [
  "owner",
  "co_owner_finance",
  "outlet_manager",
  "cashier",
  "warehouse_staff",
];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET(request: Request) {
  const auth = await requireRole(GET_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const searchParams = new URL(request.url).searchParams;
  const rawMonth = searchParams.get("month") ?? "";
  const rawOutletId = searchParams.get("outletId");
  const canSwitchOutlet = session.role === "owner" || session.role === "co_owner_finance";
  const filterOutletId = canSwitchOutlet
    ? isUuid(rawOutletId)
      ? rawOutletId
      : null
    : isUuid(session.outletId)
    ? session.outletId
    : null;
  const wibToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  const defaultMonth = wibToday.slice(0, 7);
  const periodMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth) ? rawMonth : defaultMonth;
  const monthStart = `${periodMonth}-01`;

  try {
    const [data, tenantAccess] = await Promise.all([
      withUserDbContext(session.userId, async (client) => {
        const [bizRes, outlets, memberships, invitations, shiftLogs, monthShifts, payrollAdjustments] =
          await Promise.all([
            client.query<{ id: string; name: string; store_code: string | null }>(
              `SELECT id, name, store_code FROM public.businesses WHERE id = $1 LIMIT 1`,
              [session.businessId]
            ),
            client.query(
              `SELECT id, name, code, phone, address, invoice_prefix, receipt_footer,
                      google_review_url, qris_image_path, receipt_logo_path, tax_rate, tax_inclusive,
                      service_charge_rate, enabled_modes, geofence_enabled, geofence_lat,
                      geofence_lng, geofence_radius_m, shift_start_time, late_tolerance_minutes,
                      late_penalty_amount, is_active, created_at
               FROM public.outlets
               WHERE business_id = $1
               ORDER BY created_at ASC`,
              [session.businessId]
            ),
            // Exclude pin_hash value from API output, expose live shift, attendance, and payroll stats.
            client.query(
              `SELECT sm.id, sm.outlet_id, o.name AS outlet_name, sm.user_id,
                      COALESCE(up.full_name, au.full_name) AS full_name,
                      COALESCE(up.email, au.email) AS email,
                      up.avatar_url, sm.role,
                      sm.max_discount_pct, sm.base_salary, sm.is_active,
                      (sm.pin_hash IS NOT NULL) AS has_pin,
                      au.last_login_at,
                      (
                        SELECT COUNT(*)::int
                        FROM public.active_sessions s
                        WHERE s.business_id = sm.business_id
                          AND s.user_id = sm.user_id
                          AND s.is_revoked = FALSE
                      ) AS active_sessions_count,
                      (
                        SELECT COUNT(*)::int
                        FROM public.cashier_shifts cs
                        WHERE cs.business_id = sm.business_id
                          AND cs.cashier_id = sm.user_id
                          AND cs.opened_at >= ($2::date)
                          AND cs.opened_at < ($2::date + INTERVAL '1 month')
                      ) AS shifts_this_month,
                      EXISTS (
                        SELECT 1
                        FROM public.cashier_shifts cs
                        WHERE cs.business_id = sm.business_id
                          AND cs.cashier_id = sm.user_id
                          AND cs.status = 'open'
                      ) AS is_on_shift,
                      (
                        SELECT cs.opened_at
                        FROM public.cashier_shifts cs
                        WHERE cs.business_id = sm.business_id AND cs.cashier_id = sm.user_id
                        ORDER BY cs.opened_at DESC LIMIT 1
                      ) AS last_shift_opened_at,
                      (
                        SELECT cs.checkin_selfie_path
                        FROM public.cashier_shifts cs
                        WHERE cs.business_id = sm.business_id AND cs.cashier_id = sm.user_id
                        ORDER BY cs.opened_at DESC LIMIT 1
                      ) AS last_selfie_path,
                      (
                        SELECT cs.checkin_lat
                        FROM public.cashier_shifts cs
                        WHERE cs.business_id = sm.business_id AND cs.cashier_id = sm.user_id
                        ORDER BY cs.opened_at DESC LIMIT 1
                      ) AS last_checkin_lat,
                      (
                        SELECT cs.checkin_lng
                        FROM public.cashier_shifts cs
                        WHERE cs.business_id = sm.business_id AND cs.cashier_id = sm.user_id
                        ORDER BY cs.opened_at DESC LIMIT 1
                      ) AS last_checkin_lng,
                      COALESCE((
                        SELECT SUM(ABS(cs.cash_variance))
                        FROM public.cashier_shifts cs
                        WHERE cs.business_id = sm.business_id
                          AND cs.cashier_id = sm.user_id
                          AND cs.status = 'closed'
                          AND cs.cash_variance < 0
                          AND COALESCE(cs.variance_waived, FALSE) = FALSE
                          AND cs.opened_at >= ($2::date)
                          AND cs.opened_at < ($2::date + INTERVAL '1 month')
                      ), 0) AS auto_shortage_deduction,
                      COALESCE((
                        SELECT SUM(pa.amount)
                        FROM public.staff_payroll_adjustments pa
                        WHERE pa.business_id = sm.business_id
                          AND pa.staff_membership_id = sm.id
                          AND pa.period_month = $3
                          AND pa.adjustment_type = 'deduction'
                      ), 0) AS manual_deductions,
                      COALESCE((
                        SELECT SUM(pa.amount)
                        FROM public.staff_payroll_adjustments pa
                        WHERE pa.business_id = sm.business_id
                          AND pa.staff_membership_id = sm.id
                          AND pa.period_month = $3
                          AND pa.adjustment_type IN ('bonus', 'commission')
                      ), 0) AS accrued_commission,
                      sm.pin_locked_until, sm.created_at
               FROM public.staff_memberships sm
               LEFT JOIN public.app_users au ON au.id = sm.user_id
               LEFT JOIN public.users_profile up ON up.id = sm.user_id
               LEFT JOIN public.outlets o ON o.id = sm.outlet_id
               WHERE sm.business_id = $1
                 AND ($4::uuid IS NULL OR sm.outlet_id = $4::uuid OR sm.role = 'owner')
               ORDER BY sm.created_at ASC`,
              [session.businessId, monthStart, periodMonth, filterOutletId]
            ),
            client.query(
              `SELECT si.id, si.outlet_id, o.name AS outlet_name, si.email, si.role,
                      si.max_discount_pct, si.status, si.expires_at, si.accepted_at, si.created_at
               FROM public.staff_invitations si
               LEFT JOIN public.outlets o ON o.id = si.outlet_id
               WHERE si.business_id = $1
                 AND ($2::uuid IS NULL OR si.outlet_id = $2::uuid)
               ORDER BY si.created_at DESC`,
              [session.businessId, filterOutletId]
            ),
            client.query(
              `SELECT cs.id, cs.outlet_id, o.name AS outlet_name, cs.cashier_id,
                      COALESCE(up.full_name, au.full_name, au.email, 'Kasir') AS cashier_name,
                      cs.status, cs.opening_cash, cs.expected_cash, cs.actual_cash,
                      cs.cash_variance, COALESCE(cs.variance_waived, FALSE) AS variance_waived,
                      cs.checkin_selfie_path, cs.checkin_lat, cs.checkin_lng,
                      cs.notes, cs.opened_at, cs.closed_at
               FROM public.cashier_shifts cs
               LEFT JOIN public.outlets o ON o.id = cs.outlet_id
               LEFT JOIN public.app_users au ON au.id = cs.cashier_id
               LEFT JOIN public.users_profile up ON up.id = cs.cashier_id
               WHERE cs.business_id = $1
                 AND ($2::uuid IS NULL OR cs.outlet_id = $2::uuid)
               ORDER BY cs.opened_at DESC
               LIMIT 50`,
              [session.businessId, filterOutletId]
            ),
            // Seluruh shift di bulan payroll (tanpa LIMIT 50) agar potongan telat akurat
            client.query<{ outlet_id: string; cashier_id: string; opened_at: string | Date }>(
              `SELECT cs.outlet_id, cs.cashier_id, cs.opened_at
               FROM public.cashier_shifts cs
               WHERE cs.business_id = $1
                 AND ($2::uuid IS NULL OR cs.outlet_id = $2::uuid)
                 AND cs.opened_at >= (($3::date)::timestamp AT TIME ZONE 'Asia/Jakarta')
                 AND cs.opened_at < ((($3::date + INTERVAL '1 month'))::timestamp AT TIME ZONE 'Asia/Jakarta')`,
              [session.businessId, filterOutletId, monthStart]
            ),
            client.query(
              `SELECT pa.id, pa.staff_membership_id, pa.user_id, pa.period_month,
                      pa.adjustment_type, pa.amount, pa.reason, pa.created_at,
                      COALESCE(up.full_name, au.full_name, 'Staf') AS staff_name
               FROM public.staff_payroll_adjustments pa
               LEFT JOIN public.app_users au ON au.id = pa.user_id
               LEFT JOIN public.users_profile up ON up.id = pa.user_id
               WHERE pa.business_id = $1 AND pa.period_month = $2
               ORDER BY pa.created_at DESC`,
              [session.businessId, periodMonth]
            ),
          ]);

        const outletRuleMap = new Map<
          string,
          { startMin: number; tolerance: number; penalty: number }
        >();
        for (const o of outlets.rows as {
          id: string;
          shift_start_time?: string | null;
          late_tolerance_minutes?: number | null;
          late_penalty_amount?: string | number | null;
        }[]) {
          if (o.shift_start_time && /^\d{2}:\d{2}$/.test(o.shift_start_time)) {
            const [hh, mm] = o.shift_start_time.split(":").map(Number);
            outletRuleMap.set(o.id, {
              startMin: hh * 60 + mm,
              tolerance: Math.max(0, Number(o.late_tolerance_minutes ?? 15)),
              penalty: Math.max(0, Number(o.late_penalty_amount ?? 0)),
            });
          }
        }

        const jakartaFmt = new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Jakarta",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
        const computeLateMinutes = (
          outletId: string,
          openedAt: string | Date
        ): { lateMin: number; penalty: number } => {
          const rule = outletRuleMap.get(outletId);
          if (!rule) return { lateMin: 0, penalty: 0 };
          const d = openedAt instanceof Date ? openedAt : new Date(openedAt);
          if (Number.isNaN(d.getTime())) return { lateMin: 0, penalty: 0 };
          const parts = jakartaFmt.format(d).split(":").map(Number);
          const openMin = (parts[0] || 0) * 60 + (parts[1] || 0);
          const diff = openMin - (rule.startMin + rule.tolerance);
          return diff > 0 ? { lateMin: diff, penalty: rule.penalty } : { lateMin: 0, penalty: 0 };
        };

        const lateByUser = new Map<string, { count: number; penalty: Decimal }>();
        for (const ms of monthShifts.rows) {
          const { lateMin, penalty } = computeLateMinutes(ms.outlet_id, ms.opened_at);
          if (lateMin > 0) {
            const cur = lateByUser.get(ms.cashier_id) ?? { count: 0, penalty: new Decimal(0) };
            cur.count += 1;
            cur.penalty = cur.penalty.plus(penalty);
            lateByUser.set(ms.cashier_id, cur);
          }
        }

        const enrichedShiftLogs = (shiftLogs.rows as Record<string, unknown>[]).map((sh) => {
          const openedAt = (sh.opened_at ?? "") as string | Date;
          const outletId = String(sh.outlet_id ?? "");
          const { lateMin } = computeLateMinutes(outletId, openedAt);
          return { ...sh, late_minutes: lateMin };
        });

        const enrichedMemberships = (memberships.rows as Record<string, unknown>[]).map((m) => {
          const late = lateByUser.get(String(m.user_id ?? ""));
          return {
            ...m,
            late_shifts_count: late?.count ?? 0,
            auto_late_deduction: late ? late.penalty.toFixed(2) : "0.00",
          };
        });

        return {
          periodMonth,
          business: bizRes.rows[0] ?? null,
          outlets: outlets.rows,
          staffMemberships: enrichedMemberships,
          invitations: invitations.rows,
          shiftLogs: enrichedShiftLogs,
          payrollAdjustments: payrollAdjustments.rows,
        };
      }),
      checkTenantAccessByBusinessId(session.businessId),
    ]);

    return NextResponse.json({
      data: {
        ...data,
        quotas: {
          maxOutlets: tenantAccess.maxOutlets,
          maxStaff: tenantAccess.maxStaff,
        },
      },
    });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/staff");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(POST_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });

  try {
    if (body.action === "add_payroll_adjustment") {
      if (session.role !== "owner" && session.role !== "co_owner_finance") {
        return NextResponse.json({ error: "Hanya Owner/Finance yang dapat mencatat potongan atau bonus." }, { status: 403 });
      }
      const adjType =
        body.adjustmentType === "deduction" ||
        body.adjustmentType === "bonus" ||
        body.adjustmentType === "commission"
          ? body.adjustmentType
          : null;
      const amount = parseDecimal(body.amount, { allowZero: false });
      const reason = strField(body.reason, 200);
      const rawPeriod = strField(body.periodMonth, 7);
      const now = new Date();
      const periodMonth = /^\d{4}-\d{2}$/.test(rawPeriod)
        ? rawPeriod
        : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

      if (!isUuid(body.membershipId) || !adjType || !amount || !reason) {
        return NextResponse.json(
          { error: "Pegawai, tipe, nominal > 0, dan keterangan wajib diisi." },
          { status: 400 }
        );
      }

      const data = await withUserDbContext(session.userId, async (client) => {
        const st = await client.query<{ id: string; user_id: string }>(
          "SELECT id, user_id FROM public.staff_memberships WHERE id = $1 AND business_id = $2",
          [body.membershipId, session.businessId]
        );
        if (!st.rows[0]) return null;
        const res = await client.query(
          `INSERT INTO public.staff_payroll_adjustments
             (business_id, staff_membership_id, user_id, period_month, adjustment_type, amount, reason, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING *`,
          [
            session.businessId,
            st.rows[0].id,
            st.rows[0].user_id,
            periodMonth,
            adjType,
            amount.toFixed(2),
            reason,
            session.userId,
          ]
        );
        return res.rows[0];
      });
      if (!data) return NextResponse.json({ error: "Pegawai tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "delete_staff") {
      if (session.role !== "owner") {
        return NextResponse.json(
          { error: "Hanya Admin Utama (Owner) yang dapat menghapus akun pegawai." },
          { status: 403 }
        );
      }
      if (!isUuid(body.membershipId)) {
        return NextResponse.json({ error: "membershipId wajib valid." }, { status: 400 });
      }
      const deleted = await withUserDbContext(session.userId, async (client) => {
        const memRes = await client.query<{ id: string; user_id: string; role: string }>(
          `SELECT id, user_id, role::text AS role
           FROM public.staff_memberships
           WHERE id = $1 AND business_id = $2
           LIMIT 1`,
          [body.membershipId, session.businessId]
        );
        const mem = memRes.rows[0];
        if (!mem) return null;
        if (mem.role === "owner" || mem.user_id === session.userId) {
          throw { code: "P0001", message: "Akun Admin Utama (Owner) tidak dapat dihapus." };
        }

        // 1. Cabut semua sesi aktif pegawai ini (Kill Switch instan)
        const revoked = await client.query<{ id: string }>(
          `UPDATE public.active_sessions
           SET is_revoked = TRUE, revoked_by = $1, revoked_at = NOW()
           WHERE business_id = $2 AND user_id = $3 AND is_revoked = FALSE
           RETURNING id`,
          [session.userId, session.businessId, mem.user_id]
        );
        for (const r of revoked.rows) {
          markSessionRevoked(r.id);
        }

        // 2. Hapus keanggotaan pegawai dari bisnis ini
        await client.query(
          "DELETE FROM public.staff_memberships WHERE id = $1 AND business_id = $2",
          [mem.id, session.businessId]
        );

        // 3. Hapus active_sessions milik user ini lalu coba hard-delete app_users via SAVEPOINT;
        //    jika masih terikat FK riwayat apa pun (23503) atau usaha lain, arsipkan email agar username bebas dipakai lagi.
        await client.query(
          "DELETE FROM public.active_sessions WHERE business_id = $1 AND user_id = $2",
          [session.businessId, mem.user_id]
        );
        const refCheck = await client.query<{ has_other: boolean }>(
          `SELECT (
             EXISTS (SELECT 1 FROM public.staff_memberships WHERE user_id = $1)
             OR EXISTS (SELECT 1 FROM public.businesses WHERE owner_user_id = $1)
           ) AS has_other`,
          [mem.user_id]
        );
        let hardDeleted = false;
        if (!refCheck.rows[0]?.has_other) {
          await client.query("SAVEPOINT sp_delete_staff_user");
          try {
            await client.query("DELETE FROM public.app_users WHERE id = $1", [mem.user_id]);
            await client.query("RELEASE SAVEPOINT sp_delete_staff_user");
            hardDeleted = true;
          } catch (delErr) {
            await client.query("ROLLBACK TO SAVEPOINT sp_delete_staff_user");
            const pgCode = (delErr as { code?: string })?.code;
            if (pgCode !== "23503") throw delErr;
          }
        }
        if (!hardDeleted && !refCheck.rows[0]?.has_other) {
          await client.query(
            `UPDATE public.app_users
             SET email = $1, password_hash = NULL, updated_at = NOW()
             WHERE id = $2`,
            [`deleted.${mem.user_id.slice(0, 8)}.${Date.now()}@archived.lumapos.local`, mem.user_id]
          );
        }

        return { id: mem.id, userId: mem.user_id };
      });
      if (!deleted) {
        return NextResponse.json({ error: "Akun pegawai tidak ditemukan." }, { status: 404 });
      }
      return NextResponse.json({ data: deleted });
    }

    if (body.action === "delete_payroll_adjustment") {
      if (session.role !== "owner" && session.role !== "co_owner_finance") {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (!isUuid(body.adjustmentId)) {
        return NextResponse.json({ error: "adjustmentId tidak valid." }, { status: 400 });
      }
      const deleted = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          "DELETE FROM public.staff_payroll_adjustments WHERE id = $1 AND business_id = $2 RETURNING id",
          [body.adjustmentId, session.businessId]
        );
        return res.rows[0] ?? null;
      });
      if (!deleted) return NextResponse.json({ error: "Catatan tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: deleted });
    }

    if (body.action === "create_outlet") {
      if (session.role !== "owner") {
        return NextResponse.json({ error: "Hanya Owner yang dapat menambah cabang." }, { status: 403 });
      }
      const name = strField(body.name, 100);
      const code = strField(body.code, 20).toUpperCase();
      const taxRate = parseDecimal(body.taxRate ?? 0, { max: new Decimal(100) });
      const serviceChargeRate = parseDecimal(body.serviceChargeRate ?? 0, { max: new Decimal(100) });
      if (!name || !/^[A-Z0-9_-]{2,20}$/.test(code) || !taxRate || !serviceChargeRate) {
        return NextResponse.json({ error: "Nama, kode cabang (2-20 alfanumerik), atau tarif tidak valid." }, { status: 400 });
      }
      const enabledModes = Array.isArray(body.enabledModes)
        ? body.enabledModes.filter((m): m is string => typeof m === "string" && m.length > 0)
        : ["retail"];

      const tenantQuota = await checkTenantAccessByBusinessId(session.businessId);
      const data = await withUserDbContext(session.userId, async (client) => {
        const countRes = await client.query<{ cnt: number }>(
          "SELECT COUNT(*)::int AS cnt FROM public.outlets WHERE business_id = $1 AND is_active = TRUE",
          [session.businessId]
        );
        if ((countRes.rows[0]?.cnt ?? 0) >= tenantQuota.maxOutlets) {
          throw {
            code: "P0001",
            message: `Kuota cabang paket Anda (${tenantQuota.maxOutlets} cabang) telah tercapai. Hubungi Admin untuk upgrade.`,
          };
        }
        const res = await client.query(
          `INSERT INTO public.outlets
             (business_id, name, code, phone, address, tax_rate, tax_inclusive, service_charge_rate, enabled_modes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::text[])
           RETURNING *`,
          [
            session.businessId,
            name,
            code,
            strField(body.phone, 40) || null,
            strField(body.address, 300) || null,
            taxRate.toFixed(2),
            body.taxInclusive === true,
            serviceChargeRate.toFixed(2),
            enabledModes.length > 0 ? enabledModes : ["retail"],
          ]
        );
        const newOutlet = res.rows[0] as { id: string; name: string };
        // Otomatis buatkan buku kas, bank, & QRIS khusus cabang baru agar keuangan terpisah total
        await client.query(
          `INSERT INTO public.financial_accounts
             (business_id, outlet_id, coa_code, name, account_type, mdr_rate_pct, mdr_min_amount, current_balance, card_gradient_variant)
           VALUES
             ($1, $2, '1101', $3, 'cash_drawer', 0.00, 0.00, 0.00, 'lavender_orchid'),
             ($1, $2, '1103', $4, 'bank', 0.00, 0.00, 0.00, 'periwinkle_lavender'),
             ($1, $2, '1104', $5, 'qris_settlement', 0.30, 500000.00, 0.00, 'lilac_pink')`,
          [
            session.businessId,
            newOutlet.id,
            `Kas Laci - ${newOutlet.name}`,
            `Rekening Bank - ${newOutlet.name}`,
            `QRIS - ${newOutlet.name}`,
          ]
        );
        // Backfill baris stok (qty 0) ke cabang baru untuk produk "Semua Cabang" agar
        // setiap cabang punya kartu stok terisolasi sendiri (tidak hanya cabang pertama).
        const NIL = "00000000-0000-0000-0000-000000000000";
        await client.query(
          `INSERT INTO public.inventory_balances
             (business_id, outlet_id, product_id, variant_id, qty_on_hand, avg_cost, last_purchase_cost)
           SELECT $1, $2, p.id, NULL, 0.0000, 0.0000, 0.0000
           FROM public.products p
           WHERE p.business_id = $1
             AND p.is_active = TRUE
             AND p.track_inventory = TRUE
             AND p.product_type <> 'service'
             AND COALESCE(jsonb_array_length(p.outlet_overrides->'allowed_outlet_ids'), 0) = 0
             AND NOT EXISTS (
               SELECT 1 FROM public.inventory_balances ib
               WHERE ib.outlet_id = $2 AND ib.product_id = p.id
                 AND COALESCE(ib.variant_id, '${NIL}'::UUID) = '${NIL}'::UUID
             )`,
          [session.businessId, newOutlet.id]
        );
        await client.query(
          `INSERT INTO public.inventory_balances
             (business_id, outlet_id, product_id, variant_id, qty_on_hand, avg_cost, last_purchase_cost)
           SELECT $1, $2, pv.product_id, pv.id, 0.0000, 0.0000, 0.0000
           FROM public.product_variants pv
           JOIN public.products p ON p.id = pv.product_id
           WHERE p.business_id = $1
             AND p.is_active = TRUE
             AND pv.is_active = TRUE
             AND p.track_inventory = TRUE
             AND p.product_type <> 'service'
             AND COALESCE(jsonb_array_length(p.outlet_overrides->'allowed_outlet_ids'), 0) = 0
             AND NOT EXISTS (
               SELECT 1 FROM public.inventory_balances ib
               WHERE ib.outlet_id = $2 AND ib.product_id = pv.product_id
                 AND COALESCE(ib.variant_id, '${NIL}'::UUID) = pv.id
             )`,
          [session.businessId, newOutlet.id]
        );
        return newOutlet;
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "create_staff_account") {
      if (session.role !== "owner") {
        return NextResponse.json(
          { error: "Hanya Admin Utama (Owner) yang dapat membuat akun login pegawai." },
          { status: 403 }
        );
      }
      const fullName = strField(body.fullName, 120);
      const rawLogin = strField(body.loginId, 160).toLowerCase();
      // Scope username kasir ke business_id agar 100% anti-bentrok antar UMKM berbeda.
      const bizTag = session.businessId.replace(/-/g, "").slice(0, 8);
      const loginEmail = rawLogin.includes("@")
        ? rawLogin
        : /^[a-z0-9._-]{3,40}$/.test(rawLogin)
        ? `${rawLogin}.${bizTag}@staff.lumapos.local`
        : "";
      const pin = strField(body.pin, 6);
      const role = body.role as StaffRole;
      const maxDiscountPct = parseDecimal(body.maxDiscountPct ?? 5, { max: new Decimal(100) });
      const baseSalary = parseDecimal(body.baseSalary ?? 0);

      if (
        !fullName ||
        !EMAIL_RE.test(loginEmail) ||
        !/^\d{6}$/.test(pin) ||
        !ALL_STAFF_ROLES.includes(role) ||
        role === "owner" ||
        !maxDiscountPct ||
        !baseSalary
      ) {
        return NextResponse.json(
          {
            error:
              "Nama, Username/Email (min 3 karakter), PIN 6 digit angka, dan role pegawai wajib valid.",
          },
          { status: 400 }
        );
      }

      const tenantQuota = await checkTenantAccessByBusinessId(session.businessId);

      const data = await withUserDbContext(session.userId, async (client) => {
        const staffCountRes = await client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM public.staff_memberships
           WHERE business_id = $1 AND is_active = TRUE AND role <> 'owner'`,
          [session.businessId]
        );
        if ((staffCountRes.rows[0]?.cnt ?? 0) >= tenantQuota.maxStaff) {
          throw {
            code: "P0001",
            message: `Kuota akun pegawai paket Anda (${tenantQuota.maxStaff} akun) telah tercapai. Hubungi Admin untuk upgrade.`,
          };
        }

        // Cek ketat: tolak jika username/email sudah dipakai akun mana pun (usaha lain, cabang lain, cabang ini, maupun Owner)
        const existingUser = await client.query<{
          id: string;
          full_name: string | null;
          business_id: string | null;
          outlet_name: string | null;
          role: string | null;
        }>(
          `SELECT u.id, u.full_name, sm.business_id, o.name AS outlet_name, sm.role
           FROM public.app_users u
           LEFT JOIN public.staff_memberships sm ON sm.user_id = u.id
           LEFT JOIN public.outlets o ON o.id = sm.outlet_id
           WHERE LOWER(u.email) = $1
           LIMIT 1`,
          [loginEmail]
        );
        if (existingUser.rows[0]) {
          const ex = existingUser.rows[0];
          if (ex.business_id === session.businessId) {
            const loc = ex.outlet_name ? `Cabang ${ex.outlet_name}` : ex.role === "owner" ? "Admin Utama" : "usaha ini";
            throw {
              code: "P0001",
              message: `Username "${rawLogin}" sudah digunakan oleh ${ex.full_name || "akun lain"} (${loc}). Gunakan username yang berbeda.`,
            };
          }
          throw {
            code: "P0001",
            message: `Username/Email "${rawLogin}" sudah terdaftar pada akun/usaha lain. Gunakan username yang berbeda.`,
          };
        }

        const uRes = await client.query<{ id: string; email: string; full_name: string }>(
          `INSERT INTO public.app_users (email, full_name, is_email_verified)
           VALUES ($1, $2, TRUE)
           RETURNING id, email, full_name`,
          [loginEmail, fullName]
        );
        const targetUser = uRes.rows[0];

        const mRes = await client.query(
          `INSERT INTO public.staff_memberships
             (business_id, outlet_id, user_id, role, pin_hash, max_discount_pct, base_salary, is_active)
           VALUES ($1, $2, $3, $4::public.staff_role, crypt($5, gen_salt('bf', 10)), $6, $7, TRUE)
           ON CONFLICT (business_id, user_id) DO UPDATE
           SET outlet_id = EXCLUDED.outlet_id,
               role = EXCLUDED.role,
               pin_hash = crypt($5, gen_salt('bf', 10)),
               pin_failed_attempts = 0,
               pin_locked_until = NULL,
               max_discount_pct = EXCLUDED.max_discount_pct,
               base_salary = EXCLUDED.base_salary,
               is_active = TRUE,
               updated_at = NOW()
           RETURNING id, user_id, role, is_active`,
          [
            session.businessId,
            isUuid(body.outletId) ? body.outletId : null,
            targetUser.id,
            role,
            pin,
            maxDiscountPct.toFixed(2),
            baseSalary.toFixed(2),
          ]
        );

        await client.query(
          `INSERT INTO public.audit_logs
             (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
           VALUES ($1, $2, $3, 'STAFF_ACCOUNT_CREATED', 'staff_memberships', $4, $5::jsonb)`,
          [
            session.businessId,
            session.userId,
            session.role,
            mRes.rows[0].id,
            JSON.stringify({
              full_name: fullName,
              login: loginEmail,
              role,
              max_discount_pct: maxDiscountPct.toFixed(2),
            }),
          ]
        );

        return {
          membershipId: mRes.rows[0].id,
          email: targetUser.email,
          fullName: targetUser.full_name,
          role,
        };
      });

      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "invite_staff") {
      if (!INVITE_ROLES.includes(session.role as (typeof INVITE_ROLES)[number])) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const email = strField(body.email, 160).toLowerCase();
      const role = body.role as StaffRole;
      const maxDiscountPct = parseDecimal(body.maxDiscountPct ?? 5, { max: new Decimal(100) });
      if (!EMAIL_RE.test(email) || !ALL_STAFF_ROLES.includes(role) || !maxDiscountPct) {
        return NextResponse.json({ error: "Email Google, role, atau batas diskon tidak valid." }, { status: 400 });
      }
      if (session.role === "outlet_manager" && ["owner", "co_owner_finance"].includes(role)) {
        return NextResponse.json(
          { error: "Manajer cabang tidak dapat mengundang role Owner/Finance." },
          { status: 403 }
        );
      }

      const tenantQuota = await checkTenantAccessByBusinessId(session.businessId);
      const data = await withUserDbContext(session.userId, async (client) => {
        const countRes = await client.query<{ cnt: number }>(
          "SELECT COUNT(*)::int AS cnt FROM public.staff_memberships WHERE business_id = $1 AND is_active = TRUE AND role <> 'owner'",
          [session.businessId]
        );
        if ((countRes.rows[0]?.cnt ?? 0) >= tenantQuota.maxStaff) {
          throw {
            code: "P0001",
            message: `Kuota akun pegawai paket Anda (${tenantQuota.maxStaff} akun) telah tercapai. Hubungi Admin untuk upgrade.`,
          };
        }
        const res = await client.query(
          `INSERT INTO public.staff_invitations
             (business_id, outlet_id, email, role, max_discount_pct, status, invited_by)
           VALUES ($1, $2, $3, $4::public.staff_role, $5, 'pending', $6)
           ON CONFLICT (business_id, email) DO UPDATE
           SET outlet_id = EXCLUDED.outlet_id,
               role = EXCLUDED.role,
               max_discount_pct = EXCLUDED.max_discount_pct,
               status = 'pending',
               expires_at = NOW() + INTERVAL '7 days',
               invited_by = EXCLUDED.invited_by
           RETURNING *`,
          [
            session.businessId,
            isUuid(body.outletId) ? body.outletId : null,
            email,
            role,
            maxDiscountPct.toFixed(2),
            session.userId,
          ]
        );
        return res.rows[0];
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    return NextResponse.json({ error: "Action tidak dikenali." }, { status: 400 });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/staff");
  }
}

export async function PATCH(request: Request) {
  const auth = await requireRole(POST_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });

  try {
    if (body.action === "toggle_shift_variance_waive") {
      if (session.role !== "owner" && session.role !== "co_owner_finance") {
        return NextResponse.json(
          { error: "Hanya Owner/Finance yang dapat membebaskan potongan selisih kas." },
          { status: 403 }
        );
      }
      if (!isUuid(body.shiftId) || typeof body.waived !== "boolean") {
        return NextResponse.json({ error: "shiftId dan waived (boolean) wajib valid." }, { status: 400 });
      }
      const updated = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `UPDATE public.cashier_shifts
           SET variance_waived = $1
           WHERE id = $2 AND business_id = $3
           RETURNING id, cash_variance, variance_waived`,
          [body.waived, body.shiftId, session.businessId]
        );
        return res.rows[0] ?? null;
      });
      if (!updated) return NextResponse.json({ error: "Shift tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: updated });
    }

    if (body.action === "revoke_invitation") {
      if (!INVITE_ROLES.includes(session.role as (typeof INVITE_ROLES)[number])) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (!isUuid(body.invitationId)) {
        return NextResponse.json({ error: "invitationId valid wajib diisi." }, { status: 400 });
      }
      const revoked = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `UPDATE public.staff_invitations
           SET status = 'revoked'
           WHERE id = $1 AND business_id = $2
           RETURNING id, email, status`,
          [body.invitationId, session.businessId]
        );
        return res.rows[0] ?? null;
      });
      if (!revoked) return NextResponse.json({ error: "Undangan tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: revoked });
    }

    if (session.role !== "owner") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (body.action === "update_owner_password") {
      const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
      if (newPassword.length < 8 || newPassword.length > 72) {
        return NextResponse.json(
          { error: "Password Admin Utama wajib 8 sampai 72 karakter." },
          { status: 400 }
        );
      }
      const updated = await withUserDbContext(session.userId, async (client) => {
        await client.query(
          `UPDATE public.app_users
           SET password_hash = crypt($1, gen_salt('bf', 10)),
               must_change_password = FALSE,
               failed_login_attempts = 0,
               locked_until = NULL,
               updated_at = NOW()
           WHERE id = $2`,
          [newPassword, session.userId]
        );
        // Perbarui HANYA app_users.password_hash; jangan timpa staff_memberships.pin_hash (PIN 6 digit /pin-lock)
        const res = await client.query<{ id: string }>(
          `SELECT id FROM public.staff_memberships
           WHERE user_id = $1 AND business_id = $2 AND role = 'owner'
           LIMIT 1`,
          [session.userId, session.businessId]
        );
        if (res.rows[0]) {
          await client.query(
            `INSERT INTO public.audit_logs
               (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
             VALUES ($1, $2, $3, 'OWNER_PASSWORD_UPDATED', 'app_users', $4, '{"password_updated":true}'::jsonb)`,
            [session.businessId, session.userId, session.role, session.userId]
          );
        }
        return res.rows[0] ?? null;
      });
      if (!updated) {
        return NextResponse.json({ error: "Akun Owner tidak ditemukan." }, { status: 404 });
      }
      return NextResponse.json({ data: { ok: true } });
    }

    if (body.action === "reset_staff_pin") {
      const newPin = strField(body.newPin, 6);
      if (!isUuid(body.membershipId) || !/^\d{6}$/.test(newPin)) {
        return NextResponse.json(
          { error: "membershipId dan PIN baru 6 digit angka wajib diisi." },
          { status: 400 }
        );
      }
      const updated = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `UPDATE public.staff_memberships
           SET pin_hash = crypt($1, gen_salt('bf', 10)),
               pin_failed_attempts = 0,
               pin_locked_until = NULL,
               updated_at = NOW()
           WHERE id = $2 AND business_id = $3
           RETURNING id, user_id, role`,
          [newPin, body.membershipId, session.businessId]
        );
        if (res.rows[0]) {
          await client.query(
            `INSERT INTO public.audit_logs
               (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
             VALUES ($1, $2, $3, 'STAFF_PIN_RESET', 'staff_memberships', $4, '{"pin_reset":true}'::jsonb)`,
            [session.businessId, session.userId, session.role, body.membershipId]
          );
        }
        return res.rows[0] ?? null;
      });
      if (!updated) return NextResponse.json({ error: "Staf tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: updated });
    }

    if (body.action === "toggle_staff_active") {
      if (!isUuid(body.membershipId) || typeof body.isActive !== "boolean") {
        return NextResponse.json({ error: "membershipId dan isActive wajib valid." }, { status: 400 });
      }
      const tenantQuota = await checkTenantAccessByBusinessId(session.businessId);
      const updated = await withUserDbContext(session.userId, async (client) => {
        const check = await client.query<{ user_id: string; role: string; is_active: boolean }>(
          "SELECT user_id, role::text AS role, is_active FROM public.staff_memberships WHERE id = $1 AND business_id = $2 FOR UPDATE",
          [body.membershipId, session.businessId]
        );
        if (!check.rows[0]) return null;
        if (check.rows[0].user_id === session.userId && !body.isActive) {
          throw { code: "P0001", message: "Owner tidak dapat menonaktifkan akun sendiri." };
        }
        // Cegah bypass kuota maxStaff saat mengaktifkan kembali akun yang sebelumnya dinonaktifkan
        if (body.isActive && !check.rows[0].is_active && check.rows[0].role !== "owner") {
          const staffCnt = await client.query<{ cnt: number }>(
            `SELECT COUNT(*)::int AS cnt FROM public.staff_memberships
             WHERE business_id = $1 AND is_active = TRUE AND role <> 'owner'`,
            [session.businessId]
          );
          if ((staffCnt.rows[0]?.cnt ?? 0) >= tenantQuota.maxStaff) {
            throw {
              code: "P0001",
              message: `Kuota staf aktif paket Anda (${tenantQuota.maxStaff} staf) telah penuh. Nonaktifkan staf lain atau upgrade paket.`,
            };
          }
        }
        const res = await client.query(
          `UPDATE public.staff_memberships
           SET is_active = $1, updated_at = NOW()
           WHERE id = $2 AND business_id = $3
           RETURNING id, user_id, role, is_active`,
          [body.isActive, body.membershipId, session.businessId]
        );
        let revokedIds: string[] = [];
        if (!body.isActive) {
          const rev = await client.query<{ id: string }>(
            `UPDATE public.active_sessions
             SET is_revoked = TRUE, revoked_by = $1, revoked_at = NOW()
             WHERE user_id = $2 AND business_id = $3 AND is_revoked = FALSE
             RETURNING id`,
            [session.userId, check.rows[0].user_id, session.businessId]
          );
          revokedIds = rev.rows.map((r) => r.id);
        }
        return { row: res.rows[0], revokedIds };
      });
      if (!updated) return NextResponse.json({ error: "Staf tidak ditemukan." }, { status: 404 });
      for (const sid of updated.revokedIds) {
        markSessionRevoked(sid);
      }
      return NextResponse.json({ data: updated.row });
    }

    if (body.action === "update_outlet_profile") {
      if (!isUuid(body.outletId)) {
        return NextResponse.json({ error: "outletId tidak valid." }, { status: 400 });
      }
      const name = strField(body.name, 100);
      const phone = strField(body.phone, 40) || null;
      const address = strField(body.address, 300) || null;
      const receiptFooter = strField(body.receiptFooter, 300) || null;
      const googleReviewUrl = strField(body.googleReviewUrl, 300) || null;
      const qrisImagePath = strField(body.qrisImagePath, 300) || null;
      const receiptLogoPath = strField(body.receiptLogoPath, 300) || null;
      const taxRate = parseDecimal(body.taxRate ?? 0, { max: new Decimal(100) });
      const serviceChargeRate = parseDecimal(body.serviceChargeRate ?? 0, { max: new Decimal(100) });
      const ALLOWED_MODES = new Set(["retail", "fnb", "wholesale", "service"]);
      const enabledModes = Array.isArray(body.enabledModes)
        ? body.enabledModes.filter(
            (m): m is string => typeof m === "string" && ALLOWED_MODES.has(m)
          )
        : [];

      if (!name || !taxRate || !serviceChargeRate || enabledModes.length === 0) {
        return NextResponse.json(
          { error: "Nama cabang, tarif pajak/service, dan minimal 1 mode POS wajib valid." },
          { status: 400 }
        );
      }
      if (googleReviewUrl && !/^https?:\/\//i.test(googleReviewUrl)) {
        return NextResponse.json(
          { error: "Link Google Review harus diawali http:// atau https://." },
          { status: 400 }
        );
      }
      if (qrisImagePath && !qrisImagePath.startsWith(`${session.businessId}/`)) {
        return NextResponse.json(
          { error: "Path gambar QRIS tidak valid untuk bisnis ini." },
          { status: 400 }
        );
      }
      if (receiptLogoPath && !receiptLogoPath.startsWith(`${session.businessId}/`)) {
        return NextResponse.json(
          { error: "Path logo struk tidak valid untuk bisnis ini." },
          { status: 400 }
        );
      }

      const rawShiftStart = strField(body.shiftStartTime, 5);
      const shiftStartTime = /^\d{2}:\d{2}$/.test(rawShiftStart) ? rawShiftStart : null;
      const lateToleranceMinutes = Math.min(
        180,
        Math.max(0, Math.round(Number(body.lateToleranceMinutes ?? 15) || 0))
      );
      const latePenaltyAmount =
        parseDecimal(body.latePenaltyAmount ?? 0) ?? new Decimal(0);
      const geofenceEnabled =
        typeof body.geofenceEnabled === "boolean" ? body.geofenceEnabled : null;
      const geofenceLat =
        body.geofenceLat !== undefined && body.geofenceLat !== null && body.geofenceLat !== ""
          ? Number(body.geofenceLat)
          : null;
      const geofenceLng =
        body.geofenceLng !== undefined && body.geofenceLng !== null && body.geofenceLng !== ""
          ? Number(body.geofenceLng)
          : null;
      const geofenceRadiusM =
        body.geofenceRadiusM !== undefined && body.geofenceRadiusM !== null && body.geofenceRadiusM !== ""
          ? Math.max(20, Math.round(Number(body.geofenceRadiusM) || 100))
          : null;
      if (
        (geofenceLat !== null && (!Number.isFinite(geofenceLat) || geofenceLat < -90 || geofenceLat > 90)) ||
        (geofenceLng !== null && (!Number.isFinite(geofenceLng) || geofenceLng < -180 || geofenceLng > 180))
      ) {
        return NextResponse.json({ error: "Koordinat GPS cabang (Lat/Lng) tidak valid." }, { status: 400 });
      }

      const updated = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `UPDATE public.outlets
           SET name = $1,
               phone = $2,
               address = $3,
               receipt_footer = $4,
               google_review_url = $5,
               qris_image_path = $6,
               receipt_logo_path = $7,
               tax_rate = $8,
               tax_inclusive = $9,
               service_charge_rate = $10,
               enabled_modes = $11::text[],
               shift_start_time = $12,
               late_tolerance_minutes = $13,
               late_penalty_amount = $14,
               geofence_enabled = COALESCE($15, geofence_enabled),
               geofence_lat = COALESCE($16, geofence_lat),
               geofence_lng = COALESCE($17, geofence_lng),
               geofence_radius_m = COALESCE($18, geofence_radius_m),
               updated_at = NOW()
           WHERE id = $19 AND business_id = $20
           RETURNING id, name, code, phone, address, receipt_footer, google_review_url,
                     qris_image_path, receipt_logo_path, tax_rate, tax_inclusive, service_charge_rate,
                     enabled_modes, shift_start_time, late_tolerance_minutes, late_penalty_amount,
                     geofence_enabled, geofence_lat, geofence_lng, geofence_radius_m`,
          [
            name,
            phone,
            address,
            receiptFooter,
            googleReviewUrl,
            qrisImagePath,
            receiptLogoPath,
            taxRate.toFixed(2),
            body.taxInclusive === true,
            serviceChargeRate.toFixed(2),
            enabledModes,
            shiftStartTime,
            lateToleranceMinutes,
            latePenaltyAmount.toFixed(2),
            geofenceEnabled,
            geofenceLat,
            geofenceLng,
            geofenceRadiusM,
            body.outletId,
            session.businessId,
          ]
        );
        if (res.rows[0]) {
          await client.query(
            `INSERT INTO public.audit_logs
               (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
             VALUES ($1, $2, $3, 'OUTLET_PROFILE_UPDATED', 'outlets', $4, $5::jsonb)`,
            [
              session.businessId,
              session.userId,
              session.role,
              body.outletId,
              JSON.stringify({ name, enabledModes, hasQris: Boolean(qrisImagePath) }),
            ]
          );
        }
        return res.rows[0] ?? null;
      });
      if (!updated) return NextResponse.json({ error: "Cabang tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: updated });
    }

    if (body.action === "update_outlet_geofence") {
      if (!isUuid(body.outletId) || typeof body.geofenceEnabled !== "boolean") {
        return NextResponse.json({ error: "outletId dan geofenceEnabled wajib valid." }, { status: 400 });
      }
      const lat = body.geofenceLat === undefined || body.geofenceLat === null || body.geofenceLat === "" ? null : Number(body.geofenceLat);
      const lng = body.geofenceLng === undefined || body.geofenceLng === null || body.geofenceLng === "" ? null : Number(body.geofenceLng);
      const radiusM = Number(body.geofenceRadiusM ?? 100);
      if (
        !Number.isInteger(radiusM) ||
        radiusM < 20 ||
        (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) ||
        (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180))
      ) {
        return NextResponse.json({ error: "Koordinat atau radius geofence (min 20m) tidak valid." }, { status: 400 });
      }

      const updated = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `UPDATE public.outlets
           SET geofence_enabled = $1,
               geofence_lat = COALESCE($2, geofence_lat),
               geofence_lng = COALESCE($3, geofence_lng),
               geofence_radius_m = $4
           WHERE id = $5 AND business_id = $6
           RETURNING id, code, name, geofence_enabled, geofence_lat, geofence_lng, geofence_radius_m`,
          [body.geofenceEnabled, lat, lng, radiusM, body.outletId, session.businessId]
        );
        return res.rows[0] ?? null;
      });
      if (!updated) return NextResponse.json({ error: "Cabang tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: updated });
    }

    return NextResponse.json({ error: "Action tidak dikenali." }, { status: 400 });
  } catch (err) {
    return pgErrorResponse(err, "PATCH /api/owner/staff");
  }
}
