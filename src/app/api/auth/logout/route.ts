import { NextResponse } from "next/server";
import { authQuery } from "@/lib/db/pool";
import {
  getServerSession,
  LAST_ACTIVE_COOKIE_NAME,
  PIN_LOCK_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from "@/lib/auth/session";
import { markSessionRevoked } from "@/lib/api/routeHelpers";

export async function POST() {
  const demoMode = process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true";
  const session = await getServerSession(true);

  if (!demoMode && session?.sessionId && process.env.DATABASE_URL) {
    try {
      await authQuery(
        `UPDATE public.active_sessions
         SET is_revoked = TRUE, revoked_at = NOW()
         WHERE id = $1`,
        [session.sessionId]
      );
      markSessionRevoked(session.sessionId);
    } catch {
      // Abaikan bila database sedang tidak terhubung saat logout
    }
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.delete(SESSION_COOKIE_NAME);
  response.cookies.delete(LAST_ACTIVE_COOKIE_NAME);
  response.cookies.delete(PIN_LOCK_COOKIE_NAME);
  return response;
}
