import { canSelectOutlet } from "@/lib/api/outletScope";
import { requireRole } from "@/lib/api/routeHelpers";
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
          if (payload.user_id === session.userId) send(payload);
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

      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          cleanup();
        }
      }, 25_000);

      cleanup = () => {
        if (closed) return;
        closed = true;
        request.signal.removeEventListener("abort", cleanup);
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
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
