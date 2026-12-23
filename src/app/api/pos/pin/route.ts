import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  getSessionCookieOptions,
  PIN_LOCK_COOKIE_NAME,
} from "@/lib/auth/session";
import { requireRole } from "@/lib/api/routeHelpers";
import { withUserDbContext } from "@/lib/db/pool";

const ALL_PIN_ROLES = [
  "owner",
  "co_owner_finance",
  "outlet_manager",
  "cashier",
  "warehouse_staff",
] as const;

export async function POST(request: Request) {
  const auth = await requireRole(ALL_PIN_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;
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
      const store = await cookies();
      if (store.get(PIN_LOCK_COOKIE_NAME)?.value === "1") {
        return NextResponse.json(
          { ok: false, error: "Layar sedang terkunci PIN. Verifikasi PIN lama terlebih dahulu." },
          { status: 403 }
        );
      }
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
