import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import {
  isUuid,
  markSessionRevoked,
  pgErrorResponse,
  readJson,
  requireRole,
  strField,
} from "@/lib/api/routeHelpers";

const GET_ROLES = ["owner", "co_owner_finance"] as const;
const APPROVAL_ROLES = ["owner"] as const;
const OWNER_ONLY = ["owner"] as const;

export async function GET(request: Request) {
  const auth = await requireRole(GET_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const rawOutletId = new URL(request.url).searchParams.get("outletId");
  if (rawOutletId && !isUuid(rawOutletId)) {
    return NextResponse.json({ error: "Cabang tidak valid." }, { status: 400 });
  }
  const filterOutletId = rawOutletId || null;

  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      await client.query("SELECT public.expire_due_approvals($1,$2)", [session.businessId, filterOutletId]);
      const [approvals, activeSessions, auditLogs, cartCancellations] = await Promise.all([
        client.query(
          `WITH queue AS (
             SELECT id FROM public.approval_requests
             WHERE business_id = $1 AND ($2::uuid IS NULL OR outlet_id = $2)
               AND status = 'pending'
             UNION ALL
             (SELECT id FROM public.approval_requests
              WHERE business_id = $1 AND ($2::uuid IS NULL OR outlet_id = $2)
                AND status <> 'pending'
              ORDER BY decided_at DESC NULLS LAST, created_at DESC, id DESC LIMIT 100)
           )
           SELECT ar.id, ar.outlet_id, o.name AS outlet_name, ar.request_type,
                  ar.reference_id, ar.payload, ar.reason, ar.status,
                  ar.requested_by, up.full_name AS requested_by_name,
                  ar.decided_by, ar.decision_notes, ar.decided_at, ar.expires_at, ar.created_at
           FROM queue JOIN public.approval_requests ar ON ar.id = queue.id
           LEFT JOIN public.outlets o ON o.id = ar.outlet_id
           LEFT JOIN public.users_profile up ON up.id = ar.requested_by
           ORDER BY (ar.status = 'pending') DESC, COALESCE(ar.decided_at,ar.created_at) DESC, ar.id DESC`,
          [session.businessId, filterOutletId]
        ),
        client.query(
          `SELECT s.id, s.user_id, up.full_name, up.email, s.outlet_id, o.name AS outlet_name,
                  COALESCE(sm.role::text, 'cashier') AS user_role,
                  s.device_name, s.user_agent, s.ip_address, s.is_trusted_terminal,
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
        client.query(
          `SELECT a.*, up.full_name AS actor_name
           FROM public.audit_logs a
           LEFT JOIN public.users_profile up ON up.id = a.actor_id
           WHERE a.business_id = $1
           ORDER BY a.created_at DESC
           LIMIT 150`,
          [session.businessId]
        ),
        client.query(
          `SELECT c.*, o.name AS outlet_name, up.full_name AS cashier_name
           FROM public.cart_cancellation_logs c
           LEFT JOIN public.outlets o ON o.id = c.outlet_id
           LEFT JOIN public.users_profile up ON up.id = c.cashier_id
           WHERE c.business_id = $1
             AND ($2::uuid IS NULL OR c.outlet_id = $2::uuid)
           ORDER BY c.created_at DESC
           LIMIT 150`,
          [session.businessId, filterOutletId]
        ),
      ]);

      return {
        approvals: approvals.rows,
        activeSessions: activeSessions.rows,
        auditLogs: auditLogs.rows,
        cartCancellations: cartCancellations.rows,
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
        const check = await client.query(
          "SELECT id FROM public.approval_requests WHERE id = $1 AND business_id = $2",
          [body.requestId, session.businessId]
        );
        if (check.rowCount === 0) {
          throw { code: "P0001", message: "Permintaan persetujuan tidak ditemukan pada cabang Anda." };
        }
        const res = await client.query(
          "SELECT public.approve_void_refund($1, $2, $3) AS result",
          [body.requestId, body.decision, strField(body.notes, 300) || null]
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
