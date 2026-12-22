import { NextResponse } from "next/server";
import {
  getServerSession,
  getSessionCookieOptions,
  PIN_LOCK_COOKIE_NAME,
} from "@/lib/auth/session";
import { withUserDbContext } from "@/lib/db/pool";

export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session?.businessId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const demoMode = process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true";
  const cookieOpts = getSessionCookieOptions(request);

  try {
    const { pin, action, demoVerified } = (await request.json()) as {
      pin?: string;
      action?: "verify" | "set" | "lock";
      demoVerified?: boolean;
    };

    if (action === "lock") {
      const res = NextResponse.json({ ok: true });
      res.cookies.set(PIN_LOCK_COOKIE_NAME, "1", cookieOpts);
      return res;
    }

    if (demoMode) {
      if (!demoVerified) {
        return NextResponse.json({ ok: false, error: "PIN_SALAH" });
      }
      const res = NextResponse.json({ ok: true, role: session.role });
      res.cookies.delete(PIN_LOCK_COOKIE_NAME);
      return res;
    }

    if (action === "set") {
      await withUserDbContext(session.userId, async (client) => {
        await client.query("SELECT public.set_staff_shift_pin($1, $2)", [
          session.businessId,
          pin ?? "",
        ]);
      });
      const res = NextResponse.json({ ok: true });
      res.cookies.delete(PIN_LOCK_COOKIE_NAME);
      return res;
    }

    const result = await withUserDbContext(session.userId, async (client) => {
      const res = await client.query<{ result: { ok?: boolean } & Record<string, unknown> }>(
        "SELECT public.verify_shift_pin($1, $2) AS result",
        [session.businessId, pin ?? ""]
      );
      return res.rows[0]?.result;
    });
    const res = NextResponse.json(result);
    if (result?.ok) {
      res.cookies.delete(PIN_LOCK_COOKIE_NAME);
    }
    return res;
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 400 });
  }
}
