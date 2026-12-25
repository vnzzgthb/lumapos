import { hasCurrentAssignment } from "@/lib/api/outletScope";
import crypto from "crypto";
import Decimal from "decimal.js";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  getServerSession,
  LAST_ACTIVE_COOKIE_NAME,
  PIN_LOCK_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  type SessionPayload,
} from "@/lib/auth/session";
import { checkTenantAccessByBusinessId } from "@/lib/auth/platformAdmin";
import { authQuery, withUserDbContext } from "@/lib/db/pool";

const SESSION_CHECK_TTL_MS = 15_000;
const revokedSessionCache = new Map<string, { expiresAt: number; isRevoked: boolean }>();

export function markSessionRevoked(sessionId: string) {
  revokedSessionCache.set(sessionId, {
    expiresAt: Date.now() + 2 * 60 * 60 * 1000,
    isRevoked: true,
  });
}

async function checkSessionRevokedStatus(
  sessionId: string
): Promise<"active" | "revoked" | "db_error"> {
  const now = Date.now();
  const cached = revokedSessionCache.get(sessionId);
  if (cached && cached.expiresAt > now) {
    return cached.isRevoked ? "revoked" : "active";
  }

  try {
    const res = await authQuery<{ is_revoked: boolean }>(
      "SELECT is_revoked FROM public.active_sessions WHERE id = $1 LIMIT 1",
      [sessionId]
    );
    const isRevoked = res.rows.length === 0 || res.rows[0].is_revoked === true;
    if (revokedSessionCache.size > 2000) revokedSessionCache.clear();
    revokedSessionCache.set(sessionId, { expiresAt: now + SESSION_CHECK_TTL_MS, isRevoked });
    return isRevoked ? "revoked" : "active";
  } catch (err) {
    console.error("isSessionRevoked DB check failed (fail-closed):", err);
    return "db_error";
  }
}

export type StaffRole = SessionPayload["role"];
export type AuthedSession = SessionPayload & { businessId: string };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_MAX_MONEY = new Decimal("999999999999999.99");

export { isUuid } from "./outletScope";

export function isDateStr(raw: unknown): raw is string {
  if (typeof raw !== "string" || !DATE_RE.test(raw)) return false;
  const parsed = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === raw;
}

// End dates are inclusive in the UI. SQL uses [start WIB, midnight after end WIB).
export function ownerPeriod(params: URLSearchParams, now = new Date()) {
  const start = params.get("startDate");
  const end = params.get("endDate");
  if (start === null && end === null) {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(now);
    return { start: today.slice(0, 7) + "-01", end: today };
  }
  if (!isDateStr(start) || !isDateStr(end) || start > end) return null;
  return { start, end };
}

export function docCode(prefix: string): string {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `${prefix}-${day}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

export async function requireRole(
  allowedRoles: readonly StaffRole[],
  opts?: { allowPinLocked?: boolean }
): Promise<{ session: AuthedSession } | { response: NextResponse }> {
  const session = await getServerSession();
  if (!session) {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (session.mustChangePassword) {
    return {
      response: NextResponse.json(
        { error: "MUST_CHANGE_PASSWORD: Wajib mengganti password awal terlebih dahulu." },
        { status: 403 }
      ),
    };
  }
  if (!opts?.allowPinLocked) {
    const store = await cookies();
    if (store.get(PIN_LOCK_COOKIE_NAME)?.value === "1") {
      return {
        response: NextResponse.json(
          { error: "PIN_LOCKED: Layar sedang terkunci PIN. Buka kunci terlebih dahulu." },
          { status: 423 }
        ),
      };
    }
  }
  if (!session.businessId) {
    return {
      response: NextResponse.json(
        { error: "Selesaikan onboarding usaha terlebih dahulu." },
        { status: 403 }
      ),
    };
  }
  if (!allowedRoles.includes(session.role)) {
    return { response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }

  const demoMode = process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true";
  if (!demoMode && process.env.DATABASE_URL) {
    if (session.sessionId) {
      const sesStatus = await checkSessionRevokedStatus(session.sessionId);
      if (sesStatus === "db_error") {
        return {
          response: NextResponse.json(
            { error: "Verifikasi sesi database sementara tidak tersedia. Coba lagi." },
            { status: 503 }
          ),
        };
      }
      if (sesStatus === "revoked") {
        const res = NextResponse.json(
          { error: "SESSION_REVOKED: Sesi Anda dihentikan karena login di perangkat lain atau dicabut Admin." },
          { status: 401 }
        );
        res.cookies.delete(SESSION_COOKIE_NAME);
        res.cookies.delete(LAST_ACTIVE_COOKIE_NAME);
        res.cookies.delete(PIN_LOCK_COOKIE_NAME);
        return { response: res };
      }
    }
    try {
      const current = await withUserDbContext(session.userId, (client) =>
        hasCurrentAssignment(client, { ...session, businessId: session.businessId! })
      );
      if (!current) {
        return { response: NextResponse.json({ error: "Penugasan berubah atau cabang tidak aktif. Masuk kembali." }, { status: 403 }) };
      }
    } catch {
      return { response: NextResponse.json({ error: "Verifikasi penugasan tidak tersedia." }, { status: 503 }) };
    }
    const tenantAccess = await checkTenantAccessByBusinessId(session.businessId);
    if (!tenantAccess.ok) {
      if (tenantAccess.reason === "db_error") {
        return {
          response: NextResponse.json(
            { error: "Verifikasi lisensi database sementara tidak tersedia. Coba lagi." },
            { status: 503 }
          ),
        };
      }
      return {
        response: NextResponse.json(
          { error: "Akses usaha sedang ditangguhkan atau masa langganan berakhir." },
          { status: 403 }
        ),
      };
    }
  }

  return { session: { ...session, businessId: session.businessId } };
}

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function parseDecimal(
  raw: unknown,
  opts?: { maxDecimals?: number; max?: Decimal; allowZero?: boolean }
): Decimal | null {
  const maxDecimals = opts?.maxDecimals ?? 2;
  const max = opts?.max ?? DEFAULT_MAX_MONEY;
  const allowZero = opts?.allowZero ?? true;

  if (typeof raw !== "number" && typeof raw !== "string") return null;
  const str = String(raw).trim();
  if (!str) return null;
  try {
    const val = new Decimal(str);
    if (!val.isFinite() || val.isNegative()) return null;
    if (!allowZero && val.isZero()) return null;
    if (val.decimalPlaces() > maxDecimals) return null;
    if (val.gt(max)) return null;
    return val;
  } catch {
    return null;
  }
}

export function strField(raw: unknown, maxLen = 200): string {
  return typeof raw === "string" ? raw.trim().slice(0, maxLen) : "";
}

export function pgErrorResponse(err: unknown, context: string): NextResponse {
  const pgErr = err as { code?: string; message?: string };
  if (pgErr?.code === "P0001" && pgErr.message) {
    return NextResponse.json({ error: pgErr.message }, { status: 400 });
  }
  if (pgErr?.code === "23505") {
    return NextResponse.json({ error: "Data duplikat sudah terdaftar." }, { status: 409 });
  }
  if (pgErr?.code === "42501") {
    return NextResponse.json(
      { error: "Akses ditolak oleh kebijakan keamanan database." },
      { status: 403 }
    );
  }
  if (pgErr?.code === "22P02" || pgErr?.code === "23503" || pgErr?.code === "23514") {
    return NextResponse.json(
      { error: "Input tidak memenuhi aturan skema database." },
      { status: 400 }
    );
  }
  console.error(`${context} Error:`, err);
  return NextResponse.json({ error: "Terjadi kesalahan server database." }, { status: 500 });
}
