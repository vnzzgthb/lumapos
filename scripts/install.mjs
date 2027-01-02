// Fresh installation only. Never print credentials or copy the operator password into the web environment.
import { randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const rawArgs = process.argv.slice(2);
const mode = rawArgs.find((a) => !a.startsWith("-")) || "";
const docker = mode === "docker";
const verbose = rawArgs.includes("--verbose") || rawArgs.includes("-v") || process.env.LUMAPOS_VERBOSE === "1";

const useColor = Boolean(process.stdout.isTTY && !process.env.NO_COLOR);
const C = {
  accent: useColor ? "\x1b[38;5;141m" : "",
  info: useColor ? "\x1b[38;5;111m" : "",
  ok: useColor ? "\x1b[38;5;78m" : "",
  warn: useColor ? "\x1b[38;5;215m" : "",
  err: useColor ? "\x1b[38;5;203m" : "",
  dim: useColor ? "\x1b[38;5;245m" : "",
  bold: useColor ? "\x1b[1m" : "",
  reset: useColor ? "\x1b[0m" : "",
};

const ANSI_RE = /\x1b\[[0-9;]*m/g;
const visibleLen = (str) => String(str).replace(ANSI_RE, "").length;
const padVisible = (str, width) => {
  const s = String(str);
  const diff = width - visibleLen(s);
  return diff > 0 ? s + " ".repeat(diff) : s;
};

function drawBox(title, lines, color = C.accent) {
  const w = 62;
  console.log(`${color}╭${"─".repeat(w)}╮${C.reset}`);
  if (title) {
    console.log(`${color}│${C.reset} ${padVisible(`${C.bold}${title}${C.reset}`, w - 2)} ${color}│${C.reset}`);
    console.log(`${color}├${"─".repeat(w)}┤${C.reset}`);
  }
  for (const line of lines) {
    console.log(`${color}│${C.reset} ${padVisible(line, w - 2)} ${color}│${C.reset}`);
  }
  console.log(`${color}╰${"─".repeat(w)}╯${C.reset}`);
}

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
      ". Periksa layanan, izin dan versi. Data yang ada tidak dihapus."
  );
  return r.stdout?.trim();
}

