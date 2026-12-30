import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";

export const SESSION_COOKIE_NAME = "lumapos_session";
export const LAST_ACTIVE_COOKIE_NAME = "lumapos_last_active";
export const PIN_LOCK_COOKIE_NAME = "lumapos_pin_locked";

// Batas tidak aktif 15 menit (auto-logout di client & server)
export const SESSION_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const SESSION_SCHEMA_VERSION = 3;
const SESSION_SECONDS = 2 * 60 * 60;

export interface SessionPayload {
  userId: string;
  email: string;
  fullName: string;
  role: "owner" | "co_owner_finance" | "outlet_manager" | "cashier" | "warehouse_staff";
  businessId?: string | null;
  outletId?: string | null;
  sessionId?: string | null;
  isPlatformAdmin?: boolean;
  mustChangePassword?: boolean;
  expiresAtMs?: number;
  renewalOnly?: boolean;
}

function getSecretKey(): Uint8Array {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error("AUTH_SECRET wajib diisi minimal 32 karakter, termasuk saat pratinjau.");
  }
  return new TextEncoder().encode(secret);
}

export function isHttpsRequest(request?: Request): boolean {
  if (!request) return process.env.NEXT_PUBLIC_SITE_URL?.startsWith("https://") ?? false;
  const proto = request.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  return request.url.startsWith("https://");
}

/**
 * Cookie tanpa maxAge/expires = Session Cookie murni.
 * Browser otomatis menghapus sesi saat browser ditutup sepenuhnya.
 */
export function getSessionCookieOptions(request?: Request) {
  return {
    httpOnly: true,
    secure: isHttpsRequest() || isHttpsRequest(request),
    sameSite: "lax" as const,
    path: "/",
  };
}

export async function signSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload, v: SESSION_SCHEMA_VERSION })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("lumapos")
    .setAudience("session")
    .setIssuedAt()
    .setExpirationTime(
      Math.floor(Math.min(payload.expiresAtMs ?? Infinity, Date.now() + SESSION_SECONDS * 1000) / 1000),
    )
    .sign(getSecretKey());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey(), {
      algorithms: ["HS256"],
      issuer: "lumapos",
      audience: "session",
      requiredClaims: ["exp", "iat"],
    });
    if (
      payload.v !== SESSION_SCHEMA_VERSION ||
      typeof payload.exp !== "number" ||
      typeof payload.iat !== "number" ||
      payload.iat > Date.now() / 1000 + 30 ||
      payload.exp - payload.iat > SESSION_SECONDS ||
      typeof payload.userId !== "string" ||
      !payload.userId ||
      typeof payload.sessionId !== "string" ||
      !payload.sessionId ||
      !["owner", "co_owner_finance", "outlet_manager", "cashier", "warehouse_staff"].includes(
        String(payload.role),
      )
    ) {
      return null;
    }
    return {
      renewalOnly: payload.renewalOnly === true,
      expiresAtMs: payload.exp * 1000,
      userId: String(payload.userId),
      email: String(payload.email),
      fullName: String(payload.fullName),
      role: payload.role as SessionPayload["role"],
      businessId: payload.businessId ? String(payload.businessId) : null,
      outletId: payload.outletId ? String(payload.outletId) : null,
      sessionId: payload.sessionId ? String(payload.sessionId) : null,
      isPlatformAdmin: payload.isPlatformAdmin === true,
      mustChangePassword: payload.mustChangePassword === true,
    };
  } catch {
    return null;
  }
}

// A keepalive is valid only for the device that requested it and never extends the main token.
export async function signActivity(id: SessionPayload["sessionId"]) {
  if (!id) throw new Error("ID sesi tidak tersedia.");
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("lumapos")
    .setAudience("activity")
    .setSubject(id)
    .setIssuedAt()
    .setExpirationTime(Math.floor((Date.now() + SESSION_IDLE_TIMEOUT_MS) / 1000))
    .sign(getSecretKey());
}

export async function validActivity(value: string | undefined, id: SessionPayload["sessionId"]) {
  if (!value || !id) return false;
  try {
    await jwtVerify(value, getSecretKey(), {
      algorithms: ["HS256"],
      issuer: "lumapos",
      audience: "activity",
      subject: id,
      requiredClaims: ["iat", "exp"],
      maxTokenAge: SESSION_IDLE_TIMEOUT_MS / 1000,
    });
    return true;
  } catch {
    return false;
  }
}

export async function getServerSession(allowRenewal = false): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  const session = await verifySessionToken(token);
  if (!session || (session.renewalOnly && !allowRenewal)) return null;
  return (await validActivity(cookieStore.get(LAST_ACTIVE_COOKIE_NAME)?.value, session.sessionId))
    ? session
    : null;
}
