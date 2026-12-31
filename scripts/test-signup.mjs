import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

export async function testSignup({ base, db, cfg, request, owner, admin, summary, save, status }) {
  await db.query(readFileSync("db/init/29-self-service.sql", "utf8"));
  const path = "/api/signup",
    email = "uji@example.invalid",
    password = randomUUID();
  const toggle = async (enabled) =>
    save({ action: "registration", enabled, revision: (await summary()).pricing.revision });
  const landing = async () => {
    const res = await fetch(base + "/", {redirect:"error"});
    assert.equal(res.status,200);
    const html = await res.text();
    assert.doesNotMatch(html, /HEMAT|BILLING_MIDTRANS|midtrans:sandbox/);
    return html;
  };
  assert.doesNotMatch(await landing(), /signup\?paket=/);
  const challenge = { action: "send", email };
  await request(path, "", challenge, null, 403);
  await request("/api/superadmin/billing", owner, { action: "registration", enabled: true }, null, 403);
  const current = (await summary()).pricing;
  const support = () => request("/api/owner/support",owner);
  const referrer = (await db.query("SELECT id FROM platform_owner_whitelist WHERE email='owner0@owner.lumapos.local'")).rows[0].id;
  const promo = { code:"HEMAT",percent:20,referrer };
  await save({ action:"pricing",revision:current.revision,
    settings:{...current.settings,vouchers:[{...promo,referrer:randomUUID()}]} },400);
  await save({
    action: "pricing",
    revision: current.revision,
    settings: {
      ...current.settings,
      vouchers:[promo],
      packages: { 7: 14000, 15: 28000, 30: 50000, 60: 95000, 90: 135000, 365: 480000 },
    },
  });
  // Simulate an installation upgraded with the legacy free-duration option enabled.
  await db.query(`UPDATE platform_pricing SET settings=settings || '{"custom":true}'::jsonb`);
  await toggle(true);
  assert.deepEqual((await support()).codes,[{code:"HEMAT",percent:20}]);
  const renewalView = await request("/api/renew",owner);
  await request("/api/renew",owner,{action:"quote",code:"HEMAT",days:30,version:renewalView.version,
    previous:renewalView.bill?.id ?? null},null,400);
  const publicHtml = await landing();
  assert(!publicHtml.includes(referrer));
  assert.match(publicHtml, /signup\?paket=365/);
  const info = await request(path);
  assert(!JSON.stringify(info).includes(referrer));
  assert(info.open && !JSON.stringify(info).includes("HEMAT"));
  const resp = await fetch(base + path, {
    method: "POST",
    headers: { origin: base, "content-type": "application/json" },
    body: JSON.stringify(challenge),
  });
  assert.equal(resp.status, 200);
  const cookie = resp.headers.getSetCookie()[0].split(";")[0];
  const send = (body, n = 200) => request(path, cookie, body, null, n);
  const letters = readFileSync(cfg.TEST_MAIL_FILE, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const codes = letters.filter(m => m.subject === "Kode verifikasi LumaPOS" && m.to[0] === email);
  assert.equal(codes.length, 1);
  const otp = codes[0].text.match(/\d{6}/)[0];
  const pending = await request(path, cookie);
  assert.equal(pending.pending.email, email);
  assert(pending.pending.retryAfter > 0 && pending.pending.retryAfter <= 60);
  assert.deepEqual(Object.keys(pending.pending).sort(), ["email", "retryAfter"]);
  assert.equal(pending.email, undefined);
  assert.equal((await request(path)).pending, undefined);
  await send({ action: "quote", days: 17, revision: pending.revision }, 410);
  await send({ action: "deliver", email }, 410);
  const changePending = (sql) =>
    db.query("UPDATE platform_challenges SET " + sql + " WHERE email=$1", [email]);
  await changePending("failures=5");
  assert.equal((await request(path, cookie)).pending, undefined);
  await changePending("failures=0,created_at=now()-interval '11 minutes'");
  assert.equal((await request(path, cookie)).pending, undefined);
  await changePending("created_at=now()");
  await send(challenge, 429);
  await send({ action: "verify", otp: "000000" }, 400);
  await request(path, "", { action: "verify", otp }, null, 410);
  const v = await send({ action: "verify", otp });
  assert.equal(v.email, email);
  assert.equal((await request(path, cookie)).pending, undefined);
  await send({ action: "verify", otp }, 400);
  // The API retains legacy tariffs. Customer selectors only show 30, 90 and 365 days.
  assert.equal(info.rates, undefined);
  assert.deepEqual(Object.fromEntries(info.plans.map(({ days, amount }) => [days, amount])),{7:14000,15:28000,30:50000,60:95000,90:135000,365:480000});
  const plan = { days: 15, code: "HEMAT", revision: v.revision };
  const quote = await send({ ...plan, action: "quote" });
  assert.deepEqual(quote, { days: 15, amount: 22400 });
  const form = {
    ...plan,
    referrer: randomUUID(),
    action: "create",
    amount: quote.amount,
    name: "Pemilik Uji",
    shop: "Toko Uji",
    phone: "08123456789",
    password,
  };
  await send({ ...form, days: 17, amount: 27200 }, 409);
  await send({ ...form, amount: 1 }, 400);
  status("pending");
  const first = await send(form);
  assert(first.order.startsWith("LP-"));
  await send(form, 409);
  const view = () => request(path, cookie);
  assert((await view()).order.image.includes("sandbox.midtrans.com"));
  assert.equal((await summary()).signups.length, 1);
  const count = async () =>
    Number((await db.query("SELECT count(*) FROM app_users WHERE email=$1", [email])).rows[0].count);
  assert.equal(await count(), 0);
  status("expire");
  await send({ action: "sync" });
  assert((await view()).closed);
  status("pending");
  const second = await send(form);
  assert.notEqual(second.order, first.order);
  const event = { order_id: second.order, status_code: "200", gross_amount: "22400.00" };
  event.signature_key = createHash("sha512")
    .update(
      second.order +
        "20022400.00" +
        (cfg.BILLING_MIDTRANS_SIGNATURE_SECRET_KEY ?? cfg.BILLING_MIDTRANS_SERVER_KEY),
    )
    .digest("hex");
  const notify = (n = 200) => request("/api/notifications/midtrans", "", event, null, n);
  for (const invalid of ["wrong", "nonqr", "other"]) {
    status(invalid);
    await notify(503);
    assert.equal(await count(), 0);
  }
  await toggle(false);
  status("settlement");
  // Confirm a failed provisioning rolls back the paid marker, so the same payment can be retried.
  await db.query("ALTER TABLE platform_mail ADD CONSTRAINT test_fail CHECK (kind<>'active') NOT VALID");
  await notify(503);
  assert.equal(await count(), 0);
  await db.query("ALTER TABLE platform_mail DROP CONSTRAINT test_fail");
  await Promise.all([notify(), notify(), send({ action: "sync" })]);
  assert.equal(await count(), 1);
  assert.equal((await view()).order.state, "paid");
  assert.equal(Number((await view()).order.receipt.amount), 22400);
  assert.equal((await view()).order.receipt.sandbox, true);
  const report = await summary();
  assert.equal(report.signups.length, 0);
  const checks = await db.query(readFileSync("db/admin/launch-review.sql","utf8"));
  const readiness = checks.find(row => row.command === "SELECT").rows[0];
  assert.equal(readiness.signup_open, false);
  assert.equal(readiness.plans, "3");
  assert.equal(readiness.mismatch, "0");
  assert(Number(readiness.simulated) >= 1);
  assert.equal(report.customers.acquired,1);
  assert.equal(report.customers.returning,0);
  assert.deepEqual(report.referrals,[]);
  assert.equal((await support()).paid,0);
  assert.deepEqual((await support()).codes,[]);
  const snapshots = await db.query("SELECT pricing_snapshot FROM platform_invoices WHERE issued_by=$1",[email]);
  assert.equal(snapshots.rows[0].pricing_snapshot.referrer,referrer);
  assert.equal(report.callbacks.find((c) => "LP-" + c.id === second.order).notifications, 6);
  const account = (await request("/api/superadmin/tenants", admin)).tenants.find((t) => t.email === email);
  assert(account.business_id && account.store_code && !account.must_change_password);
  assert.equal(account.business_name, form.shop);
  const login = await request("/api/auth/login", "", {
    identifier: email,
    secret: password,
    loginKind: "owner",
  });
  await request("/api/owner/overview", login);
  const renewal = await request("/api/renew", login);
  assert.equal(renewal.history.length, 1);
  assert.equal(renewal.history[0].days, 15);
  assert.equal(Number(renewal.history[0].amount), 22400);
  assert(Math.abs(Date.parse(renewal.expires) - Date.now() - 15 * 86400000) < 60000);
  assert.equal(
    (
      await db.query("SELECT count(*) FROM financial_accounts WHERE business_id=$1 AND current_balance=0", [
        account.business_id,
      ])
    ).rows[0].count,
    "3",
  );
  assert.equal(
    (await db.query("SELECT count(*) FROM platform_signups WHERE password_hash IS NOT NULL")).rows[0].count,
    "0",
  );
  assert.equal((await db.query("SELECT count(*) FROM platform_mail WHERE kind='active'")).rows[0].count, "1");
  console.log(
    "OK OTP, kuota kirim, voucher, QRIS kedaluwarsa, callback ganda, pemulihan, aktivasi dan login pemilik",
  );
  await testMail(cfg, db, account.id);
  if (process.env.LUMAPOS_CHROMIUM) {
    await toggle(true);
    status("pending");
    execFileSync("python3", ["scripts/test-signup-ui.py"], {
      input: JSON.stringify({ base, mail: cfg.TEST_MAIL_FILE, status: cfg.TEST_STATUS_FILE, login, admin, owner, referrer }),
      stdio: ["pipe", "inherit", "inherit"],
      timeout: 55000,
    });
  }
  // Disposable data only. Exercise the production filter without any provider requests.
  await db.query(`INSERT INTO platform_invoices(license_id,amount,days,due_at,issued_by,status,closed_at,closed_by,
    payment_ref,renewed_until,pricing_snapshot)
    VALUES($1,22400,15,now(),'fixture','paid',now(),'midtrans:production','FIXTURE-33',now(),$2)`,
    [account.id,snapshots.rows[0].pricing_snapshot]);
  assert.equal((await support()).paid,1);
  assert.deepEqual((await summary()).referrals,[{referrer,code:"HEMAT",paid:1}]);
  assert.equal((await request("/api/owner/support",login)).paid,0);
  const { testSubscriber } = await import("./test-subscriber.mjs");
  await testSubscriber({ cfg, db, request, admin, owner, login, account });
  console.log("OK Referral terikat pemilik, pendaftaran saja, simulasi dikecualikan dan atribusi privat");
}
async function testMail(cfg, db, license) {
  const mail = {};
  const { default: ts } = await import("typescript");
  const { default: pg } = await import("pg");
  const role = new pg.Client({ connectionString: cfg.PLATFORM_DATABASE_URL });
  await role.connect();
  try {
    const delivered = [],
      keys = new Set();
    const source = readFileSync("src/lib/platform/mail.ts", "utf8");
    const deps = {
      "@/lib/db/pool": { platformQuery: (...args) => role.query(...args) },
      "./billing": { dateWIB: (t) => String(t) },
      "./snap": { snapConfig: () => ({ site: cfg.BILLING_PUBLIC_URL, mode: "sandbox" }) },
    };
    const stub = async (url, options) => {
      assert.equal(url, "https://api.resend.com/emails");
      assert(!keys.has(options.headers["Idempotency-Key"]));
      keys.add(options.headers["Idempotency-Key"]);
      const message = JSON.parse(options.body);
      assert.deepEqual(message.to, ["uji@example.invalid"]);
      const link = cfg.BILLING_PUBLIC_URL + (message.subject.startsWith("Akun") ? "/login?owner=1" : "/renew");
      assert(message.html.includes(`href="${link}"`) && message.text.includes(link));
      for (const content of [message.text, message.html]) {
        assert(content.includes("Aktif hingga") && content.includes("Sandbox"));
        assert(!/midtrans|resend/i.test(content));
      }
      delivered.push(message.subject);
      return Response.json({ id: "test" });
    };
    new Function(
      "exports",
      "require",
      "process",
      "fetch",
      ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText,
    )(mail, (k) => deps[k], { env: cfg }, stub);
    await mail.sendQueued();
    assert.deepEqual(delivered, ["Akun LumaPOS sudah aktif"]);
    for (const day of [7, 3, 1]) {
      await db.query(
        "UPDATE platform_owner_whitelist SET created_at=now()-interval '10 days',expires_at=now()+$2*interval '24 hours' WHERE id=$1",
        [license, day],
      );
      await mail.queueReminders();
      await mail.queueReminders();
      await Promise.all([mail.sendQueued(), mail.sendQueued()]);
    }
    assert.equal(delivered.length, 4);
    const { rows } = await db.query(
      "SELECT kind FROM platform_mail WHERE license_id=$1 AND sent_at IS NOT NULL ORDER BY kind",
      [license],
    );
    assert.deepEqual(
      rows.map((r) => r.kind),
      ["1", "3", "7", "active"],
    );
    console.log("OK Antrean email aktivasi dan pengingat H-7/H-3/H-1 terkirim sekali per jadwal");
  } finally {
    await role.end();
  }
}
