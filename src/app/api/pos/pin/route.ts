import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  getSessionCookieOptions,
  PIN_LOCK_COOKIE_NAME,
} from "@/lib/auth/session";
import { readJson, requireRole } from "@/lib/api/routeHelpers";
import { withUserDbContext } from "@/lib/db/pool";

const ALL_PIN_ROLES = [
  "owner",
  "co_owner_finance",
  "outlet_manager",
  "cashier",
  "warehouse_staff",
] as const;

export async function POST(request: Request) {
  const auth = await requireRole(ALL_PIN_ROLES, { allowPinLocked: true });
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const demoMode = process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true";
  const cookieOpts = getSessionCookieOptions(request);

  try {
    const data = await readJson(request, 4096);
    if (!data) return NextResponse.json({ ok: false, error: "Permintaan PIN tidak valid." }, { status: 400 });
    const { pin, action, demoVerified } = data as {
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
      if (!/^\d{6}$/.test(pin ?? "")) {
        return NextResponse.json(
          { ok: false, error: "PIN layar wajib tepat 6 digit angka." },
          { status: 400 }
        );
      }
      const store = await cookies();
      const isLocked = store.get(PIN_LOCK_COOKIE_NAME)?.value === "1";

      await withUserDbContext(session.userId, async (client) => {
        if (isLocked) {
          // Saat layar terkunci, izinkan set PIN HANYA jika user belum pernah memiliki PIN (setup pertama, anti-deadlock)
          const existing = await client.query<{ has_pin: boolean }>(
            `SELECT (pin_hash IS NOT NULL) AS has_pin
             FROM public.staff_memberships
             WHERE user_id = $1 AND business_id = $2 AND is_active = TRUE
             LIMIT 1`,
            [session.userId, session.businessId]
          );
          if (existing.rows[0]?.has_pin) {
            throw new Error("PIN_ALREADY_SET");
          }
        }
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
    if ((err as Error).message === "PIN_ALREADY_SET") {
      return NextResponse.json(
        { ok: false, error: "Layar sedang terkunci PIN. Verifikasi PIN lama terlebih dahulu." },
        { status: 403 }
      );
    }
    return NextResponse.json({ ok: false, error: "Gagal memproses PIN layar." }, { status: 400 });
  }
}
