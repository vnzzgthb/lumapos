import { canSelectOutlet, hasCurrentAssignment } from "@/lib/api/outletScope";
import { checkTenantAccessByBusinessId } from "@/lib/auth/platformAdmin";
import { SESSION_IDLE_TIMEOUT_MS } from "@/lib/auth/session";
import { withUserDbContext } from "@/lib/db/pool";
import { checkSessionRevokedStatus, markSessionRevoked, requireRole } from "@/lib/api/routeHelpers";
import { subscribeBusinessEvents } from "@/lib/db/realtimeHub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALL_EVENT_ROLES = [
  "owner",
  "co_owner_finance",
  "outlet_manager",
  "cashier",
  "warehouse_staff",
] as const;

export async function GET(request: Request) {
  if (!process.env.DATABASE_URL) {
    return new Response("Unauthorized", { status: 401 });
  }
  const auth = await requireRole(ALL_EVENT_ROLES);
  if ("response" in auth) {
    return new Response("Unauthorized", { status: auth.response.status });
  }
  // The tab may have closed while the session was being verified.
  if (request.signal.aborted) return new Response(null, { status: 204 });
  const { session } = auth;

  const encoder = new TextEncoder();
  const businessId = session.businessId;

  let cleanup: () => void;
  const stream = new ReadableStream({
    cancel() {
      cleanup();
    },
    start(controller) {
      let closed = false;

      const send = (payload: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          cleanup();
        }
      };

      const unsubscribe = subscribeBusinessEvents(businessId, (payload) => {
        if (payload.event === "session_revoked") {
          if (payload.user_id === session.userId && (!session.sessionId || payload.session_id === session.sessionId)) {
            if (session.sessionId) markSessionRevoked(session.sessionId);
            send(payload);
            cleanup();
          }
          return;
        }
        if (canSelectOutlet(session)) {
          send(payload);
          return;
        }
        // Staff only need cache invalidation, never amounts or identifiers.
        if (payload.outlet_id && payload.outlet_id !== session.outletId) return;
        if (!payload.outlet_id && !["catalog_updated", "ops_updated"].includes(String(payload.event))) return;
        send({ event: payload.event });
      });

      // Reconnect with fresh cookies periodically. A lost LISTEN notification
      // cannot keep a revoked or reassigned session subscribed indefinitely.
      const lifetime = Math.min(SESSION_IDLE_TIMEOUT_MS, (session.expiresAtMs ?? Infinity) - Date.now());
      const expiry = setTimeout(() => cleanup(), Math.max(0, lifetime));
      let checking = false;
      const heartbeat = setInterval(async () => {
        if (closed || checking) return;
        checking = true;
        try {
          if (process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW !== "true") {
            if (session.sessionId && await checkSessionRevokedStatus(session.sessionId, session.userId) !== "active")
              return cleanup();
            const assigned = await withUserDbContext(session.userId, client => hasCurrentAssignment(client, session));
            if (!assigned || !(await checkTenantAccessByBusinessId(businessId, true)).ok) return cleanup();
          }
          if (!closed) controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          cleanup();
        } finally {
          checking = false;
        }
      }, 25_000);

      cleanup = () => {
        if (closed) return;
        closed = true;
        request.signal.removeEventListener("abort", cleanup);
        clearTimeout(expiry);
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      send({ event: "connected", businessId });
      request.signal.addEventListener("abort", cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "private, no-store, no-transform",
      Connection: "keep-alive",
    },
  });
}
