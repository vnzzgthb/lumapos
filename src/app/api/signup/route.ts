import { createHmac, randomBytes, randomInt } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { readJson } from "@/lib/api/routeHelpers";
import { checkLoginRateLimit, extractClientIp } from "@/lib/auth/rateLimit";
import { getSessionCookieOptions } from "@/lib/auth/session";
import { isPlatformAdminEmail } from "@/lib/auth/platformAdmin";
import { platformQuery, withPlatformTransaction } from "@/lib/db/pool";
import { registrationReady, sendOtp } from "@/lib/platform/mail";
import { catalog, price, type Rates } from "@/lib/platform/pricing";
import { snapConfig, startQris, syncSnap } from "@/lib/platform/snap";

const cookie = "lumapos_signup";
const actor = "00000000-0000-0000-0000-000000000001";
const ok = (data: unknown) =>
  NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const expired = () => fail("Sesi pendaftaran berakhir. Verifikasi email kembali.", 410);
const unavailable = () =>
  fail("Periksa kembali status pendaftaran sebelum membayar. Layanan sementara tidak tersedia.", 503);
const digest = (text: string) =>
  createHmac("sha256", process.env.AUTH_SECRET!)
    .update("signup:" + text)
    .digest("hex");
const clean = (s: unknown) => (typeof s === "string" ? s.trim() : "");
const existing = `SELECT 1 FROM public.app_users WHERE lower(email)=$1
 UNION ALL SELECT 1 FROM public.platform_owner_whitelist WHERE lower(email)=$1 LIMIT 1`;
const lock = "SELECT pg_advisory_xact_lock(hashtextextended($1,293))";

async function challenge(request: Request, raw: string, prepare: boolean) {
  const email = raw.toLowerCase();
  if (
    email.length > 160 ||
    !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) ||
    email.endsWith(".local") ||
    email.includes("..") ||
    isPlatformAdminEmail(email)
  )
    return fail("Gunakan alamat email pribadi yang valid.");
  const nonce = randomBytes(32).toString("hex");
  const token = digest(nonce);
  const sent = await withPlatformTransaction(actor, async (client) => {
    await client.query(lock, [email]);
    const {
      rows: [limit],
    } = await client.query(
      `SELECT count(*)>=5 OR coalesce(max(created_at)>now()-interval '60 seconds',false) AS blocked
   FROM public.platform_challenges WHERE email=$1 AND created_at>now()-interval '1 hour'`,
      [email],
    );
    if (limit.blocked) return false;
    await client.query("INSERT INTO public.platform_challenges(token,email) VALUES($1,$2)", [token, email]);
    return true;
  });
  if (!sent) return fail("Tunggu sebelum meminta kode lagi. Maksimal 5 kode per jam.", 429);
  // The browser binds its session before delivery. Older clients still send in one request.
  const res = prepare ? ok({ pending: { email, retryAfter: 60 } }) : await deliver(nonce, email);
  res.cookies.set(cookie, nonce, {
    ...getSessionCookieOptions(request),
    path: "/api/signup",
    sameSite: "strict",
    maxAge: 3600,
  });
  return res;
}

async function deliver(nonce: string, email: string) {
  const token = digest(nonce);
  const otp = String(randomInt(100000, 1000000));
  const result = await platformQuery(
    `UPDATE public.platform_challenges SET otp=$3
     WHERE token=$1 AND email=$2 AND otp IS NULL AND verified_at IS NULL
     AND created_at>now()-interval '60 seconds'`,
    [token, email, digest(nonce + ":" + otp)],
  );
  if (!result.rowCount) return expired();
  try {
    await sendOtp(email, otp, token);
    return ok({ sent: true });
  } catch {
    // The provider may already have accepted the message before the connection failed.
    return fail(
      "Pengiriman belum terkonfirmasi. Jika kode sudah masuk, masukkan di sini. Jika belum, kirim ulang setelah hitung mundur selesai.",
      503,
    );
  }
}

