import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";

export const SESSION_COOKIE_NAME = "lumapos_session";

export interface SessionPayload {
  userId: string;
  email: string;
  fullName: string;
  role: "owner" | "co_owner_finance" | "outlet_manager" | "cashier" | "warehouse_staff";
  businessId?: string | null;
  outletId?: string | null;
  sessionId?: string | null;
}

function getSecretKey(): Uint8Array {
  const secret = process.env.AUTH_SECRET || "dev_fallback_secret_change_in_production_32chars";
  return new TextEncoder().encode(secret);
}

export async function signSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getSecretKey());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey());
    return {
      userId: String(payload.userId),
      email: String(payload.email),
      fullName: String(payload.fullName),
      role: payload.role as SessionPayload["role"],
      businessId: payload.businessId ? String(payload.businessId) : null,
      outletId: payload.outletId ? String(payload.outletId) : null,
      sessionId: payload.sessionId ? String(payload.sessionId) : null,
    };
  } catch {
    return null;
  }
}

export async function getServerSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}