async function runStep(label, program, args, env = process.env) {
  if (verbose) {
    console.log(`  ${C.accent}-->${C.reset} ${label}`);
    run(program, args, undefined, env, true);
    return;
  }

  const startedAt = Date.now();
  const frames = ["|", "/", "-", "\\"];
  let idx = 0;
  let output = "";

  await new Promise((resolve, reject) => {
    const child = spawn(program, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (d) => {
      output += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      output += d.toString("utf8");
    });

    let timer = null;
    if (process.stdout.isTTY) {
      timer = setInterval(() => {
        const sec = Math.floor((Date.now() - startedAt) / 1000);
        process.stdout.write(
          `\r  ${C.accent}[${frames[idx++ % 4]}]${C.reset} ${label} ${C.dim}(${sec}s)${C.reset}\x1b[K`
        );
      }, 250);
    } else {
      console.log(`  [..] ${label}...`);
    }

    const finish = (code, errMsg) => {
      if (timer) clearInterval(timer);
      const sec = Math.floor((Date.now() - startedAt) / 1000);
      if (code === 0) {
        if (process.stdout.isTTY) {
          process.stdout.write(`\r  ${C.ok}[✓]${C.reset} ${label} ${C.dim}(${sec}s)${C.reset}\x1b[K\n`);
        } else {
          console.log(`  [OK] ${label} (${sec}s)`);
        }
        resolve();
        return;
      }
      if (process.stdout.isTTY) {
        process.stdout.write(`\r  ${C.err}[✗]${C.reset} ${label} ${C.dim}(${sec}s)${C.reset}\x1b[K\n`);
      } else {
        console.log(`  [GAGAL] ${label} (${sec}s)`);
      }
      const errLog = path.join(os.tmpdir(), "lumapos-last-error.log");
      try {
        writeFileSync(errLog, output || errMsg || "", { mode: 0o600 });
      } catch {
        /* ignore */
      }
      const tail = (output || errMsg || "").trim().split(/\r?\n/).slice(-25);
      if (tail.length > 0 && tail[0] !== "") {
        console.error(`${C.err}  25 baris terakhir log error (${errLog}):${C.reset}`);
        for (const line of tail) console.error(`    ${line}`);
      }
      reject(
        new Error(
          "Gagal pada " +
            program +
            " " +
            args[0] +
            ". Periksa layanan, izin dan versi. Data yang ada tidak dihapus."
        )
      );
    };

    child.on("error", (err) => finish(1, err.message));
    child.on("exit", (code) => finish(code ?? 1));
  });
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

  drawBox(`LUMAPOS · INSTALASI BARU (${docker ? "DOCKER" : "NATIVE"})`, [
    `Mode      : ${docker ? "Docker Compose (PostgreSQL 16 + Web)" : "PostgreSQL 16 Lokal + Node.js"}`,
    `Direktori : ${process.cwd()}`,
  ]);

  console.log(`${C.accent}[1/5]${C.reset} Memeriksa prasyarat sistem...`);
  requireCheck(
    !readdirSync(".").some((f) => /^\.env($|\.)/.test(f) && f !== ".env.example") && !existsSync("uploads"),
    "Ada konfigurasi atau unggahan. Gunakan prosedur update untuk instalasi lama."
  );
  requireCheck(
    !Object.keys(process.env).some((k) =>
      /^(POSTGRES_|COMPOSE_|LUMAPOS_|PLATFORM_|DATABASE_URL|AUTH_DATABASE_URL|APP_DATABASE_URL|AUTH_SECRET|AUTH_MFA_KEY|NEXT_PUBLIC_|BILLING_)/.test(
        k
      )
    ),
    "Gunakan sesi terminal baru tanpa variabel konfigurasi lama."
  );
  if (docker) {
    run("docker", ["compose", "version"]);
    const volumes = run("docker", ["volume", "ls", "--format", "{{.Name}}"]);
    const containers = run("docker", ["ps", "-a", "--format", "{{.Names}}"]);
    requireCheck(
      !/lumapos_(pgdata|uploads)/.test(volumes) && !/^lumapos-(web|db)$/m.test(containers),
      "Volume atau container LumaPOS sudah ada."
    );
  } else {
    requireCheck(
      password,
      "Gunakan install.sh atau install.ps1 untuk memasukkan sandi administrator PostgreSQL."
    );
    requireCheck(
      sql("SELECT current_setting('server_version_num')::int/10000;", "postgres") === "16",
      "Gunakan PostgreSQL 16."
    );
    requireCheck(
      sql(
        "SELECT EXISTS(SELECT FROM pg_database WHERE datname='lumapos_db') OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('lumapos_app','lumapos_auth','lumapos_platform'));",
        "postgres"
      ) === "f",
      "Database atau role LumaPOS sudah ada."
    );
  }
  console.log(`  ${C.ok}[✓]${C.reset} Prasyarat sistem terpenuhi`);

  console.log(`${C.accent}[2/5]${C.reset} Membuat konfigurasi privat (.env.local)...`);
  const keys = {
    ADMIN_DB: secret(),
    APP: secret(),
    AUTH: secret(),
    PLATFORM: secret(),
    RAHASIA_SESI: secret(),
    ADMIN_WEB: secret(),
  };
  let template = read(".env.example").replace(/GANTI_([A-Z_]+)/g, (match, name) => keys[name] ?? match);
  template = template.replace(/^# AUTH_MFA_KEY=$/m, "AUTH_MFA_KEY=" + secret());
  if (!docker) {
    template = template
      .replace(/^POSTGRES_.*$/gm, "")
      .replaceAll("@lumapos-db:", "@127.0.0.1:")
      .replace("# UPLOAD_DIR=/app/uploads", "UPLOAD_DIR=./uploads");
  }
  requireCheck(!/^[^#\n]+=[^\n]*GANTI_/m.test(template), "Template konfigurasi perlu diperiksa.");
  writeFileSync(".env.local", template, { flag: "wx", mode: 0o600 });
  console.log(`  ${C.ok}[✓]${C.reset} Konfigurasi privat .env.local dibuat (izin 600)`);

  console.log(`${C.accent}[3/5]${C.reset} Menyiapkan database PostgreSQL 16...`);
  if (docker) {
    await runStep("Menyalakan container database (lumapos-db)", "docker", [...compose, "up", "-d", "--wait", "lumapos-db"]);
  } else {
    sql("CREATE DATABASE lumapos_db WITH ENCODING 'UTF8' TEMPLATE template0;", "postgres");
    const initFiles = readdirSync("db/init")
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (let i = 0; i < initFiles.length; i += 1) {
      const file = initFiles[i];
      if (process.stdout.isTTY) {
        process.stdout.write(`\r  ${C.accent}[..]${C.reset} Menerapkan skema SQL (${i + 1}/${initFiles.length}): ${file}\x1b[K`);
      }
      sql(read("db/init/" + file));
    }
    if (process.stdout.isTTY) {
      process.stdout.write(`\r  ${C.ok}[✓]${C.reset} ${initFiles.length} skema SQL berhasil diterapkan\x1b[K\n`);
    } else {
      console.log(`  [OK] ${initFiles.length} skema SQL berhasil diterapkan`);
    }
  }
  requireCheck(
    sql("SELECT to_regclass('public.platform_signups') IS NOT NULL AND to_regclass('public.auth_factors') IS NOT NULL AND to_regclass('public.security_events') IS NOT NULL AND strpos(pg_get_functiondef('public.process_pos_checkout(jsonb)'::regprocedure),'FOR invoice_attempt IN 1..3 LOOP') > 0;") === "t",
    "Skema belum lengkap."
  );

  console.log(`${C.accent}[4/5]${C.reset} Menyiapkan 3 role isolasi RLS & riwayat skema...`);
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
            "';"
        )
        .join("\n") +
      "\nCOMMIT;"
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
        "COMMIT;"
    );
  }
  console.log(`  ${C.ok}[✓]${C.reset} Isolasi 3 role database & riwayat migrasi siap`);

  if (docker) {
    console.log(`${C.accent}[5/5]${C.reset} Membangun & menyalakan web LumaPOS...`);
    await runStep("Build & start container lumapos-web", "docker", [...compose, "up", "-d", "--build", "--wait", "lumapos-web"]);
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
    drawBox(
      "INSTALASI LUMAPOS BERHASIL",
      [
        `Alamat Web  : ${C.info}http://localhost:3200/login${C.reset}`,
        "Super Admin : superadmin",
        "Sandi Admin : Baca PLATFORM_ADMIN_PASSWORD di .env.local",
        `Kelola App  : ${C.dim}bash lumapos.sh${C.reset} atau ${C.dim}lumapos.bat${C.reset}`,
      ],
      C.ok
    );
  } else {
    console.log(`${C.accent}[5/5]${C.reset} Database siap untuk build aplikasi web.`);
    drawBox(
      "DATABASE LUMAPOS SIAP",
      [
        "Super Admin : superadmin",
        "Sandi Admin : Baca PLATFORM_ADMIN_PASSWORD di .env.local",
        "Catatan     : Jangan bagikan isi .env.local ke pihak lain.",
      ],
      C.ok
    );
  }
}

install().catch((err) => {
  console.error(`${C.err}[ERROR] ${err.message}${C.reset}`);
  process.exitCode = 1;
});