async function handle(request: Request, body: Record<string, unknown>) {
  const config = snapConfig();
  if (!config || !process.env.AUTH_SECRET) return ok({ open: false });
  const action = body.action;
  if (action !== "view" && !checkLoginRateLimit("signup:" + (extractClientIp(request) ?? "local")).allowed)
    return fail("Terlalu banyak permintaan. Tunggu beberapa menit.", 429);
  const {
    rows: [p],
  } = await platformQuery("SELECT signup_open,settings,revision FROM public.platform_pricing");
  const { vouchers, ...rates } = p.settings as Rates;
  const plans = catalog(rates);
  const open = Boolean(p.signup_open && plans.length && registrationReady());
  const info = { open, mode: config.mode, plans: open ? plans : undefined, revision: p.revision };
  if (action === "send" || action === "prepare") {
    if (!open) return fail("Pendaftaran ditutup.", 403);
    try {
      return await challenge(request, clean(body.email), action === "prepare");
    } catch {
      return fail("Kode belum bisa dikirim. Coba lagi setelah satu menit.", 503);
    }
  }
  const nonce = (await cookies()).get(cookie)?.value;
  if (!nonce) return action === "view" ? ok(info) : expired();
  if (action === "deliver") {
    if (!open) return fail("Pendaftaran ditutup.", 403);
    return deliver(nonce, clean(body.email).toLowerCase());
  }
  const token = digest(nonce);
  if (action === "verify") {
    const result = await platformQuery(
      `UPDATE public.platform_challenges
   SET failures=failures+1, verified_at=CASE WHEN otp=$2 THEN now() END,
   otp=CASE WHEN otp=$2 THEN NULL ELSE otp END
   WHERE token=$1 AND otp IS NOT NULL AND verified_at IS NULL AND failures<5 AND created_at>now()-interval '10 minutes'
   RETURNING verified_at`,
      [token, digest(nonce + ":" + clean(body.otp))],
    );
    if (!result.rows[0]?.verified_at) return fail("Kode salah atau kedaluwarsa. Maksimal 5 percobaan.");
  }
  const {
    rows: [user],
  } = await platformQuery(
    `SELECT email,verified_at,
     greatest(0,ceil(extract(epoch FROM created_at+interval '60 seconds'-now())))::int AS retry_after
     FROM public.platform_challenges WHERE token=$1 AND created_at>now()-interval '1 hour'
     AND (verified_at IS NOT NULL OR (failures<5 AND created_at>now()-interval '10 minutes'))`,
    [token],
  );
  if (!user?.verified_at) {
    if (action !== "view") return expired();
    return ok(
      user && open ? { ...info, pending: { email: user.email, retryAfter: user.retry_after } } : info,
    );
  }
  const email: string = user.email;
  const {
    rows: [order],
  } = await platformQuery(
    `SELECT s.id,s.state,s.redirect_url,s.qr_until,s.mode,s.merchant,
 g.amount,g.quote->>'days' AS days,i.number,i.closed_at,i.renewed_until FROM public.platform_signups g JOIN public.platform_snap s ON s.signup_id=g.id
 LEFT JOIN public.platform_invoices i ON i.id=s.invoice_id AND i.status='paid'
 WHERE g.email=$1 ORDER BY g.created_at DESC LIMIT 1`,
    [email],
  );
  if (order && order.state !== "closed") {
    if (order.mode !== config.mode || order.merchant !== config.merchant)
      return fail("Hubungi admin untuk memeriksa pembayaran.", 409);
    if (action === "sync" && ["creating", "pending"].includes(order.state))
      return ok({ state: await syncSnap(order.id) });
    if (action === "create") return fail("Periksa status tagihan yang sudah ada.", 409);
    return ok({
      ...info,
      email,
      order: {
        state: order.state,
        receipt: order.state==="paid" && order.number ? {
          number:order.number, days:Number(order.days), amount:order.amount, closed_at:order.closed_at,
          renewed_until:order.renewed_until, sandbox:order.mode==="sandbox"
        } : undefined,
        amount: Number(order.amount),
        days: order.days,
        image: order.redirect_url,
        until: order.qr_until,
      },
    });
  }
  if (isPlatformAdminEmail(email) || (await platformQuery(existing, [email])).rowCount)
    return ok({ ...info, registered: true });
  if (["view", "sync", "verify"].includes(String(action))) return ok({ ...info, email, closed: !!order });
  if (!open) return fail("Pendaftaran ditutup.", 403);
  const code = clean(body.code).toUpperCase();
  const promo = vouchers.find((v) => v.code === code);
  if (code && !promo) return fail("Voucher tidak berlaku.");
  const eligible = `SELECT 1 FROM public.platform_owner_whitelist WHERE id=$1 AND lower(email)<>lower($2)
    AND status='active' AND deleted_at IS NULL AND user_id IS NOT NULL AND (expires_at IS NULL OR expires_at>now())`;
  if (promo?.referrer && !(await platformQuery(eligible,[promo.referrer,email])).rowCount)
    return fail("Kode referral sudah tidak berlaku.");
  const quote = price(rates, Number.isInteger(body.days) ? Number(body.days) : 0, promo?.percent);
  if (!quote || body.revision !== p.revision)
    return fail("Paket tidak tersedia atau harga berubah. Muat ulang halaman.", 409);
  if (action === "quote") return ok({ days: quote.days, amount: quote.amount });
  const name = clean(body.name),
    shop = clean(body.shop),
    phone = clean(body.phone);
  const password = typeof body.password === "string" ? body.password : "";
  if (
    action !== "create" ||
    quote.amount !== body.amount ||
    ![name, shop].every((s) => s.length >= 2 && s.length <= 120) ||
    !/^\+?[0-9]{8,16}$/.test(phone) ||
    password.trim().length < 8 ||
    Buffer.byteLength(password) > 72 ||
    password.includes("\0")
  )
    return fail("Periksa data usaha, nominal dan kata sandi (8 karakter, maksimal 72 byte).");
  const id = await withPlatformTransaction(actor, async (client) => {
    await client.query(lock, [email]);
    if (
      !(
        await client.query(
          "SELECT 1 FROM public.platform_pricing WHERE revision=$1 AND signup_open FOR SHARE",
          [p.revision],
        )
      ).rowCount ||
      (promo?.referrer && !(await client.query(eligible+" FOR SHARE",[promo.referrer,email])).rowCount) ||
      (await client.query(existing, [email])).rowCount ||
      (await client.query("SELECT 1 FROM public.platform_signups WHERE email=$1 AND active", [email]))
        .rowCount
    )
      return null;
    const {
      rows: [g],
    } = await client.query(
      `INSERT INTO public.platform_signups(email,full_name,shop,phone,password_hash,quote,amount)
   VALUES($1,$2,$3,$4,crypt($5,gen_salt('bf',10)),$6,$7) RETURNING id`,
      [
        email,
        name,
        shop,
        phone,
        password,
        JSON.stringify({ ...quote, code, referrer: promo?.referrer, revision: p.revision }),
        quote.amount,
      ],
    );
    const {
      rows: [s],
    } = await client.query(
      `INSERT INTO public.platform_snap(signup_id,mode,merchant,qris)
    VALUES($1,$2,$3,true) RETURNING id`,
      [g.id, config.mode, config.merchant],
    );
    return s.id;
  });
  if (!id) return fail("Data berubah. Periksa kembali pendaftaran Anda.", 409);
  return ok(await startQris(config, id, quote.amount));
}

export async function GET(request: Request) {
  try {
    return await handle(request, { action: "view" });
  } catch {
    return unavailable();
  }
}
export async function POST(request: Request) {
  if (Number(request.headers.get("content-length")) > 8192) return fail("Data terlalu besar.", 413);
  const body = await readJson(request);
  if (!body) return fail("Data tidak valid.");
  if (body.action === "reset") {
    const res = ok({ reset: true });
    res.cookies.set(cookie, "", { ...getSessionCookieOptions(request), path: "/api/signup", maxAge: 0 });
    return res;
  }
  try {
    return await handle(request, body);
  } catch {
    return unavailable();
  }
}
