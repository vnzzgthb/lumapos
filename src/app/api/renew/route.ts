import { memberWhatsApp } from "@/lib/platform/memberSupport";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getServerSession, PIN_LOCK_COOKIE_NAME } from "@/lib/auth/session";
import { checkSessionRevokedStatus, readJson } from "@/lib/api/routeHelpers";
import { hasCurrentAssignment } from "@/lib/api/outletScope";
import { withUserDbContext, withPlatformTransaction } from "@/lib/db/pool";
import { recordChange } from "@/lib/platform/admin";
import { catalog, price, type Rates } from "@/lib/platform/pricing";
import { snapConfig, startQris, syncSnap } from "@/lib/platform/snap";

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const ok = (data: unknown) =>
  NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
const stale = () => fail("Tagihan atau harga berubah. Periksa kembali sebelum membayar.", 409);
async function handle(body: Record<string, unknown>) {
  const session = await getServerSession(true);
  if (!session || !session.sessionId) return fail("Masuk kembali untuk melanjutkan.", 401);
  if (
    session.role !== "owner" ||
    session.mustChangePassword ||
    !session.businessId ||
    session.isPlatformAdmin ||
    process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true"
  )
    return fail("Khusus pemilik usaha.", 403);
  if ((await cookies()).get(PIN_LOCK_COOKIE_NAME)?.value === "1") return fail("PIN_LOCKED", 423);
  const { userId, businessId } = session;
  const active = await checkSessionRevokedStatus(session);
  if (active !== "active") return fail("Sesi tidak aktif.", active === "revoked" ? 401 : 503);
  const assigned = await withUserDbContext(userId, (c) => hasCurrentAssignment(c, { ...session, businessId }));
  if (!assigned) return fail("Penugasan tidak aktif.", 403);
  const config = snapConfig();
  const result = await withPlatformTransaction(userId, async (client) => {
    // Scope the platform connection to the authenticated owner, never to an ID in the request.
    const {
      rows: [w],
    } = await client.query(
      `SELECT w.id,w.expires_at,w.daily_override,w.plan_name,w.updated_at::text AS version
    FROM public.platform_owner_whitelist w JOIN public.businesses b ON b.owner_user_id=w.user_id
    WHERE b.id=$1 AND w.user_id=$2 AND w.deleted_at IS NULL AND w.status='active' FOR UPDATE OF w`,
      [businessId, userId],
    );
    if (!w) return fail("Akun tidak tersedia.", 403);
    const {
      rows: [p],
    } = await client.query("SELECT settings,revision FROM public.platform_pricing FOR SHARE");
    const raw = p.settings as Rates;
    const { vouchers, ...rates } = raw;
    rates.daily = w.daily_override ?? raw.daily;
    // A negotiated daily rate overrides public prices, including fixed packages.
    if (w.daily_override != null && rates.packages) {
      rates.packages = Object.fromEntries(Object.entries(rates.packages).filter(([,v])=>v===0));
    }
    const version = w.version + "-" + p.revision;
    const {
      rows: [bill],
    } = await client.query(
      `SELECT i.id,i.number,i.days,i.amount,
    s.id AS attempt,s.state,s.qris,s.qr_until,s.redirect_url,s.mode,s.merchant FROM public.platform_invoices i
    LEFT JOIN public.platform_snap s ON s.invoice_id=i.id AND s.state IN ('pending','creating')
    WHERE i.license_id=$1 AND i.status='open' FOR UPDATE OF i`,
      [w.id],
    );
    const matches = !bill?.attempt || (config?.mode === bill.mode && config?.merchant === bill.merchant);
    if (body.action === "view") {
      const { rows: history } = await client.query(
        `SELECT number,days,amount,closed_at,renewed_until,closed_by='midtrans:sandbox' AS sandbox FROM public.platform_invoices
     WHERE license_id=$1 AND status='paid' ORDER BY closed_at DESC LIMIT 12`,
        [w.id],
      );
      return ok({
        expires: w.expires_at,
        plan: w.plan_name,
        plans: catalog(rates),
        version,
        history,
        restricted: !!session.renewalOnly,
        adminWa: memberWhatsApp(w.expires_at, !!session.renewalOnly),
        mode: config?.mode ?? null,
        bill: bill
          ? {
              id: bill.id,
              number: bill.number,
              days: bill.days,
              amount: Number(bill.amount),
              processing: !!bill.attempt,
              url: matches && !bill.qris ? bill.redirect_url : null,
              image: matches && bill.qris ? bill.redirect_url : null, until:bill.qr_until,
            }
          : null,
      });
    }
    if (!w.expires_at) return fail("Lisensi Lifetime tidak perlu diperpanjang.");
    if (body.action === "sync") {
      if (!bill?.attempt) return ok({ refresh: true });
      if (!matches) return fail("Hubungi admin untuk memeriksa transaksi ini.", 409);
      return { sync: String(bill.attempt) };
    }
    if (body.version !== version || body.previous !== (bill?.id ?? null)) return stale();
    if (bill?.attempt) return fail("Pembayaran masih diproses. Periksa statusnya.", 409);
    let invoiceId = bill?.id;
    let amount = Number(bill?.amount);
    if (body.action === "quote" || body.action === "create") {
      const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
      const promo = vouchers.find((v) => v.code === code);
      if (promo?.referrer) return fail("Kode referral hanya untuk pendaftaran baru.");
      if (code && !promo) return fail("Kode voucher tidak berlaku.");
      const quote = price(rates, Number.isInteger(body.days) ? Number(body.days) : 0, promo?.percent);
      if (!quote) return fail("Paket ini tidak tersedia.");
      if (body.action === "quote") return ok({ days: quote.days, amount: quote.amount });
      amount = quote.amount;
      if (body.amount !== amount) return stale();
      if (bill) {
        if (body.replace !== true) return stale();
        await client.query(
          `UPDATE public.platform_invoices SET status='void',closed_at=now(),closed_by=$2,
       void_reason='Diganti oleh pemilik dengan paket baru' WHERE id=$1`,
          [bill.id, session.email],
        );
      }
      const created = await client.query(
        `INSERT INTO public.platform_invoices(license_id,amount,days,plan_name,due_at,issued_by,pricing_snapshot)
     SELECT id,$2,$3,plan_name,expires_at,$4,$5 FROM public.platform_owner_whitelist WHERE id=$1 RETURNING id`,
        [w.id, amount, quote.days, session.email, JSON.stringify({ ...quote, code, revision: p.revision })],
      );
      invoiceId = created.rows[0].id;
      await recordChange(client, w.id, "issue", session.email);
      return ok({ saved: true });
    }
    if (body.action !== "snap" || !invoiceId || body.amount !== amount || !config)
      return fail("Pembayaran tidak tersedia.");
    const attempt = await client.query(
      `INSERT INTO public.platform_snap(invoice_id,mode,merchant,qris) VALUES($1,$2,$3,true) RETURNING id`,
      [invoiceId, config.mode, config.merchant],
    );
    return { create: String(attempt.rows[0].id), amount };
  });
  if (result instanceof Response) return result;
  if ("sync" in result && result.sync) return ok({ state: await syncSnap(result.sync) });
  if (!config || !("create" in result) || !result.create) return stale();
  return ok(await startQris(config, result.create, result.amount));
}
async function run(body: Record<string, unknown>) {
  try {
    return await handle(body);
  } catch {
    return fail("Layanan belum tersedia. Periksa status pembayaran sebelum mencoba lagi.", 503);
  }
}
export function GET() {
  return run({ action: "view" });
}
export async function POST(request: Request) {
  return run((await readJson(request)) ?? {});
}
