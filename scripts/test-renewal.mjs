import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";

export async function testRenewal({ base, db, cfg, request, owners, clerks }) {
  await db.query(readFileSync("db/init/28-flexible-billing.sql", "utf8"));
  const admin = await request("/api/auth/login", "", {
    identifier: "superadmin",
    secret: cfg.PLATFORM_ADMIN_PASSWORD,
    loginKind: "owner",
  });
  const root = "/api/superadmin/billing",
    api = "/api/renew";
  const summary = () => request(root, admin);
  const save = (body, n = 200) => request(root, admin, body, null, n);
  const owner = owners[0].cookie;
  const mine = (c = owner) => request(api, c);
  const send = (b, status = 200, c = owner) => request(api, c, b, null, status);
  const {
    rows: [a, b],
  } = await db.query("SELECT id,email FROM platform_owner_whitelist ORDER BY email");
  const details = () => request(root + "?id=" + a.id, admin);
  const status = (s) => writeFileSync(cfg.TEST_STATUS_FILE, s);
  const ctx = (view) => ({ version: view.version, previous: view.bill?.id ?? null });
  const ledger = async () => Number((await db.query("SELECT count(*) FROM journal_entries")).rows[0].count);
  const before = await ledger();
  await request(api, clerks[0].cookie, null, null, 403);
  await request(api, "", null, null, 401);
  // Superadmin has an authenticated device session but cannot renew as a tenant.
  await request(api, admin, null, null, 403);
  assert.deepEqual((await mine()).plans, []);
  const settings = {
    daily: 2000,
    min: 1,
    max: 365,
    monthly: 10,
    quarterly: 15,
    annual: 25,
    vouchers: [{ code: "HEMAT", percent: 20 }],
  };
  const pricing = { action: "pricing", revision: (await summary()).pricing.revision, settings };
  await save({ ...pricing, settings: { ...settings, annual: 100 } }, 400);
  const packages = { 7: 14000, 15: 28000, 30: 50000, 60: 95000, 90: 135000, 365: 480000 };
  const plans = { ...settings, packages, custom: false };
  await save({ ...pricing, settings: { ...plans, packages: { 13: 4500 } } }, 400);
  await save({ ...pricing, settings: { ...plans, packages: { 7: -10 } } }, 400);
  await save({ ...pricing, settings: { ...plans, custom: true } }, 400);
  await save({ ...pricing, settings: { ...plans, packages: { ...packages, 7: 0 } } });
  const limited = await mine();
  assert(!limited.plans.some((p) => p.days === 7));
  await send({ ...ctx(limited), action: "create", days: 7, amount: 14000 }, 400);
  pricing.revision = (await summary()).pricing.revision;
  await save({ ...pricing, settings: plans });
  const packaged = await mine();
  for (const [n, amount] of Object.entries(packages)) {
    assert.equal((await send({ ...ctx(packaged), action: "quote", days: Number(n) })).amount, amount);
  }
  await send({ ...ctx(packaged), action: "create", days: 15, amount: 1 }, 409);
  await send({ ...ctx(packaged), action: "quote", days: 17 }, 400);
  assert.equal((await send({ ...ctx(packaged), action: "quote", days: 30, code: "HEMAT" })).amount, 40000);
  pricing.revision = (await summary()).pricing.revision;
  await save(pricing);
  console.log("OK Enam paket, tarif tetap, voucher, pembatasan durasi dan validasi nominal");
  await save(pricing, 409);
  const initial = await mine();
  assert(!JSON.stringify(initial).includes("HEMAT"));
  for (const [days, amount] of [
    [15, 30000],
    [7, 14000],
    [30, 54000],
    [90, 153000],
    [365, 547500],
  ]) {
    assert.equal((await send({ ...ctx(initial), action: "quote", days })).amount, amount);
  }
  for (const days of [0, 1, 1.5, 17, 366]) await send({ ...ctx(initial), action: "quote", days }, 400);
  await send({ ...ctx(initial), action: "quote", days: 7, code: "missing" }, 400);
  assert.equal((await send({ ...ctx(initial), action: "quote", days: 30, code: "hemat" })).amount, 48000);
  await save({ id: a.id, action: "override", version: (await details()).version, daily: 3000 });
  const view = await mine();
  assert.equal(view.rates, undefined);
  assert.deepEqual(view.plans[0], { days: 7, amount: 21000 });
  await send({ ...ctx(view), action: "create", days: 17, amount: 51000 }, 400);
  assert.deepEqual((await mine(owners[1].cookie)).plans[0], { days: 7, amount: 14000 });
  await send({ ...ctx(initial), action: "create", days: 7, amount: 14000 }, 409);
  const order = { ...ctx(view), action: "create", days: 7, amount: 21000 };
  await send({ ...order, amount: 1 }, 409);
  await send(order);
  await send(order, 409);
  const invoice = await mine();
  assert.equal(invoice.bill.amount, 21000);
  assert.equal((await mine(owners[1].cookie)).bill, null);
  console.log("OK Harga khusus, batas hari, diskon, voucher, harga lama dan isolasi usaha");
  if (process.env.LUMAPOS_CHROMIUM)
    execFileSync("python3", ["scripts/test-renewal-ui.py"], {
      input: JSON.stringify({ base, owner, admin }),
      stdio: ["pipe", "inherit", "inherit"],
      timeout: 60000,
    });
  const attempt = { ...ctx(invoice), action: "snap", amount: 21000 };
  const snap = await send(attempt);
  assert.equal(
    (await mine()).bill.image,
    "https://api.sandbox.midtrans.com/v2/qris/test-" + snap.order + "/qr-code",
  );
  await send(attempt, 409);
  const manual = {
    id: a.id,
    action: "pay",
    invoiceId: invoice.bill.id,
    version: (await details()).version,
    amount: 21000,
    reference: "PAY-001",
    verified: true,
  };
  await save(manual, 409);
  assert.equal((await send({ action: "sync" })).state, "waiting");
  const payment = { order_id: snap.order, status_code: "200", gross_amount: "21000.00" };
  const webhook = "/api/notifications/midtrans";
  await request(webhook, "", payment, null, 403);
  if (cfg.BILLING_MIDTRANS_SIGNATURE_SECRET_KEY) {
    payment.signature_key = createHash("sha512")
      .update(payment.order_id + "20021000.00" + cfg.BILLING_MIDTRANS_SERVER_KEY)
      .digest("hex");
    await request(webhook, "", payment, null, 403);
  }
  payment.signature_key = createHash("sha512")
    .update(
      payment.order_id +
        "20021000.00" +
        (cfg.BILLING_MIDTRANS_SIGNATURE_SECRET_KEY ?? cfg.BILLING_MIDTRANS_SERVER_KEY),
    )
    .digest("hex");
  for (const invalid of ["wrong", "other"]) {
    status(invalid);
    await request(webhook, "", payment, null, 503);
    assert.equal((await mine()).expires, initial.expires);
  }
  status("settlement");
  await Promise.all([request(webhook, "", payment), request(webhook, "", payment), send({ action: "sync" })]);
  const renewed = await mine();
  assert.equal(Date.parse(renewed.expires) - Date.parse(initial.expires), 7 * 86400000);
  assert.equal(renewed.bill, null);
  assert.equal(renewed.history.length, 1);
  await save(manual, 409);
  assert.equal(Number((await summary()).month_paid), 21000);
  console.log(
    "OK QRIS Core API simulasi, notifikasi ditolak bila tidak valid, pembayaran bersamaan memperpanjang sekali",
  );
  const pw = randomUUID();
  await db.query("UPDATE app_users SET password_hash=crypt($1,gen_salt('bf')) WHERE email=$2", [pw, b.email]);
  await db.query("UPDATE platform_owner_whitelist SET expires_at=now()-interval '2 days' WHERE id=$1", [
    b.id,
  ]);
  const login = () => request("/api/auth/login", "", { identifier: b.email, secret: pw, loginKind: "owner" });
  const expired = await login();
  const locked = await mine(expired);
  assert(locked.restricted);
  await request("/api/owner/overview", expired, null, null, 403);
  await request("/api/pos/catalog", expired, null, null, 403);
  await send({ ...ctx(locked), action: "create", days: 7, amount: 14000 }, 200, expired);
  const open = await mine(expired);
  await send({ ...ctx(open), action: "snap", amount: 14000 }, 200, expired);
  status("expire");
  assert.equal((await send({ action: "sync" }, 200, expired)).state, "closed");
  await send(
    { ...ctx(open), replace: true, action: "create", days: 30, code: "HEMAT", amount: 48000 },
    200,
    expired,
  );
  const fixed = await mine(expired);
  const version = (await request(root + "?id=" + b.id, admin)).version;
  await save({
    id: b.id,
    invoiceId: fixed.bill.id,
    version,
    action: "pay",
    reference: "REF-002",
    amount: 48000,
    verified: true,
  });
  const result = await mine(expired);
  assert.equal(Date.parse(result.expires) - Date.parse(result.history[0].closed_at), 30 * 86400000);
  await request("/api/owner/overview", expired, null, null, 403);
  await request("/api/owner/overview", await login());
  const report = await summary();
  assert.equal(Number(report.revenue[0].total), 69000);
  assert.equal(Number(report.revenue[0].sandbox), 21000);
  assert.equal(Number(report.month_received), 48000);
  assert.equal(Number(report.month_simulated), 21000);
  assert.equal(report.month_payers, 1);
  assert.equal(Number(report.revenue[0].received), 48000);
  assert.equal(Number(report.revenue[0].manual), 48000);
  assert.equal(report.revenue[0].receipts, 1);
  console.log("OK Penerimaan dan jumlah pelanggan membayar mengecualikan simulasi");
  await send({ ...ctx(renewed), action: "create", days: 7, amount: 21000 });
  const later = await mine();
  const late = await send({ ...ctx(later), action: "snap", amount: 21000 });
  status("notfound");
  assert.equal((await send({ action: "sync" })).state, "waiting");
  assert((await mine()).bill.processing);
  await db.query("UPDATE platform_owner_whitelist SET expires_at=expires_at+interval '1 day' WHERE id=$1", [
    a.id,
  ]);
  const changed = await mine();
  const event = { order_id: late.order, status_code: "200", gross_amount: "21000.00" };
  event.signature_key = createHash("sha512")
    .update(
      event.order_id +
        "20021000.00" +
        (cfg.BILLING_MIDTRANS_SIGNATURE_SECRET_KEY ?? cfg.BILLING_MIDTRANS_SERVER_KEY),
    )
    .digest("hex");
  status("settlement");
  await request(webhook, "", event);
  const review = (await summary()).reviews;
  assert.equal(review.length, 1);
  assert.equal((await mine()).expires, changed.expires);
  await save({ action: "review", snapId: review[0].id, note: "Rekonsiliasi uji selesai" });
  await request(webhook, "", event);
  assert.equal((await summary()).reviews.length, 0);
  assert.equal((await mine()).expires, changed.expires);
  assert.equal(await ledger(), before);
  console.log("OK Laporan terpisah, status belum tersedia dan pemeriksaan pembayaran terlambat");
  const { testSignup } = await import("./test-signup.mjs");
  await testSignup({ base, db, cfg, request, owner, admin, summary, save, status });
  console.log("OK Login terbatas, pembayaran kedaluwarsa, ganti durasi, pembayaran manual dan login ulang");
}
