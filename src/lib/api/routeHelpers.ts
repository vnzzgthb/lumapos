import crypto from "crypto";
import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { getServerSession, type SessionPayload } from "@/lib/auth/session";

export type StaffRole = SessionPayload["role"];
export type AuthedSession = SessionPayload & { businessId: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_MAX_MONEY = new Decimal("999999999999999.99");

export function isUuid(raw: unknown): raw is string {
  return typeof raw === "string" && UUID_RE.test(raw);
}

export function isDateStr(raw: unknown): raw is string {
  if (typeof raw !== "string" || !DATE_RE.test(raw)) return false;
  const parsed = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === raw;
}

export function docCode(prefix: string): string {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `${prefix}-${day}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

export async function requireRole(
  allowedRoles: readonly StaffRole[]
): Promise<{ session: AuthedSession } | { response: NextResponse }> {
  const session = await getServerSession();
  if (!session) {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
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
