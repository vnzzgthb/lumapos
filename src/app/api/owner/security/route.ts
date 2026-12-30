import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import {
  isUuid,
  ownerPeriod,
  markSessionRevoked,
  pgErrorResponse,
  readJson,
  requireRole,
  strField,
} from "@/lib/api/routeHelpers";

const GET_ROLES = ["owner", "co_owner_finance"] as const;
const APPROVAL_ROLES = ["owner"] as const;
const OWNER_ONLY = ["owner"] as const;

// Only approved scalar fields may reach a browser, even for historical records.
function auditSummary(data: unknown) {
  if (!data || typeof data !== "object") return null;
  const keys = ["status", "is_active", "role", "outlet_id", "amount", "quantity", "qty", "total",
    "grand_total", "sell_price", "stock", "payment_method", "payment_status", "cash_variance",
    "is_revoked", "is_trusted_terminal", "request_type", "action", "discount", "sku"];
  return Object.fromEntries(Object.entries(data).filter(([key, value]) =>
    keys.includes(key) && (typeof value === "boolean" || typeof value === "number" ||
      (typeof value === "string" && value.length <= 80))));
}

export async function GET(request: Request) {
  const auth = await requireRole(GET_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const params = new URL(request.url).searchParams;
  const period = ownerPeriod(params);
  const view = params.get("view") || "hub";
  const page = Number(params.get("page") ?? 1);
  const section = params.get("section");
  const limit = 100;
  if (!period || !["hub","pending","report"].includes(view) || !Number.isSafeInteger(page) || page < 1) {
    return NextResponse.json({ error: "Periode atau halaman tidak valid." }, { status: 400 });
  }
  const rawOutletId = params.get("outletId");
  if (rawOutletId && !isUuid(rawOutletId)) {
    return NextResponse.json({ error: "Cabang tidak valid." }, { status: 400 });
  }
  const filterOutletId = rawOutletId || null;

  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      if (filterOutletId && !(await client.query(
        "SELECT 1 FROM public.outlets WHERE business_id=$1 AND id=$2", [session.businessId, filterOutletId]
      )).rowCount) throw { code: "42501" };
      await client.query("SELECT public.expire_due_approvals($1,$2)", [session.businessId, filterOutletId]);
      const scope = [session.businessId, filterOutletId];
      const range = [...scope, period.start, period.end];
      const offset = (tab: string) => section === tab ? (page - 1) * limit : 0;
      if (view === "pending") {
        const pending = await client.query(
          `SELECT id,status,expires_at FROM public.approval_requests
           WHERE business_id=$1 AND ($2::uuid IS NULL OR outlet_id=$2)
             AND status='pending' AND expires_at>statement_timestamp()`, scope);
        return { approvals: pending.rows };
      }

      // Pending requests stay actionable across month boundaries. The event report
      // uses request creation time, while decision history uses the decision time.
      const report = view === "report";
      const queue = report
        ? `SELECT id FROM public.approval_requests
           WHERE business_id=$1 AND ($2::uuid IS NULL OR outlet_id=$2)
             AND created_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Jakarta')
             AND created_at < (($4::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta')`
        : `SELECT id FROM public.approval_requests
           WHERE business_id=$1 AND ($2::uuid IS NULL OR outlet_id=$2) AND status='pending'
           UNION ALL
           (SELECT id FROM public.approval_requests
            WHERE business_id=$1 AND ($2::uuid IS NULL OR outlet_id=$2) AND status<>'pending'
              AND COALESCE(decided_at,created_at) >= ($3::date::timestamp AT TIME ZONE 'Asia/Jakarta')
              AND COALESCE(decided_at,created_at) < (($4::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta')
            ORDER BY COALESCE(decided_at,created_at) DESC,id DESC LIMIT $5 OFFSET $6)`;
      const [approvals, activeSessions, auditLogs, cartCancellations] = await Promise.all([
        client.query(
          `WITH queue AS (${queue})
           SELECT ar.id, ar.outlet_id, o.name AS outlet_name, ar.request_type,
                  ar.reference_id, ar.payload, ar.reason, ar.status,
                  ar.requested_by, up.full_name AS requested_by_name,
                  ar.decided_by, ar.decision_notes, ar.decided_at, ar.expires_at, ar.created_at
           FROM queue JOIN public.approval_requests ar ON ar.id = queue.id
           LEFT JOIN public.outlets o ON o.id = ar.outlet_id AND o.business_id=ar.business_id
           LEFT JOIN public.users_profile up ON up.id = ar.requested_by
           ORDER BY (ar.status = 'pending') DESC, COALESCE(ar.decided_at,ar.created_at) DESC, ar.id DESC`,
          report ? range : [...range, limit+1, offset("approvals")]
        ),
        report ? { rows: [] } :
        client.query(
          `SELECT s.id, s.user_id, up.full_name, s.outlet_id, o.name AS outlet_name,
                  COALESCE(sm.role::text, 'cashier') AS user_role,
                  s.device_name, network(set_masklen(s.ip_address, CASE family(s.ip_address) WHEN 4 THEN 24 ELSE 48 END))::text AS ip_address, s.is_trusted_terminal,
                  s.is_revoked, s.revoked_at, s.last_active_at, s.created_at
           FROM public.active_sessions s
           LEFT JOIN public.users_profile up ON up.id = s.user_id
           LEFT JOIN public.staff_memberships sm
             ON sm.user_id = s.user_id AND sm.business_id = s.business_id
           LEFT JOIN public.outlets o ON o.id = s.outlet_id
           WHERE s.business_id = $1
             AND ($2::uuid IS NULL OR s.outlet_id = $2::uuid)
           ORDER BY s.is_revoked ASC, s.last_active_at DESC
           LIMIT 100`,
          [session.businessId, filterOutletId]
        ),
        report ? { rows: [] } : client.query(
          `SELECT a.id, a.actor_role, a.action, a.entity_name, a.entity_id, a.created_at,
                  network(set_masklen(a.ip_address, CASE family(a.ip_address) WHEN 4 THEN 24 ELSE 48 END))::text AS ip_address,
                  a.old_data, a.new_data, up.full_name AS actor_name
           FROM public.audit_logs a
           LEFT JOIN public.users_profile up ON up.id = a.actor_id
           WHERE a.business_id = $1
             AND a.created_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Jakarta')
             AND a.created_at < (($4::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta')
             AND ($2::uuid IS NULL OR COALESCE(
               a.new_data->>'outlet_id', a.old_data->>'outlet_id',
               CASE a.entity_name
                 WHEN 'orders' THEN (SELECT outlet_id::text FROM public.orders
                   WHERE business_id=a.business_id AND id=CASE WHEN pg_input_is_valid(a.entity_id, 'uuid') THEN a.entity_id::uuid END)
                 WHEN 'cashier_shifts' THEN (SELECT outlet_id::text FROM public.cashier_shifts
                   WHERE business_id=a.business_id AND id=CASE WHEN pg_input_is_valid(a.entity_id, 'uuid') THEN a.entity_id::uuid END)
               END) = $2::uuid::text)
           ORDER BY a.created_at DESC, a.id DESC LIMIT $5 OFFSET $6`,
          [...range, limit+1, offset("audit")]
        ),
        client.query(
          `SELECT c.*, o.name AS outlet_name, up.full_name AS cashier_name
           FROM public.cart_cancellation_logs c
           LEFT JOIN public.outlets o ON o.id = c.outlet_id
           LEFT JOIN public.users_profile up ON up.id = c.cashier_id
           WHERE c.business_id = $1
             AND ($2::uuid IS NULL OR c.outlet_id = $2::uuid)
             AND c.created_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Jakarta')
             AND c.created_at < (($4::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta')
           ORDER BY c.created_at DESC, c.id DESC LIMIT $5 OFFSET $6`,
          [...range, report ? null : limit+1, offset("fraud")]
        ),
      ]);

      if (report) return { approvals: approvals.rows, cartCancellations: cartCancellations.rows };
      const pending = approvals.rows.filter(r => r.status === "pending").length;
      return {
        more: {
          approvals: approvals.rows.length > pending + limit,
          audit: auditLogs.rows.length > limit,
          fraud: cartCancellations.rows.length > limit,
        },
        approvals: approvals.rows.slice(0, pending + limit),
        activeSessions: activeSessions.rows,
        auditLogs: auditLogs.rows.slice(0, limit).map(a => ({ ...a, old_data: auditSummary(a.old_data), new_data: auditSummary(a.new_data) })),
        cartCancellations: cartCancellations.rows.slice(0, limit),
      };
    });

    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/security");
  }
}

