import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getServerSession, PIN_LOCK_COOKIE_NAME } from "@/lib/auth/session";
import { isPlatformAdminEmail } from "@/lib/auth/platformAdmin";
import type { LicenseEvent } from "./licenses";

export async function requireSuperAdmin() {
  const session = await getServerSession();
  if (!session || (!session.isPlatformAdmin && !isPlatformAdminEmail(session.email))) {
    return {
      response: NextResponse.json({ error: "Forbidden: Khusus Super Admin." }, { status: 403 }),
    };
  }
  const cookieStore = await cookies();
  if (cookieStore.get(PIN_LOCK_COOKIE_NAME)?.value === "1") {
    return {
      response: NextResponse.json(
        { error: "PIN_LOCKED: Layar sedang terkunci PIN. Buka kunci terlebih dahulu." },
        { status: 423 }
      ),
    };
  }
  return { session };
}

// Only record the license snapshot. Never persist temporary passwords, phone or notes in history.
export async function recordChange(client: PoolClient, id: string, action: LicenseEvent["action"], actor: string) {
  await client.query(
    `UPDATE public.platform_owner_whitelist SET updated_at=clock_timestamp(),
       license_history=jsonb_build_array(jsonb_build_object(
         'at', clock_timestamp(), 'actor', $2::text, 'action', $3::text, 'status', status,
         'expires_at', expires_at, 'max_outlets', max_outlets, 'max_staff', max_staff, 'plan_name', plan_name
       )) || (license_history - 19) WHERE id=$1`, [id, actor, action]);
}
