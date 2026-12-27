import type { PoolClient } from "pg";
import crypto from "crypto";
import { authQuery } from "@/lib/db/pool";

export interface TenantAccessResult {
  ok: boolean;
  reason?: "suspended" | "expired" | "db_error";
  maxOutlets: number;
  maxStaff: number;
  expiresAt?: string | null;
}

const DEFAULT_QUOTAS = { maxOutlets: 5, maxStaff: 25 };
const CACHE_TTL_MS = 20_000;

const accessCache = new Map<string, { expiresAt: number; value: TenantAccessResult }>();

function safeEquals(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function getPlatformAdminUsername(): string {
  return (process.env.PLATFORM_ADMIN_USERNAME || "superadmin").trim().toLowerCase();
}

export function verifyPlatformAdminCredentials(identifier: string, password: string): boolean {
  const expectedUser = getPlatformAdminUsername();
  const expectedPass =
    process.env.PLATFORM_ADMIN_PASSWORD ||
    (process.env.NODE_ENV !== "production" ? "SuperAdmin123!" : "");
  if (!expectedPass) return false;
  return safeEquals(identifier.trim().toLowerCase(), expectedUser) && safeEquals(password, expectedPass);
}

export function isPlatformAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  const username = getPlatformAdminUsername();
  const extras = (process.env.PLATFORM_ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return (
    normalized === username ||
    normalized === `${username}@platform.lumapos.local` ||
    extras.includes(normalized)
  );
}

export function normalizeOwnerLogin(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (!clean) return "";
  return clean.includes("@") ? clean : `${clean}@owner.lumapos.local`;
}

export function formatOwnerUsername(email: string): string {
  return email.endsWith("@owner.lumapos.local")
    ? email.replace(/@owner\.lumapos\.local$/i, "")
    : email;
}

export function invalidateTenantAccessCache(businessId?: string) {
  if (businessId) {
    accessCache.delete(businessId);
  } else {
    accessCache.clear();
  }
}

export async function checkTenantAccessByBusinessId(
  businessId: string, fresh = false
): Promise<TenantAccessResult> {
  const now = Date.now();
  const cached = accessCache.get(businessId);
  if (!fresh && cached && cached.expiresAt > now) {
    return cached.value;
  }

  try {
    const res = await authQuery<{
      owner_email: string | null;
      status: "active" | "suspended" | null;
      max_outlets: number | null;
      max_staff: number | null;
      expires_at: string | null;
    }>(
      `SELECT u.email AS owner_email,
              w.status,
              w.max_outlets,
              w.max_staff,
              w.expires_at::text AS expires_at
       FROM public.businesses b
       LEFT JOIN public.app_users u ON u.id = b.owner_user_id
       LEFT JOIN public.platform_owner_whitelist w
         ON w.user_id = u.id OR LOWER(w.email) = LOWER(u.email)
       WHERE b.id = $1
       LIMIT 1`,
      [businessId]
    );

    const row = res.rows[0];
    let result: TenantAccessResult = { ok: true, ...DEFAULT_QUOTAS };

    if (row && !isPlatformAdminEmail(row.owner_email)) {
      if (row.status === "suspended") {
        result = {
          ok: false,
          reason: "suspended",
          maxOutlets: row.max_outlets ?? 1,
          maxStaff: row.max_staff ?? 3,
          expiresAt: row.expires_at,
        };
      } else if (row.expires_at && new Date(row.expires_at).getTime() <= now) {
        result = {
          ok: false,
          reason: "expired",
          maxOutlets: row.max_outlets ?? 1,
          maxStaff: row.max_staff ?? 3,
          expiresAt: row.expires_at,
        };
      } else if (row.max_outlets || row.max_staff) {
        result = {
          ok: true,
          maxOutlets: row.max_outlets ?? DEFAULT_QUOTAS.maxOutlets,
          maxStaff: row.max_staff ?? DEFAULT_QUOTAS.maxStaff,
          expiresAt: row.expires_at,
        };
      }
    }

    if (accessCache.size > 1000) accessCache.clear();
    const validUntil = result.ok && result.expiresAt ? Date.parse(result.expiresAt) : Infinity;
    accessCache.set(businessId, { expiresAt: Math.min(validUntil, now + CACHE_TTL_MS), value: result });
    return result;
  } catch (err) {
    console.error("checkTenantAccessByBusinessId DB error (fail-closed):", err);
    return { ok: false, reason: "db_error", maxOutlets: 1, maxStaff: 1 };
  }
}

// Share a transaction lock with quota edits, then read current limits after
// any concurrent outlet or staff registration has committed.
export async function lockQuota(client: PoolClient, businessId: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text, 16))", [businessId]);
}

export async function currentQuotaForWrite(client: PoolClient, businessId: string) {
  await lockQuota(client, businessId);
  const access = await checkTenantAccessByBusinessId(businessId, true);
  if (!access.ok) throw { code: "P0001", message: "Lisensi tidak aktif atau gagal diverifikasi." };
  return access;
}