export async function POST(request: Request) {
  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });

  if (body.action === "decide_approval") {
    const auth = await requireRole(APPROVAL_ROLES);
    if ("response" in auth) return auth.response;
    const { session } = auth;

    if (!isUuid(body.requestId) || (body.decision !== "approved" && body.decision !== "rejected")) {
      return NextResponse.json({ error: "requestId dan decision (approved/rejected) wajib valid." }, { status: 400 });
    }

    try {
      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          "SELECT public.pos_approval($1,NULL,NULL,$2,NULL,$3,$4) AS result",
          [session.businessId, strField(body.notes, 300) || null, body.requestId, body.decision]
        );
        return res.rows[0]?.result;
      });
      // Report the refusal after commit so PostgreSQL retains the expiration.
      if (data?.status === "expired") {
        return NextResponse.json({ error: "Permintaan sudah kedaluwarsa. Silakan ajukan ulang.", data }, { status: 409 });
      }
      return NextResponse.json({ data });
    } catch (err) {
      return pgErrorResponse(err, "POST /api/owner/security decide_approval");
    }
  }

  if (body.action === "revoke_session") {
    const auth = await requireRole(OWNER_ONLY);
    if ("response" in auth) return auth.response;
    const { session } = auth;

    if (!isUuid(body.sessionId)) {
      return NextResponse.json({ error: "sessionId valid wajib diisi." }, { status: 400 });
    }
    if (session.sessionId && body.sessionId === session.sessionId) {
      return NextResponse.json(
        { error: "Tidak dapat memutus sesi aktif Anda sendiri. Gunakan tombol Keluar." },
        { status: 400 }
      );
    }

    try {
      const revoked = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `UPDATE public.active_sessions
           SET is_revoked = TRUE, revoked_by = $1, revoked_at = NOW()
           WHERE id = $2 AND business_id = $3
           RETURNING id, user_id, is_revoked, revoked_at`,
          [session.userId, body.sessionId, session.businessId]
        );
        return res.rows[0] ?? null;
      });
      if (!revoked) {
        return NextResponse.json({ error: "Sesi perangkat tidak ditemukan." }, { status: 404 });
      }
      markSessionRevoked(body.sessionId);
      return NextResponse.json({ data: revoked });
    } catch (err) {
      return pgErrorResponse(err, "POST /api/owner/security revoke_session");
    }
  }

  return NextResponse.json({ error: "Action tidak dikenali." }, { status: 400 });
}
