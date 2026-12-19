import { getServerSession } from "@/lib/auth/session";
import { getDbPool } from "@/lib/db/pool";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getServerSession();
  if (!session?.businessId || !process.env.DATABASE_URL) {
    return new Response("Unauthorized", { status: 401 });
  }

  const encoder = new TextEncoder();
  const pool = getDbPool();
  const client = await pool.connect();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };

      await client.query("LISTEN lumapos_events");
      send({ event: "connected", businessId: session.businessId });

      const onNotification = (msg: { payload?: string }) => {
        if (!msg.payload) return;
        try {
          const parsed = JSON.parse(msg.payload) as { business_id?: string };
          // Isolasi tenant: hanya teruskan event milik bisnis pengguna ini
          if (parsed.business_id === session.businessId) {
            send(parsed);
          }
        } catch {
          // Abaikan payload non-JSON
        }
      };

      client.on("notification", onNotification);

      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          clearInterval(heartbeat);
        }
      }, 25_000);

      request.signal.addEventListener("abort", () => {
        clearInterval(heartbeat);
        client.removeListener("notification", onNotification);
        client.query("UNLISTEN lumapos_events").catch(() => {});
        client.release();
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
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
