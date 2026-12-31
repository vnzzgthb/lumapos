import { NextResponse } from "next/server";
import { isUuid, readJson, requireRole } from "@/lib/api/routeHelpers";
import { withPlatformTransaction } from "@/lib/db/pool";
import { requireSuperAdmin } from "./admin";
import { registrationReady } from "./mail";
import { catalog, storefrontPlans, type Rates } from "./pricing";
import { memberWhatsApp } from "./memberSupport";

const result = (data: unknown, status = 200) =>
  NextResponse.json(status === 200 ? { data } : { error: data }, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const clean = (s: unknown) => (typeof s === "string" && !s.includes("\0") ? s.trim() : "");

// The route, never the submitted form, chooses the kind of session.
export async function support(request: Request, admin: boolean) {
  const fields =
    "t.id,t.subject,t.category,t.state,t.version,t.updated_at" + (admin ? ",w.email AS customer" : "");
  const source =
    "public.platform_tickets t" +
    (admin ? " JOIN public.platform_owner_whitelist w ON w.id=t.license_id" : "");
  const auth = admin ? await requireSuperAdmin() : await requireRole(["owner"]);
  if ("response" in auth) return auth.response;
  const session = auth.session;
  if (
    process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true" ||
    (!admin && (session.isPlatformAdmin || session.renewalOnly))
  )
    return result("Akses terbatas.", 403);
  const write = request.method === "POST";
  const body = write ? await readJson(request, 16384) : null;
  if (write && !body) return result("Permintaan tidak valid.", 400);
  const params = new URL(request.url).searchParams;
  const id = body ? body.id : params.get("id");

  return withPlatformTransaction(session.userId, async (client) => {
    // Serialize new tickets per license so the unresolved limit holds across tabs.
    const member = admin
      ? null
      : (
          await client.query(
            `SELECT w.id,w.expires_at FROM public.platform_owner_whitelist w
       JOIN public.businesses b ON b.owner_user_id=w.user_id
       WHERE b.id=$1 AND w.user_id=$2 AND w.deleted_at IS NULL AND w.status='active'
       AND (w.expires_at IS NULL OR w.expires_at>now())
       ${write ? "FOR UPDATE OF w" : ""}`,
            [session.businessId, session.userId],
          )
        ).rows[0];
    if (!admin && !member) return result("Khusus pemilik dengan lisensi aktif.", 403);
    const license: string | null = admin ? null : member.id;
    await client.query("SELECT set_config('app.ticket_scope',$1,true)", [license ?? "admin"]);

    if (!body && id === null) {
      const page = Number(params.get("page") ?? 0);
      const state = params.get("state");
      if (
        !Number.isInteger(page) ||
        page < 0 ||
        page > 100000 ||
        (state !== null && !["open", "answered", "closed"].includes(state))
      )
        return result("Filter tidak valid.", 400);
      const inbox = await client.query(
        `SELECT ${fields} FROM ${source}
         WHERE ($1::uuid IS NULL OR t.license_id=$1) AND ($2::text IS NULL OR t.state=$2)
         ORDER BY t.updated_at DESC,t.id LIMIT 11 OFFSET $3`,
        [license, state, page * 10],
      );
      const data = { tickets: inbox.rows.slice(0, 10), more: inbox.rows.length > 10 };
      if (admin) return result(data);
      const { settings, signup_open } = (
        await client.query("SELECT settings,signup_open FROM public.platform_pricing")
      ).rows[0];
      const codes =
        signup_open && registrationReady() && storefrontPlans(catalog(settings)).length
          ? (settings as Rates).vouchers
              .filter((v) => v.referrer === license)
              .map(({ code, percent }) => ({ code, percent }))
          : [];
      const stats = await client.query(
        `SELECT count(DISTINCT license_id)::int AS paid FROM public.platform_invoices
         WHERE status='paid' AND closed_by='midtrans:production' AND pricing_snapshot->>'referrer'=$1`,
        [license],
      );
      return result({
        ...data,
        codes,
        paid: stats.rows[0].paid,
        adminWa: memberWhatsApp(member.expires_at, false),
      });
    }

    const message = clean(body?.message);
    if (body && body.action !== "close" && (!message || message.length > 1500))
      return result("Tulis pesan sepanjang 1–1.500 karakter.", 400);
    const entry = JSON.stringify([{ admin, message, at: new Date().toISOString() }]);
    if (body?.action === "create") {
      if (admin) return result("Hanya pemilik dapat membuka tiket.", 403);
      const subject = clean(body.subject),
        category = clean(body.category);
      if (
        subject.length < 4 ||
        subject.length > 100 ||
        !["Kasir", "Stok", "Pembayaran", "Langganan", "Lainnya"].includes(category)
      )
        return result("Periksa kategori dan judul tiket.", 400);
      const active = await client.query(
        "SELECT subject,messages->0->>'message' AS first FROM public.platform_tickets WHERE license_id=$1 AND state<>'closed'",
        [license],
      );
      if (active.rows.some((t) => t.subject === subject && t.first === message))
        return result("Tiket ini sudah dikirim. Periksa daftar tiket.", 409);
      if (active.rows.length >= 5) return result("Selesaikan salah satu dari lima tiket aktif dahulu.", 409);
      const created = await client.query(
        "INSERT INTO public.platform_tickets(license_id,subject,category,messages) VALUES($1,$2,$3,$4) RETURNING id",
        [license, subject, category, entry],
      );
      return result(created.rows[0]);
    }
    if (!isUuid(id)) return result("Nomor tiket tidak valid.", 400);
    const ticket = (
      await client.query(
        `SELECT ${fields},t.messages FROM ${source}
       WHERE t.id=$1 AND ($2::uuid IS NULL OR t.license_id=$2) ${write ? "FOR UPDATE OF t" : ""}`,
        [id, license],
      )
    ).rows[0];
    if (!ticket) return result("Tiket tidak ditemukan.", 404);
    if (!body) return result(ticket);
    const close = body.action === "close";
    if (!close && body.action !== "reply") return result("Tindakan tidak valid.", 400);
    if (ticket.state === "closed" || ticket.version !== body.version)
      return result("Tiket berubah atau sudah selesai. Muat ulang percakapan.", 409);
    if (!close && ticket.messages.length >= 50)
      return result("Batas 50 pesan. Selesaikan tiket dan buat tiket baru.", 409);
    await client.query(
      `UPDATE public.platform_tickets SET state=$2,version=version+1,updated_at=clock_timestamp(),
       messages=messages || $3::jsonb WHERE id=$1 AND ($4::uuid IS NULL OR license_id=$4)`,
      [id, close ? "closed" : admin ? "answered" : "open", close ? "[]" : entry, license],
    );
    return result({ id });
  });
}
