import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";

export const PLATFORM_ID = "00000000-0000-0000-0000-000000000001";
export function ready() {
  const value = process.env.AUTH_MFA_KEY?.trim() ?? "";
  return (
    /^[0-9a-f]{64}$/i.test(value) &&
    value !== process.env.AUTH_SECRET?.trim() &&
    value !== process.env.PLATFORM_ADMIN_PASSWORD
  );
}
function key() {
  if (!ready()) throw Error("Missing authenticator key");
  return Buffer.from(process.env.AUTH_MFA_KEY!.trim(), "hex");
}
function seal(id: string, seed: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(id));
  const ciphertext = Buffer.concat([cipher.update(seed), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}
function open(id: string, encoded: string) {
  const data = Buffer.from(encoded, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key(), data.subarray(0, 12));
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]);
}

// 20 random bytes encode to exactly 32 RFC 4648 base32 symbols.
function encode(seed: Buffer) {
  const bits = [...seed].map((n) => n.toString(2).padStart(8, "0")).join("");
  return bits
    .match(/.{5}/g)!
    .map((v) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[parseInt(v, 2)])
    .join("");
}

// RFC 6238 (Google Authenticator defaults), allow one step of clock drift.
function matchStep(seed: Buffer, code: string, last: number) {
  if (!/^\d{6}$/.test(code)) return null;
  const step = Math.floor(Date.now() / 30000);
  for (const n of [step, step - 1, step + 1]) {
    if (n <= last) continue;
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(n));
    const mac = createHmac("sha1", seed).update(counter).digest();
    const value = (mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1000000;
    if (timingSafeEqual(Buffer.from(String(value).padStart(6, "0")), Buffer.from(code))) return n;
  }
  return null;
}
const recoveryHash = (id: string, code: string) =>
  createHmac("sha256", key())
    .update("recovery:" + id + ":" + code)
    .digest("hex");

export async function lockAccount(client: PoolClient, id: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,25))", [id]);
}

export async function beginEnrollment(client: PoolClient, id: string, session: string) {
  const seed = randomBytes(20);
  const r = await client.query(
    `INSERT INTO public.auth_factors(user_id,pending,pending_session,pending_until)
    VALUES($1,$2,$3,now()+interval '10 minutes') ON CONFLICT(user_id) DO UPDATE
    SET pending=excluded.pending,pending_session=excluded.pending_session,pending_until=excluded.pending_until
    WHERE auth_factors.secret IS NULL`,
    [id, seal(id, seed), session],
  );
  return r.rowCount ? encode(seed) : null;
}
export async function confirmEnrollment(client: PoolClient, id: string, session: string, code: string) {
  const {
    rows: [row],
  } = await client.query(
    `SELECT pending FROM public.auth_factors
    WHERE user_id=$1 AND secret IS NULL AND pending_session=$2 AND pending_until>now() FOR UPDATE`,
    [id, session],
  );
  if (!row?.pending) return null;
  const step = matchStep(open(id, row.pending), code, -1);
  if (step === null) return null;
  const codes = Array.from({ length: 8 }, () => randomBytes(10).toString("hex").match(/.{5}/g)!.join("-"));
  await client.query(
    `UPDATE public.auth_factors SET secret=pending,last_step=$2,recovery=$3,
    pending=NULL,pending_session=NULL,pending_until=NULL WHERE user_id=$1`,
    [id, step, codes.map((c) => recoveryHash(id, c.replaceAll("-", "")))],
  );
  return codes;
}

export async function verifyFactor(client: PoolClient, id: string, input: string) {
  const {
    rows: [row],
  } = await client.query(
    "SELECT secret,last_step,recovery FROM public.auth_factors WHERE user_id=$1 FOR UPDATE",
    [id],
  );
  if (!row?.secret) return "off";
  if (!input) return "required";
  const code = input.replace(/[\s-]/g, "").toLowerCase();
  if (/^[a-f0-9]{20}$/.test(code)) {
    const digest = recoveryHash(id, code);
    if (!row.recovery.includes(digest)) return "invalid";
    await client.query("UPDATE public.auth_factors SET recovery=array_remove(recovery,$2) WHERE user_id=$1", [
      id,
      digest,
    ]);
    return "recovery";
  }
  const step = matchStep(open(id, row.secret), code, Number(row.last_step));
  if (step === null) return "invalid";
  await client.query("UPDATE public.auth_factors SET last_step=$2 WHERE user_id=$1", [id, step]);
  return "verified";
}
