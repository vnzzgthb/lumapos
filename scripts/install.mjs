// Fresh installation only. Never print credentials or copy the operator password into the web environment.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const mode = process.argv[2],
  docker = mode === "docker";
const secret = () => randomBytes(32).toString("hex");
const read = (file) => readFileSync(file, "utf8");
const password = process.env.LUMAPOS_SETUP_PASSWORD;
delete process.env.LUMAPOS_SETUP_PASSWORD;
const compose = ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml"];
const roles = ["app", "auth", "platform"];
const db = "lumapos_db";
function requireCheck(ok, message) {
  if (!ok) throw new Error(message);
}
function run(program, args, input, env = process.env, visible = false) {
  const r = spawnSync(program, args, { input, encoding: "utf8", env, stdio: visible ? "inherit" : "pipe" });
  requireCheck(
    !r.error && r.status === 0,
    "Gagal pada " +
      program +
      " " +
      args[0] +
      ". Periksa layanan, izin dan versi. Data yang ada tidak dihapus.",
  );
  return r.stdout?.trim();
}
function sql(input, database = db) {
  const flags = ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-d", database];
  return docker
    ? run("docker", [...compose, "exec", "-T", "lumapos-db", "psql", "-U", "lumapos", ...flags], input)
    : run("psql", ["-w", "-h", "127.0.0.1", "-p", "5432", "-U", "postgres", ...flags], input, {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        PGPASSWORD: password,
        PGCLIENTENCODING: "UTF8",
        PGCONNECT_TIMEOUT: "8",
      });
}
async function install() {
  requireCheck(["native", "docker"].includes(mode), "Pilih native atau docker.");
  requireCheck(Number(process.versions.node.split(".")[0]) >= 24, "Gunakan Node.js 24.");
  requireCheck(
    !readdirSync(".").some((f) => /^\.env($|\.)/.test(f) && f !== ".env.example") && !existsSync("uploads"),
    "Ada konfigurasi atau unggahan. Gunakan prosedur update untuk instalasi lama.",
  );
  requireCheck(
    !Object.keys(process.env).some((k) =>
      /^(POSTGRES_|COMPOSE_|LUMAPOS_|PLATFORM_|DATABASE_URL|AUTH_DATABASE_URL|APP_DATABASE_URL|AUTH_SECRET|AUTH_MFA_KEY|NEXT_PUBLIC_|BILLING_)/.test(
        k,
      ),
    ),
    "Gunakan sesi terminal baru tanpa variabel konfigurasi lama.",
  );
  if (docker) {
    run("docker", ["compose", "version"]);
    const volumes = run("docker", ["volume", "ls", "--format", "{{.Name}}"]);
    const containers = run("docker", ["ps", "-a", "--format", "{{.Names}}"]);
    requireCheck(
      !/lumapos_(pgdata|uploads)/.test(volumes) && !/^lumapos-(web|db)$/m.test(containers),
      "Volume atau container LumaPOS sudah ada.",
    );
  } else {
    requireCheck(
      password,
      "Gunakan install.sh atau install.ps1 untuk memasukkan sandi administrator PostgreSQL.",
    );
    requireCheck(
      sql("SELECT current_setting('server_version_num')::int/10000;", "postgres") === "16",
      "Gunakan PostgreSQL 16.",
    );
    requireCheck(
      sql(
        "SELECT EXISTS(SELECT FROM pg_database WHERE datname='lumapos_db') OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('lumapos_app','lumapos_auth','lumapos_platform'));",
        "postgres",
      ) === "f",
      "Database atau role LumaPOS sudah ada.",
    );
  }
  const keys = {
    ADMIN_DB: secret(),
    APP: secret(),
    AUTH: secret(),
    PLATFORM: secret(),
    RAHASIA_SESI: secret(),
    ADMIN_WEB: secret(),
  };
  let template = read(".env.example").replace(/GANTI_([A-Z_]+)/g, (match, name) => keys[name] ?? match);
  template = template.replace(/^# AUTH_MFA_KEY=$/m,"AUTH_MFA_KEY="+secret());
  if (!docker)
    template = template
      .replace(/^POSTGRES_.*$/gm, "")
      .replaceAll("@lumapos-db:", "@127.0.0.1:")
      .replace("# UPLOAD_DIR=/app/uploads", "UPLOAD_DIR=./uploads");
  requireCheck(!/^[^#\n]+=[^\n]*GANTI_/m.test(template), "Template konfigurasi perlu diperiksa.");
  writeFileSync(".env.local", template, { flag: "wx", mode: 0o600 });
  console.log("Konfigurasi privat dibuat. Menyiapkan database baru.");
  if (docker) {
    run("docker", [...compose, "up", "-d", "--wait", "lumapos-db"], undefined, process.env, true);
  } else {
    sql("CREATE DATABASE lumapos_db WITH ENCODING 'UTF8' TEMPLATE template0;", "postgres");
    for (const file of readdirSync("db/init")
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      console.log(file);
      sql(read("db/init/" + file));
    }
  }
  requireCheck(
    sql("SELECT to_regclass('public.platform_signups') IS NOT NULL AND to_regclass('public.auth_factors') IS NOT NULL AND to_regclass('public.security_events') IS NOT NULL AND strpos(pg_get_functiondef('public.process_pos_checkout(jsonb)'::regprocedure),'FOR invoice_attempt IN 1..3 LOOP') > 0;") === "t",
    "Skema belum lengkap.",
  );
  sql("ALTER DATABASE lumapos_db SET timezone TO 'Asia/Jakarta';");
  sql(
    "BEGIN;\n" +
      roles
        .map(
          (role) =>
            "CREATE ROLE lumapos_" +
            role +
            " LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '" +
            keys[role.toUpperCase()] +
            "';",
        )
        .join("\n") +
      "\nCOMMIT;",
  );
  for (const file of ["auth-role", "runtime-roles"]) sql(read("db/admin/" + file + ".sql"));
  requireCheck(sql(read("db/admin/readiness.sql")) === "t", "Periksa isolasi ketiga role.");
  const post14 = readdirSync("db/init")
    .filter((f) => f.endsWith(".sql") && Number(f.split("-")[0]) >= 15)
    .sort((a, b) => Number(a.split("-")[0]) - Number(b.split("-")[0]));
  if (post14.length > 0) {
    const rows = post14.map((f) => `(${Number(f.split("-")[0])}, '${f.replace(/'/g, "''")}')`).join(", ");
    sql(
      "BEGIN;\n" +
        "CREATE TABLE IF NOT EXISTS public.lumapos_deployments (version integer PRIMARY KEY, filename text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());\n" +
        "REVOKE ALL ON public.lumapos_deployments FROM PUBLIC;\n" +
        "INSERT INTO public.lumapos_deployments(version, filename) VALUES " +
        rows +
        " ON CONFLICT (version) DO NOTHING;\n" +
        "COMMIT;",
    );
  }
  if (docker) {
    run("docker", [...compose, "up", "-d", "--build", "--wait", "lumapos-web"], undefined, process.env, true);
    let ok = false;
    for (let i = 0; i < 10 && !ok; i++) {
      try {
        const res = await fetch("http://127.0.0.1:3200/api/health", {
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        });
        ok = res.ok && (await res.json()).database === "connected";
      } catch {
        /* retry cold start */
      }
      if (!ok) await wait(1000);
    }
    requireCheck(ok, "Periksa koneksi database dan layanan web.");
  }
  console.log("Database siap. Baca PLATFORM_ADMIN_PASSWORD di .env.local secara privat.");
}
install().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
