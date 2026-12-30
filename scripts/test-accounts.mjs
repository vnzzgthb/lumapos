import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

// Independent authenticator for a random local fixture. Never print credentials.
function otp(secret, offset = 0) {
  return execFileSync(
    "python3",
    [
      "-c",
      `import base64,hashlib,hmac,sys,time
key=base64.b32decode(sys.stdin.read())
step=int(time.time())//30+${offset}
mac=hmac.digest(key,step.to_bytes(8,'big'),hashlib.sha1)
i=mac[-1]&15
print(f"{(int.from_bytes(mac[i:i+4],'big')&0x7fffffff)%1000000:06}")`,
    ],
    { input: secret, encoding: "utf8" },
  ).trim();
}
export async function testAccounts({ base, db, cfg, request, owners, clerks, until }) {
  assert.equal(new URL(base).hostname, "127.0.0.1");
  await db.query(readFileSync("db/init/30-account-security.sql", "utf8"));
  const account = "/api/auth/account",
    recovery = "/api/auth/recovery";
  const api = (cookie, data, expected = 200) => request(account, cookie, data, null, expected);
  const notices = () =>
    existsSync(cfg.TEST_MAIL_FILE)
      ? readFileSync(cfg.TEST_MAIL_FILE, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l))
      : [];
  const login = async (identifier, secret, factor) => {
    const r = await fetch(base + "/api/auth/login", {
      method: "POST",
      headers: { origin: base, "content-type": "application/json", "X-Real-IP": "192.0.2.25" },
      body: JSON.stringify({ identifier, secret, loginKind: "owner", factor }),
    });
    return {
      status: r.status,
      data: (await r.json()).data,
      cookie: r.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; "),
    };
  };
  const admin = (factor) => login("superadmin", cfg.PLATFORM_ADMIN_PASSWORD, factor);
  const first = (await admin()).cookie,
    second = (await admin()).cookie;
  const tenants = "/api/superadmin/tenants";
  const monitor = "/api/superadmin/security";
  const {
    tenants: [tenant],
  } = await request(tenants, first);
  const change = (proof, method = "PATCH") =>
    fetch(base + tenants + "?id=" + tenant.id, {
      method,
      headers: { cookie: first, origin: base, "Content-Type": "application/json" },
      body: JSON.stringify(
        method === "DELETE"
          ? { confirmUsername: tenant.username, businessId: tenant.business_id, ...proof }
          : { id: tenant.id, version: tenant.version, extendDays: 7, ...proof },
      ),
    }).then((r) => r.status);
  await request(monitor, owners[0].cookie, null, null, 403);
  await request(monitor, clerks[3].cookie, null, null, 403);
  assert.equal(await change({}), 403);
  assert.equal(await change({ confirmPassword: "wrong" }, "DELETE"), 403);
  const view = await api(first);
  assert.equal(view.devices.filter((d) => d.active).length, 2);
  const target = view.devices.find((d) => !d.current).id;
  await api(owners[0].cookie, { action: "revoke", target }, 404);
  await api(clerks[3].cookie, undefined, 403);
  await api(first, { action: "revoke", target });
  await request("/api/superadmin/tenants", second, null, null, 401);
  await request("/api/auth/me", second, null, null, 401);
  await api(first, { action: "begin", password: "wrong" }, 400);
  const setup = await api(first, { action: "begin", password: cfg.PLATFORM_ADMIN_PASSWORD });
  assert(!(await api(first)).enabled);
  const other = (await admin()).cookie;
  await api(other, { action: "confirm", code: otp(setup.secret) }, 400);
  const code = otp(setup.secret);
  const { codes } = await api(first, { action: "confirm", code });
  assert.equal(new Set(codes).size, 8);
  assert((await api(first)).enabled);
  await request("/api/superadmin/tenants", other, null, null, 401);
  const challenge = await admin();
  assert(challenge.data.factorRequired && !challenge.cookie.includes("lumapos_session="));
  assert.equal((await admin(code)).status, 401);
  const pair = await Promise.all([admin(codes[0]), admin(codes[0])]);
  assert.deepEqual(pair.map((x) => x.status).sort(), [200, 401]);
  assert.equal((await api(first)).remaining, 7);
  const proof = { confirmPassword: cfg.PLATFORM_ADMIN_PASSWORD };
  assert.equal(await change(proof), 403);
  assert.equal(await change({ ...proof, confirmCode: codes[2] }), 200);
  assert.equal(await change({ ...proof, confirmCode: codes[2] }), 403);
  const summary = await request(monitor, first);
  assert(summary.alerts >= 4);
  const alerts = await request(monitor + "?view=alerts", first);
  assert(alerts.events.some((e) => e.kind === "confirm_failed"));
  assert(!alerts.events.some((e) => e.kind === "tenant_license"));
  assert(summary.events.some((e) => e.kind === "tenant_license"));
  assert(summary.events.every((e) => Object.keys(e).sort().join() === "kind,occurred_at"));
  assert(!JSON.stringify(summary).includes(cfg.PLATFORM_ADMIN_PASSWORD));
  console.log("OK Konfirmasi admin, lisensi, pembatasan panel dan catatan tanpa kredensial");
  const valid = await admin(otp(setup.secret, 1));
  assert.equal(valid.status, 200);
  await api(valid.cookie, { action: "others" });
  await request("/api/superadmin/tenants", first, null, null, 401);
  await api(valid.cookie, { action: "disable", password: cfg.PLATFORM_ADMIN_PASSWORD, code: codes[1] });
  const saved = JSON.stringify((await db.query("SELECT * FROM auth_factors")).rows);
  assert(!saved.includes(setup.secret));
  if (process.env.LUMAPOS_CHROMIUM) {
    execFileSync("python3", ["scripts/test-accounts-ui.py"], {
      input: JSON.stringify({ base, cookie: valid.cookie, password: cfg.PLATFORM_ADMIN_PASSWORD }),
      stdio: ["pipe", "inherit", "inherit"],
      timeout: 60000,
    });
  }
  await request("/api/auth/logout", valid.cookie, {});
  await request("/api/superadmin/tenants", valid.cookie, null, null, 401);
  await until(() => notices().some((m) => m.subject === "Login baru di LumaPOS"));
  console.log(
    "OK Sesi Superadmin, isolasi, TOTP, penolakan kode berulang, pemulihan bersamaan dan notifikasi",
  );
  const email = "verified@example.invalid",
    pass = randomUUID(),
    next = randomUUID();
  const {
    rows: [user],
  } = await db.query(
    "INSERT INTO app_users(email,full_name,password_hash,is_email_verified) VALUES ($1,'Uji',crypt($2,gen_salt('bf')),true) RETURNING id",
    [email, pass],
  );
  const {
    rows: [license],
  } = await db.query(
    "INSERT INTO platform_owner_whitelist(user_id,email,expires_at) VALUES ($1,$2,now()+interval '10 days') RETURNING id",
    [user.id, email],
  );
  await db.query("INSERT INTO businesses(name,owner_user_id) VALUES ('Uji Akun',$1)", [user.id]);
  await db.query(
    "INSERT INTO platform_mail(license_id,due_at,kind,sent_at) VALUES($1,now(),'active',now())",
    [license.id],
  );
  const owner = (await login(email, pass)).cookie;
  const seed = await api(owner, { action: "begin", password: pass });
  const backup = await api(owner, { action: "confirm", code: otp(seed.secret) });
  const stored = JSON.stringify((await db.query("SELECT * FROM auth_factors")).rows);
  assert(!stored.includes(seed.secret) && !stored.includes(backup.codes[0]));
  const ask = (mail) => request(recovery, "", { action: "request", email: mail });
  assert.deepEqual(await ask("unknown@example.invalid"), await ask(email));
  const message = () => notices().find((m) => m.subject.startsWith("Atur ulang"));
  await until(() => message());
  const token = message().text.match(/\/reset#([\w-]{43})/)[1];
  assert(!JSON.stringify((await db.query("SELECT * FROM auth_resets")).rows).includes(token));
  const reset = { action: "reset", password: next, token };
  await request(recovery, "", { ...reset, password: "short" }, null, 400);
  await request(recovery, "", reset);
  await request(recovery, "", reset, null, 400);
  await request("/api/owner/overview", owner, null, null, 401);
  assert.equal((await login(email, pass)).status, 401);
  assert((await login(email, next)).data.factorRequired);
  const restored = await login(email, next, backup.codes[0]);
  assert.equal(restored.status, 200);
  await request("/api/owner/overview", restored.cookie);
  await until(() => notices().some((m) => m.to[0] === email && m.subject.startsWith("Login baru")));
  assert(!notices().some((m) => m.to.includes("unknown@example.invalid")));
  const {
    rows: [bucket],
  } = await db.query("SELECT max(hits) AS hits FROM auth_limits");
  assert(bucket.hits > 1);
  // Pre-fill a local limiter to exercise its reject path without repeated login attempts.
  await db.query("UPDATE auth_limits SET hits=120");
  assert.equal((await login(email, next)).status, 429);
  assert.equal((await login(email, next)).status, 429);
  assert.equal((await db.query("SELECT 1 FROM security_events WHERE kind='limit_login'")).rowCount, 1);
  console.log("OK Pemulihan email sekali pakai, sandi lama ditolak, sesi dicabut, 2FA dipertahankan");
}
