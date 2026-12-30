import { cookies } from "next/headers";
import { getServerSession, PIN_LOCK_COOKIE_NAME } from "@/lib/auth/session";
import { allow, fail, ok, revoke } from "@/lib/auth/accounts";
import {
  beginEnrollment,
  confirmEnrollment,
  lockAccount,
  PLATFORM_ID,
  ready,
  verifyFactor,
} from "@/lib/auth/factors";
import { verifyPlatformAdminCredentials, getPlatformAdminUsername } from "@/lib/auth/platformAdmin";
import { isUuid, readJson, requireRole } from "@/lib/api/routeHelpers";
import { requireSuperAdmin } from "@/lib/platform/admin";
import { withAuthTransaction } from "@/lib/db/pool";

async function handle(request: Request) {
  if (process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true") return fail("Tidak tersedia di demo.", 403);
  const s = await getServerSession();
  if (!s?.sessionId || s.mustChangePassword || (await cookies()).get(PIN_LOCK_COOKIE_NAME)?.value === "1")
    return fail("Sesi tidak tersedia.", 403);
  const auth = s.isPlatformAdmin ? await requireSuperAdmin() : await requireRole(["owner"]);
  if ("response" in auth) return auth.response;
  const id = s.userId,
    sid = s.sessionId;
  const data = request.method === "GET" ? { action: "view" } : await readJson(request, 16 * 1024);
  if (!data) return fail("Data tidak valid.");
  const action = data.action;
  const table = s.businessId ? "public.active_sessions" : "public.auth_devices";
  const valid = s.businessId ? "NOT is_revoked" : "revoked_at IS NULL";
  if (action !== "view" && !(await allow("manage:" + id, 12, 300)))
    return fail("Tunggu lima menit sebelum mencoba lagi.", 429);
  return withAuthTransaction(id, async (client) => {
    await lockAccount(client, id);
    if (
      !(
        await client.query(`SELECT 1 FROM ${table} WHERE user_id=$1 AND id=$2 AND ${valid} FOR UPDATE`, [
          id,
          sid,
        ])
      ).rowCount
    )
      return fail("Sesi telah berakhir.", 401);
    if (action === "view") {
      const {
        rows: [state],
      } = await client.query(
        "SELECT secret IS NOT NULL AS enabled,cardinality(recovery) AS remaining FROM public.auth_factors WHERE user_id=$1",
        [id],
      );
      const devices = await client.query(
        `SELECT id,device_name,created_at,id=$2 AS current,
        (${valid} AND created_at>now()-interval '2 hours') AS active FROM ${table}
        WHERE user_id=$1 ORDER BY current DESC,created_at DESC LIMIT 12`,
        [id, sid],
      );
      return ok({
        ready: ready(),
        enabled: !!state?.enabled,
        remaining: state?.remaining ?? 0,
        devices: devices.rows,
      });
    }
    if (action === "revoke") {
      const target = data.target;
      if (!isUuid(target) || target === sid) return fail("Pilih sesi lain.");
      const result = await client.query(
        `UPDATE ${table} SET revoked_at=now()${s.businessId ? ",is_revoked=true" : ""}
        WHERE user_id=$1 AND id=$2 AND id<>$3 AND ${valid}`,
        [id, target, sid],
      );
      return result.rowCount ? ok({ saved: true }) : fail("Sesi tidak tersedia.", 404);
    }
    if (action === "others") {
      await revoke(client, id, sid);
      return ok({ saved: true });
    }
    if (!ready()) return fail("Kunci Authenticator belum dikonfigurasi.", 503);
    const code = typeof data.code === "string" ? data.code.trim() : "";
    if (action === "confirm") {
      const codes = await confirmEnrollment(client, id, sid, code);
      if (!codes) return fail("Kode salah atau pemasangan kedaluwarsa.");
      await revoke(client, id, sid);
      return ok({ codes });
    }
    const pass = typeof data.password === "string" ? data.password : "";
    if (!pass || pass.length > 512) return fail("Masukkan kata sandi saat ini.");
    const verified =
      id === PLATFORM_ID
        ? verifyPlatformAdminCredentials(getPlatformAdminUsername(), pass)
        : (
            await client.query(
              "SELECT 1 FROM public.app_users WHERE id=$1 AND password_hash=crypt($2,password_hash) FOR UPDATE",
              [id, pass],
            )
          ).rowCount;
    if (!verified) return fail("Kata sandi tidak cocok.");
    if (action === "begin") {
      const secret = await beginEnrollment(client, id, sid);
      return secret
        ? ok({ secret, account: id === PLATFORM_ID ? "Superadmin" : s.email })
        : fail("Verifikasi dua langkah sudah aktif.", 409);
    }
    if (action === "disable") {
      const status = await verifyFactor(client, id, code);
      if (status !== "verified" && status !== "recovery")
        return fail("Gunakan kode terbaru atau kode pemulihan.");
      await client.query("DELETE FROM public.auth_factors WHERE user_id=$1", [id]);
      await revoke(client, id, sid);
      return ok({ saved: true });
    }
    return fail("Tindakan tidak tersedia.");
  });
}
export async function POST(request: Request) {
  try {
    return await handle(request);
  } catch {
    return fail("Keamanan akun sementara tidak tersedia.", 503);
  }
}
export const GET = POST;
