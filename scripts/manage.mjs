// LumaPOS Manajer 1-Pintu (Adaptif untuk Windows, Linux, macOS & Docker).
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const OFFICIAL_REPO_RE =
  /^(https:\/\/github\.com\/vnzzgthb\/lumapos(\.git)?|git@github\.com:vnzzgthb\/lumapos\.git|ssh:\/\/git@github\.com\/vnzzgthb\/lumapos\.git)$/;
const ENV_ASSIGN_RE = /^\s*(?:#\s*)?(?:export\s+)?([A-Z][A-Z_0-9]*)\s*=/;
const ACTIVE_ENV_RE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;
const AUDIT_SUBCOMMANDS = new Set(["ready", "launch", "check", "verify", "rollback", "cleanup"]);

export function parseCliArgs(argv) {
  const opts = {
    command: "",
    subArgs: [],
    mode: "auto",
    nonInteractive: false,
    dryRun: false,
    systemd: null,
    skipGit: false,
    verbose: false,
  };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--mode" && i + 1 < argv.length) {
      const m = argv[++i];
      if (!["auto", "docker", "native"].includes(m)) {
        throw new Error(`Mode tidak valid: ${m}. Gunakan auto, docker, atau native.`);
      }
      opts.mode = m;
    } else if (arg.startsWith("--mode=")) {
      const m = arg.slice(7);
      if (!["auto", "docker", "native"].includes(m)) {
        throw new Error(`Mode tidak valid: ${m}. Gunakan auto, docker, atau native.`);
      }
      opts.mode = m;
    } else if (arg === "--non-interactive" || arg === "-y" || arg === "--yes") {
      opts.nonInteractive = true;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--systemd") {
      opts.systemd = true;
    } else if (arg === "--no-systemd") {
      opts.systemd = false;
    } else if (arg === "--skip-git") {
      opts.skipGit = true;
    } else if (arg === "--verbose" || arg === "-v") {
      opts.verbose = true;
    } else {
      rest.push(arg);
    }
  }
  if (rest.length > 0) {
    opts.command = rest[0].toLowerCase();
    opts.subArgs = rest.slice(1);
  }
  return opts;
}

export function parseEnvText(text) {
  const out = {};
  if (!text) return out;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = ACTIVE_ENV_RE.exec(line);
    if (!match) continue;
    const key = match[1];
    let val = match[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    } else {
      const hashIdx = val.indexOf(" #");
      if (hashIdx !== -1) val = val.slice(0, hashIdx).trimEnd();
    }
    out[key] = val;
  }
  return out;
}

export function templateKeysFromText(templateText) {
  const items = [];
  let group = "";
  for (const line of templateText.split(/\r?\n/)) {
    if (line.startsWith("# [")) group = line;
    const match = ENV_ASSIGN_RE.exec(line);
    if (match) items.push([group, match[1]]);
  }
  return items;
}

export function supplementEnvText(originalBuf, templateText) {
  const buf = Buffer.isBuffer(originalBuf) ? originalBuf : Buffer.from(originalBuf, "utf8");
  const decoded = buf.toString("utf8").replace(/^\uFEFF/, "");
  const present = new Set();
  for (const line of decoded.split(/\r?\n/)) {
    const m = ENV_ASSIGN_RE.exec(line);
    if (m) present.add(m[1]);
  }
  const lines = [];
  const added = [];
  let heading = null;
  for (const [group, name] of templateKeysFromText(templateText)) {
    if (present.has(name)) continue;
    if (heading !== group) {
      lines.push("", group);
      heading = group;
    }
    lines.push(`# ${name}=`);
    added.push(name);
  }
  if (added.length === 0) return { buffer: buf, added: [] };
  const newline = buf.includes(Buffer.from("\r\n")) ? "\r\n" : "\n";
  const note = "# Opsi tambahan dari .env.example. Isi lalu hapus # hanya untuk fitur yang digunakan.";
  const extra = ["", note, ...lines, ""].join(newline);
  return {
    buffer: Buffer.concat([buf, Buffer.from(extra, "utf8")]),
    added,
  };
}

export function detectEnvironment(probe, forcedMode = "auto") {
  const env = parseEnvText(probe.envText || "");
  const containers = probe.dockerContainers || [];
  const hasLumaposContainer =
    containers.includes("lumapos-web") || containers.includes("lumapos-db");
  const dbUrl = env.DATABASE_URL || env.APP_DATABASE_URL || "";
  const installed = Boolean(probe.hasEnv || hasLumaposContainer || probe.hasLumaposService);

  const canDocker = Boolean(probe.dockerInstalled && probe.dockerComposeOk && probe.dockerDaemonUp);
  const canNative = Boolean(probe.hasNode && probe.nodeMajor >= 20 && probe.hasPsql);

  let mode = "native";
  let reason = "fallback-native";

  if (forcedMode === "docker" || forcedMode === "native") {
    mode = forcedMode;
    reason = "manual";
  } else if (installed) {
    if (hasLumaposContainer || dbUrl.includes("@lumapos-db:")) {
      mode = "docker";
      reason = "existing-docker";
    } else if (
      dbUrl.includes("@127.0.0.1:") ||
      dbUrl.includes("@localhost:") ||
      probe.hasLumaposService ||
      probe.hasNextBuild
    ) {
      mode = "native";
      reason = "existing-native";
    } else if (canDocker) {
      mode = "docker";
      reason = "docker-daemon";
    }
  } else if (canDocker) {
    mode = "docker";
    reason = "docker-daemon";
  } else {
    mode = "native";
    reason = "native-default";
  }

  const osLabel =
    probe.platform === "win32" ? "windows" : probe.platform === "darwin" ? "macos" : "linux";

  return {
    ...probe,
    env,
    osLabel,
    installed,
    mode,
    reason,
    canDocker,
    canNative,
  };
}

export function planSqlMigrations(
  allFiles,
  appliedFilenames,
  hasDeploymentsTable,
  hasLatestMarkerTable
) {
  const post14 = [...allFiles]
    .filter((f) => {
      const n = Number(f.split("-")[0]);
      return Number.isInteger(n) && n >= 15 && f.endsWith(".sql");
    })
    .sort((a, b) => Number(a.split("-")[0]) - Number(b.split("-")[0]));

  if (!hasDeploymentsTable) {
    if (hasLatestMarkerTable) {
      return {
        needsBootstrapRecord: true,
        toSeed: post14,
        pending: [],
      };
    }
    return {
      needsBootstrapRecord: true,
      toSeed: [],
      pending: post14,
    };
  }

  const appliedSet = new Set(appliedFilenames);
  const pending = post14.filter((f) => !appliedSet.has(f));
  return {
    needsBootstrapRecord: false,
    toSeed: [],
    pending,
  };
}

export function buildCronLine({ repoDir, rcloneRemote = "", hour = 2, minute = 0 }) {
  const h = Number(hour);
  const m = Number(minute);
  if (!Number.isInteger(h) || h < 0 || h > 23) throw new Error("Jam cron harus 0-23.");
  if (!Number.isInteger(m) || m < 0 || m > 59) throw new Error("Menit cron harus 0-59.");
  const remotePart = rcloneRemote ? `RCLONE_REMOTE="${rcloneRemote}" ` : "";
  return `${m} ${h} * * * umask 077 && ${remotePart}/bin/bash "${repoDir}/scripts/backup-lumapos.sh" >> /var/log/lumapos-backup.log 2>&1 # lumapos-auto-backup`;
}

export function removeCronLines(crontabText) {
  return (crontabText || "")
    .split(/\r?\n/)
    .filter((line) => !line.includes("lumapos-auto-backup") && !line.includes("/scripts/backup-lumapos.sh"))
    .join("\n")
    .trimEnd();
}

function commandExists(cmd) {
  const probe = process.platform === "win32" ? "where.exe" : "which";
  const r = spawnSync(probe, [cmd], { encoding: "utf8", stdio: "pipe" });
  return r.status === 0;
}

function runSync(cmd, args, opts = {}) {
  return spawnSync(cmd, args, {
    cwd: opts.cwd || ROOT,
    encoding: "utf8",
    input: opts.input,
    env: opts.env || process.env,
    stdio: opts.inherit ? "inherit" : "pipe",
  });
}

function runChecked(cmd, args, opts = {}) {
  const r = runSync(cmd, args, { ...opts, inherit: opts.inherit ?? true });
  if (r.error || r.status !== 0) {
    const detail = r.stderr ? ` (${r.stderr.trim().split(/\r?\n/).pop()})` : "";
    throw new Error(`Perintah ${cmd} ${args[0] || ""} gagal${detail}.`);
  }
  return r;
}

function npmBin() {
  return process.platform === "win32" ? "npm.cmd" : "npm";
}

const useColor = Boolean(process.stdout.isTTY && !process.env.NO_COLOR);
const C = {
  accent: useColor ? "\x1b[38;5;141m" : "",
  ok: useColor ? "\x1b[32m" : "",
  warn: useColor ? "\x1b[33m" : "",
  err: useColor ? "\x1b[31m" : "",
  dim: useColor ? "\x1b[2m" : "",
  bold: useColor ? "\x1b[1m" : "",
  reset: useColor ? "\x1b[0m" : "",
};

function clearScreen() {
  if (process.stdout.isTTY) process.stdout.write("\x1b[2J\x1b[H");
}

async function runStep(label, cmd, args, opts = {}) {
  if (opts.verbose) {
    console.log(`${C.accent}-->${C.reset} ${label}`);
    runChecked(cmd, args, opts);
    return;
  }

  const startedAt = Date.now();
  const frames = ["|", "/", "-", "\\"];
  let idx = 0;
  let output = "";

  await new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd || ROOT,
      env: opts.env || process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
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
          process.stdout.write(`\r  ${C.ok}[OK]${C.reset} ${label} ${C.dim}(${sec}s)${C.reset}\x1b[K\n`);
        } else {
          console.log(`  [OK] ${label} (${sec}s)`);
        }
        resolve();
        return;
      }
      if (process.stdout.isTTY) {
        process.stdout.write(`\r  ${C.err}[GAGAL]${C.reset} ${label} ${C.dim}(${sec}s)${C.reset}\x1b[K\n`);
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
      reject(new Error(`${label} gagal.`));
    };

    child.on("error", (err) => finish(1, err.message));
    child.on("exit", (code) => finish(code ?? 1));
  });
}

function psqlBin() {
  return process.platform === "win32" ? "psql.exe" : "psql";
}

function pgDumpBin() {
  return process.platform === "win32" ? "pg_dump.exe" : "pg_dump";
}

function backupDir() {
  return process.env.BACKUP_DIR
    ? path.resolve(process.env.BACKUP_DIR)
    : path.join(os.homedir(), "lumapos-backups");
}

function formatStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(
    date.getHours()
  )}${pad(date.getMinutes())}`;
}

function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(readFileSync(filePath));
  return hash.digest("hex");
}

function probeSystem() {
  const envPath = path.join(ROOT, ".env.local");
  const hasEnv = existsSync(envPath);
  const envText = hasEnv ? readFileSync(envPath, "utf8") : "";
  const dockerInstalled = commandExists("docker");
  let dockerComposeOk = false;
  let dockerDaemonUp = false;
  let dockerContainers = [];

  if (dockerInstalled) {
    const comp = runSync("docker", ["compose", "version"]);
    dockerComposeOk = comp.status === 0;
    const info = runSync("docker", ["info", "--format", "{{.ServerVersion}}"]);
    dockerDaemonUp = info.status === 0;
    if (dockerDaemonUp) {
      const ps = runSync("docker", ["ps", "-a", "--format", "{{.Names}}"]);
      if (ps.status === 0 && ps.stdout) {
        dockerContainers = ps.stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
    }
  }

  let hasLumaposService = false;
  const hasSystemd =
    process.platform === "linux" &&
    commandExists("systemctl") &&
    existsSync("/run/systemd/system");
  if (hasSystemd) {
    hasLumaposService = existsSync("/etc/systemd/system/lumapos.service");
  }

  const hasRclone = commandExists("rclone");
  let rcloneRemotes = [];
  if (hasRclone) {
    const rem = runSync("rclone", ["listremotes"]);
    if (rem.status === 0 && rem.stdout) {
      rcloneRemotes = rem.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }

  return {
    platform: process.platform,
    hasEnv,
    envText,
    dockerInstalled,
    dockerComposeOk,
    dockerDaemonUp,
    dockerContainers,
    hasNode: true,
    nodeMajor: Number(process.versions.node.split(".")[0]),
    hasPsql: commandExists(psqlBin()),
    hasPgDump: commandExists(pgDumpBin()),
    hasSystemd,
    hasLumaposService,
    hasRclone,
    rcloneRemotes,
    hasCloudflared: commandExists("cloudflared"),
    hasNextBuild: existsSync(path.join(ROOT, ".next", "BUILD_ID")),
  };
}

async function checkWebHealth(url = "http://127.0.0.1:3200/api/health", timeoutMs = 2500) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { ok: false, status: res.status };
    const data = await res.json();
    return {
      ok: data?.status === "ok" && data?.database === "connected",
      data,
    };
  } catch {
    return { ok: false };
  }
}

async function waitForHealth(maxSeconds = 25) {
  for (let i = 0; i < maxSeconds; i += 1) {
    const health = await checkWebHealth();
    if (health.ok) return true;
    await wait(1000);
  }
  return false;
}

function writeAtomic(targetPath, buffer, mode = 0o600) {
  const dir = path.dirname(targetPath);
  const tmp = path.join(dir, `.tmp.${path.basename(targetPath)}.${process.pid}`);
  writeFileSync(tmp, buffer, { mode });
  renameSync(tmp, targetPath);
  if (process.platform !== "win32") {
    try {
      chmodSync(targetPath, mode);
    } catch {
      /* ignore */
    }
  }
}

async function ask(rl, promptText, defaultAnswer = "") {
  if (!rl) return defaultAnswer;
  const answer = await rl.question(promptText);
  const trimmed = answer.trim();
  return trimmed === "" ? defaultAnswer : trimmed;
}

async function askHiddenPassword(promptText) {
  if (process.platform === "win32") {
    const ps = runSync("powershell.exe", [
      "-NoProfile",
      "-Command",
      `$p = Read-Host '${promptText.replace(/'/g, "''")}' -AsSecureString; [System.Net.NetworkCredential]::new('', $p).Password`,
    ]);
    if (ps.status === 0) return ps.stdout.replace(/\r?\n$/, "");
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(`${promptText}: `);
  } finally {
    rl.close();
  }
}

function runAsRoot(args) {
  if (typeof process.getuid === "function" && process.getuid() === 0) {
    return runSync(args[0], args.slice(1), { inherit: true });
  }
  if (commandExists("sudo")) {
    return runSync("sudo", args, { inherit: true });
  }
  throw new Error("Membutuhkan hak root/sudo untuk mengelola layanan systemd.");
}

function setupSystemdService() {
  if (process.platform !== "linux" || !existsSync("/run/systemd/system")) {
    console.log("[INFO] systemd tidak tersedia di lingkungan ini.");
    return;
  }
  const nodePath = process.execPath;
  const currentUser = process.env.SUDO_USER || os.userInfo().username || "root";
  const unit = `[Unit]
Description=LumaPOS POS & Akuntansi
After=network.target postgresql.service

[Service]
Type=simple
User=${currentUser}
WorkingDirectory=${ROOT}
Environment=NODE_ENV=production
ExecStart=${nodePath} node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3200
Restart=on-failure
RestartSec=5
UMask=0077

[Install]
WantedBy=multi-user.target
`;
  const tmpUnit = path.join(os.tmpdir(), `lumapos-${process.pid}.service`);
  writeFileSync(tmpUnit, unit, "utf8");
  try {
    runAsRoot(["cp", tmpUnit, "/etc/systemd/system/lumapos.service"]);
    runAsRoot(["systemctl", "daemon-reload"]);
    runAsRoot(["systemctl", "enable", "--now", "lumapos.service"]);
    console.log("[OK] Layanan auto-start systemd (lumapos.service) aktif.");
  } finally {
    rmSync(tmpUnit, { force: true });
  }
}

async function cmdInstall(opts, envInfo, rl) {
  const targetMode =
    opts.mode !== "auto" ? opts.mode : envInfo.mode;

  if (opts.mode === "docker") {
    runChecked(process.execPath, [path.join(ROOT, "scripts", "install.mjs"), "docker"]);
    return;
  }

  if (existsSync(path.join(ROOT, ".env.local"))) {
    throw new Error("Konfigurasi .env.local sudah ada. Gunakan menu [2] Update atau cek status.");
  }

  if (targetMode === "docker") {
    if (!envInfo.canDocker) {
      console.log("[ERROR] Docker Compose v2 atau Docker daemon belum aktif.");
      console.log("        Pasang/nyalakan Docker terlebih dahulu, atau jalankan dengan --mode native.");
      process.exitCode = 1;
      return;
    }
    runChecked(process.execPath, [path.join(ROOT, "scripts", "install.mjs"), "docker"]);
    return;
  }

  if (!envInfo.hasPsql) {
    console.log("[ERROR] PostgreSQL 16 (psql) tidak ditemukan di PATH.");
    if (process.platform === "win32") {
      console.log("        Pasang PostgreSQL 16 untuk Windows dan tambahkan folder bin ke PATH.");
    } else {
      console.log("        Pasang Node.js 24 & PostgreSQL 16 terlebih dahulu (lihat README.md).");
    }
    process.exitCode = 1;
    return;
  }
  if (envInfo.nodeMajor < 24) {
    throw new Error(`Dibutuhkan Node.js 24+ untuk instalasi native (terdeteksi v${envInfo.nodeMajor}).`);
  }

  await runStep("Memasang dependensi npm (npm ci)", npmBin(), ["ci", "--no-audit", "--no-fund", "--loglevel=error"], {
    verbose: opts.verbose,
  });

  let setupPassword = process.env.LUMAPOS_SETUP_PASSWORD || "";
  if (!setupPassword) {
    if (opts.nonInteractive) {
      throw new Error("Setel LUMAPOS_SETUP_PASSWORD untuk instalasi native non-interaktif.");
    }
    setupPassword = await askHiddenPassword("Sandi administrator PostgreSQL lokal (postgres)");
  }

  console.log("[2/4] Menyiapkan database PostgreSQL 16, 3 role terbatas & .env.local...");
  const childEnv = { ...process.env, LUMAPOS_SETUP_PASSWORD: setupPassword };
  const installRes = runSync(process.execPath, [path.join(ROOT, "scripts", "install.mjs"), "native"], {
    env: childEnv,
    inherit: true,
  });
  setupPassword = "";
  if (installRes.status !== 0) throw new Error("Inisialisasi database gagal.");

  await runStep("Membangun aplikasi produksi (npm run build)", npmBin(), ["run", "build"], {
    verbose: opts.verbose,
  });

  if (process.platform === "linux" && envInfo.hasSystemd && opts.systemd !== false) {
    let wantSystemd = opts.systemd === true;
    if (!wantSystemd && !opts.nonInteractive) {
      const ans = await ask(rl, "Pasang layanan auto-start systemd (lumapos.service)? [Y/n]: ", "y");
      wantSystemd = /^y(a|es)?$/i.test(ans);
    }
    if (wantSystemd) {
      setupSystemdService();
    }
  }

  console.log("[4/4] Instalasi LumaPOS selesai!");
  console.log("      Untuk menjalankan manual: " + npmBin() + " start -- --hostname 127.0.0.1");
}

function listBackupSets(dir) {
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir);
  const stamps = new Set();
  for (const f of files) {
    const m = f.match(/^lumapos-(?:db|uploads)-(\d{4}-\d{2}-\d{2}_\d{4})\.(?:sql\.gz|dump|tar\.gz|zip)$/);
    if (m) stamps.add(m[1]);
  }
  return [...stamps].sort().reverse().map((stamp) => {
    const sha = path.join(dir, `lumapos-${stamp}.sha256`);
    const items = files.filter((f) => f.includes(stamp));
    return { stamp, hasSha: existsSync(sha), items };
  });
}

async function cmdBackup(opts, envInfo, rl) {
  const dir = backupDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  let remote = process.env.RCLONE_REMOTE || "";
  if (!remote && !opts.nonInteractive && envInfo.rcloneRemotes.length > 0) {
    console.log("Remote rclone terdeteksi:", envInfo.rcloneRemotes.join(", "));
    const ans = await ask(
      rl,
      `Unggah juga ke rclone? Ketik nama tujuan (mis. ${envInfo.rcloneRemotes[0]}lumapos-backups) atau Enter untuk lokal saja: `,
      ""
    );
    remote = ans;
  }

  if (envInfo.mode === "docker" && process.platform !== "win32") {
    const childEnv = { ...process.env, BACKUP_DIR: dir };
    if (remote) childEnv.RCLONE_REMOTE = remote;
    await runStep(
      remote ? `Backup data + unggah ke ${remote}` : "Backup data lokal (DB + uploads + SHA-256)",
      "bash",
      [path.join(ROOT, "scripts", "backup-lumapos.sh")],
      { env: childEnv, verbose: opts.verbose }
    );
    return;
  }

  const stamp = formatStamp();
  const shaLines = [];
  const produced = [];

  if (envInfo.mode === "docker") {
    const dbUser = envInfo.env.POSTGRES_USER || "lumapos";
    const dbName = envInfo.env.POSTGRES_DB || "lumapos_db";
    const dbOut = path.join(dir, `lumapos-db-${stamp}.sql.gz`);
    const upOut = path.join(dir, `lumapos-uploads-${stamp}.tar.gz`);

    console.log(`[1/3] Mengambil dump PostgreSQL container lumapos-db...`);
    const dumpRes = spawnSync(
      "docker",
      ["exec", "lumapos-db", "pg_dump", "-U", dbUser, "-d", dbName, "--no-owner", "--no-acl"],
      { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 }
    );
    if (dumpRes.status !== 0) throw new Error("Dump PostgreSQL dari container gagal.");
    writeFileSync(dbOut, gzipSync(dumpRes.stdout, { level: 9 }), { mode: 0o600 });
    produced.push(dbOut);

    console.log(`[2/3] Mengarsipkan folder /app/uploads dari lumapos-web...`);
    const tarRes = spawnSync("docker", ["exec", "lumapos-web", "tar", "-czf", "-", "-C", "/app", "uploads"], {
      cwd: ROOT,
      maxBuffer: 256 * 1024 * 1024,
    });
    if (tarRes.status !== 0) throw new Error("Arsip unggahan dari container gagal.");
    writeFileSync(upOut, tarRes.stdout, { mode: 0o600 });
    produced.push(upOut);
  } else {
    if (!envInfo.hasPgDump) throw new Error("pg_dump tidak ditemukan di PATH.");
    const dbOut = path.join(dir, `lumapos-db-${stamp}.dump`);
    let pgPass = process.env.PGPASSWORD || "";
    if (!pgPass && !opts.nonInteractive) {
      pgPass = await askHiddenPassword("Sandi administrator PostgreSQL (postgres) untuk pg_dump");
    }
    console.log(`[1/3] Mengambil dump PostgreSQL lokal (lumapos_db)...`);
    const dumpRes = runSync(
      pgDumpBin(),
      ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", "lumapos_db", "-Fc", "-f", dbOut],
      { env: { ...process.env, PGPASSWORD: pgPass }, inherit: true }
    );
    pgPass = "";
    if (dumpRes.status !== 0) throw new Error("pg_dump database gagal.");
    produced.push(dbOut);

    const uploadDir = path.resolve(ROOT, envInfo.env.UPLOAD_DIR || "./uploads");
    if (existsSync(uploadDir)) {
      if (process.platform === "win32") {
        const zipOut = path.join(dir, `lumapos-uploads-${stamp}.zip`);
        console.log(`[2/3] Mengarsipkan folder unggahan (${uploadDir})...`);
        runChecked("powershell.exe", [
          "-NoProfile",
          "-Command",
          `Compress-Archive -Path '${uploadDir.replace(/'/g, "''")}\\*' -DestinationPath '${zipOut.replace(/'/g, "''")}' -Force`,
        ]);
        produced.push(zipOut);
      } else {
        const tarOut = path.join(dir, `lumapos-uploads-${stamp}.tar.gz`);
        console.log(`[2/3] Mengarsipkan folder unggahan (${uploadDir})...`);
        runChecked("tar", ["-czf", tarOut, "-C", path.dirname(uploadDir), path.basename(uploadDir)]);
        produced.push(tarOut);
      }
    }
  }

  for (const f of produced) {
    shaLines.push(`${sha256File(f)}  ${path.basename(f)}`);
  }
  const shaPath = path.join(dir, `lumapos-${stamp}.sha256`);
  writeFileSync(shaPath, shaLines.join("\n") + "\n", { mode: 0o600 });
  produced.push(shaPath);
  console.log(`[3/3] Backup tersimpan di ${dir} (${stamp}).`);

  if (remote) {
    if (!envInfo.hasRclone) throw new Error("rclone tidak ditemukan di PATH.");
    for (const f of produced) {
      runChecked("rclone", ["copy", f, remote, "--immutable"]);
    }
    console.log(`[OK] Seluruh berkas backup terkirim ke ${remote}.`);
  }
}

async function cmdRestore(opts, envInfo) {
  if (envInfo.mode === "docker" && process.platform !== "win32") {
    runChecked("bash", [path.join(ROOT, "restore.sh"), ...opts.subArgs]);
    return;
  }
  const dir = backupDir();
  const sets = listBackupSets(dir);
  console.log(`Daftar backup di ${dir}:`);
  if (sets.length === 0) {
    console.log("  (Belum ada arsip backup)");
    return;
  }
  for (const s of sets.slice(0, 10)) {
    let shaStatus = "tanpa .sha256";
    if (s.hasSha) {
      const lines = readFileSync(path.join(dir, `lumapos-${s.stamp}.sha256`), "utf8")
        .split(/\r?\n/)
        .filter(Boolean);
      const valid = lines.every((line) => {
        const [expected, file] = line.trim().split(/\s+/);
        const target = path.join(dir, file);
        return existsSync(target) && sha256File(target) === expected;
      });
      shaStatus = valid ? "SHA-256 VALID" : "SHA-256 TIDAK COCOK";
    }
    console.log(`  - ${s.stamp} | ${shaStatus} | ${s.items.join(", ")}`);
  }
  console.log("");
  console.log("Panduan pemulihan:");
  if (envInfo.mode === "docker") {
    console.log("  1) Hentikan web: docker compose --env-file .env.local stop lumapos-web");
    console.log("  2) Pulihkan DB : gzip -dc <file.sql.gz> | docker exec -i lumapos-db psql -U lumapos -d lumapos_db");
  } else {
    console.log("  1) Hentikan web LumaPOS.");
    console.log("  2) Pulihkan DB : pg_restore -h 127.0.0.1 -U postgres -d lumapos_db --clean --if-exists <file.dump>");
    console.log("  3) Terapkan ulang izin role dari db/admin/auth-role.sql, runtime-roles.sql, restore-access.sql.");
  }
}

function runDbSql(envInfo, sqlText, adminPassword = "") {
  if (envInfo.mode === "docker") {
    const dbUser = envInfo.env.POSTGRES_USER || "lumapos";
    const dbName = envInfo.env.POSTGRES_DB || "lumapos_db";
    const r = runSync(
      "docker",
      ["exec", "-i", "lumapos-db", "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", dbUser, "-d", dbName],
      { input: sqlText }
    );
    if (r.status !== 0) throw new Error(`Eksekusi SQL container gagal: ${r.stderr}`);
    return (r.stdout || "").trim();
  }
  const r = runSync(
    psqlBin(),
    ["-w", "-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-d", "lumapos_db"],
    {
      input: sqlText,
      env: { ...process.env, PGPASSWORD: adminPassword },
    }
  );
  if (r.status !== 0) throw new Error(`Eksekusi SQL lokal gagal: ${r.stderr}`);
  return (r.stdout || "").trim();
}

async function cmdUpdate(opts, envInfo) {
  if (!envInfo.hasEnv) {
    throw new Error(".env.local tidak ditemukan. Jalankan Install terlebih dahulu.");
  }
  if (existsSync(path.join(ROOT, ".git", "lumapos-restore.pending"))) {
    throw new Error("Restore sebelumnya belum selesai. Periksa bash restore.sh rollback terlebih dahulu.");
  }
  if (!opts.skipGit) {
    const remote = runSync("git", ["remote", "get-url", "origin"]).stdout.trim();
    if (!OFFICIAL_REPO_RE.test(remote)) {
      throw new Error(`Remote origin tidak sesuai (${remote}). Hanya repo resmi vnzzgthb/lumapos yang diizinkan.`);
    }
    const branch = runSync("git", ["branch", "--show-current"]).stdout.trim();
    if (branch !== "main") {
      throw new Error(`Saat ini berada di branch '${branch}'. Pindah ke branch 'main' terlebih dahulu.`);
    }
    const dirty = runSync("git", ["-c", "core.fileMode=false", "diff", "--quiet", "HEAD", "--"]);
    if (dirty.status !== 0) {
      throw new Error("Ada perubahan lokal yang belum di-commit. Update dibatalkan agar tidak menimpa file Anda.");
    }
    console.log(`${C.bold}Update LumaPOS (${envInfo.mode})${C.reset}`);
    await runStep("Mengambil pembaruan kode dari GitHub (main)", "git", ["fetch", "-q", "--no-tags", "origin", "refs/heads/main"], {
      verbose: opts.verbose,
    });
    await runStep(
      "Menerapkan perubahan kode (fast-forward)",
      "git",
      ["-c", "core.fileMode=false", "merge", "--ff-only", "--no-overwrite-ignore", "FETCH_HEAD"],
      { verbose: opts.verbose }
    );
  } else {
    console.log(`${C.bold}Update LumaPOS (${envInfo.mode})${C.reset}`);
  }

  await cmdBackup({ ...opts, nonInteractive: true }, envInfo, null);
  const envSnapDir = path.join(backupDir(), "env-snapshots");
  mkdirSync(envSnapDir, { recursive: true, mode: 0o700 });
  copyFileSync(path.join(ROOT, ".env.local"), path.join(envSnapDir, `env-${formatStamp()}.local`));

  const tplPath = path.join(ROOT, ".env.example");
  if (existsSync(tplPath)) {
    const origBuf = readFileSync(path.join(ROOT, ".env.local"));
    const { buffer: nextBuf, added } = supplementEnvText(origBuf, readFileSync(tplPath, "utf8"));
    if (added.length > 0) {
      writeAtomic(path.join(ROOT, ".env.local"), nextBuf, 0o600);
      console.log(`      Opsi baru ditambahkan sebagai komentar di .env.local: ${added.join(", ")}`);
    }
  }

  console.log("[3/5] Memeriksa migrasi SQL baru...");
  let pgPass = process.env.PGPASSWORD || "";
  if (envInfo.mode === "native" && !pgPass && !opts.nonInteractive) {
    pgPass = await askHiddenPassword("Sandi PostgreSQL (postgres) untuk cek/terapkan migrasi SQL");
  }

  const allInitSql = readdirSync(path.join(ROOT, "db", "init")).filter((f) => f.endsWith(".sql"));
  const hasDepTable =
    runDbSql(envInfo, "SELECT to_regclass('public.lumapos_deployments') IS NOT NULL;", pgPass) === "t";
  const hasLatestMarker =
    runDbSql(envInfo, "SELECT to_regclass('public.platform_email_jobs') IS NOT NULL;", pgPass) === "t";
  const applied = hasDepTable
    ? runDbSql(envInfo, "SELECT filename FROM public.lumapos_deployments ORDER BY version;", pgPass)
        .split(/\r?\n/)
        .filter(Boolean)
    : [];
  const plan = planSqlMigrations(allInitSql, applied, hasDepTable, hasLatestMarker);

  if (plan.needsBootstrapRecord) {
    const seedValues = plan.toSeed
      .map((f) => `(${Number(f.split("-")[0])}, '${f.replace(/'/g, "''")}')`)
      .join(", ");
    const bootstrapSql = `BEGIN;
CREATE TABLE IF NOT EXISTS public.lumapos_deployments (
  version INTEGER PRIMARY KEY,
  filename TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
REVOKE ALL ON public.lumapos_deployments FROM PUBLIC;
${seedValues ? `INSERT INTO public.lumapos_deployments(version, filename) VALUES ${seedValues} ON CONFLICT (version) DO NOTHING;` : ""}
COMMIT;`;
    runDbSql(envInfo, bootstrapSql, pgPass);
  }

  if (plan.pending.length > 0) {
    console.log(`      Menerapkan ${plan.pending.length} migrasi baru: ${plan.pending.join(", ")}`);
    for (const file of plan.pending) {
      const ver = Number(file.split("-")[0]);
      const body = readFileSync(path.join(ROOT, "db", "init", file), "utf8");
      const tx = `BEGIN;\n${body}\nINSERT INTO public.lumapos_deployments(version, filename) VALUES (${ver}, '${file.replace(/'/g, "''")}') ON CONFLICT (version) DO NOTHING;\nCOMMIT;`;
      runDbSql(envInfo, tx, pgPass);
    }
    for (const adminFile of ["auth-role.sql", "runtime-roles.sql", "restore-access.sql"]) {
      const p = path.join(ROOT, "db", "admin", adminFile);
      if (existsSync(p)) runDbSql(envInfo, readFileSync(p, "utf8"), pgPass);
    }
  } else {
    console.log("      Skema database sudah mutakhir.");
  }
  pgPass = "";

  if (envInfo.mode === "docker") {
    const sha = runSync("git", ["rev-parse", "HEAD"]).stdout.trim() || "local";
    await runStep(
      "Membangun ulang & menyalakan lumapos-web",
      "docker",
      ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml", "up", "-d", "--build", "--no-deps", "lumapos-web"],
      { env: { ...process.env, LUMAPOS_WEB_IMAGE: `lumapos-main:${sha}` }, verbose: opts.verbose }
    );
  } else {
    const wasServiceActive =
      envInfo.hasLumaposService &&
      runSync("systemctl", ["is-active", "--quiet", "lumapos.service"]).status === 0;
    if (wasServiceActive) runAsRoot(["systemctl", "stop", "lumapos.service"]);
    await runStep("Memasang dependensi npm (npm ci)", npmBin(), ["ci", "--no-audit", "--no-fund", "--loglevel=error"], {
      verbose: opts.verbose,
    });
    await runStep("Membangun aplikasi produksi (npm run build)", npmBin(), ["run", "build"], {
      verbose: opts.verbose,
    });
    if (wasServiceActive) {
      runAsRoot(["systemctl", "start", "lumapos.service"]);
    }
  }

  if (envInfo.mode === "docker" || envInfo.hasLumaposService) {
    const ok = await waitForHealth(25);
    if (!ok) {
      throw new Error("Aplikasi belum merespons /api/health dalam 25 detik. Cek log dengan menu [9].");
    }
    console.log(`  ${C.ok}[OK]${C.reset} Pemeriksaan kesehatan (/api/health) lulus`);
    console.log(`${C.ok}Update LumaPOS selesai!${C.reset}`);
  } else {
    console.log(`${C.ok}Build selesai.${C_RESET} Jalankan ulang server dengan menu [3] Start / Restart.`);
  }
}

async function cmdStartOrRestart(envInfo, opts = {}) {
  if (envInfo.mode === "docker") {
    if (!envInfo.hasEnv) throw new Error(".env.local tidak ditemukan. Jalankan Install terlebih dahulu.");
    await runStep("Menyalakan container Docker LumaPOS", "docker", ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml", "up", "-d"], { verbose: opts.verbose });
    await runStep("Memulai ulang lumapos-web", "docker", ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml", "restart", "lumapos-web"], { verbose: opts.verbose });
    const ok = await waitForHealth(20);
    console.log(ok ? `${C.ok}[OK] Layanan Docker aktif & sehat (:3200).${C_RESET}` : `${C.warn}[PERINGATAN] Container berjalan, cek /api/health via menu [9] Logs.${C_RESET}`);
    return;
  }
  if (envInfo.hasLumaposService) {
    runAsRoot(["systemctl", "restart", "lumapos.service"]);
    const ok = await waitForHealth(20);
    console.log(ok ? "[OK] Layanan systemd lumapos.service aktif & sehat (:3200)." : "[PERINGATAN] Cek log via menu [9].");
    return;
  }
  console.log("[INFO] Menjalankan LumaPOS di port 3200 (tekan Ctrl+C untuk berhenti)...");
  runChecked(npmBin(), ["start", "--", "--hostname", "127.0.0.1"]);
}

async function cmdStop(envInfo, opts = {}) {
  if (envInfo.mode === "docker") {
    await runStep("Menghentikan container LumaPOS", "docker", ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml", "stop"], { verbose: opts.verbose });
    return;
  }
  if (envInfo.hasLumaposService) {
    runAsRoot(["systemctl", "stop", "lumapos.service"]);
    console.log("[OK] Layanan lumapos.service dihentikan.");
    return;
  }
  console.log("[INFO] Untuk mode terminal foreground, tekan Ctrl+C di jendela terminal yang menjalankan LumaPOS.");
}

async function cmdDoctor(envInfo) {
  const health = await checkWebHealth();
  const gitRev = runSync("git", ["rev-parse", "--short", "HEAD"]).stdout.trim() || "-";
  const gitBranch = runSync("git", ["branch", "--show-current"]).stdout.trim() || "-";
  const sets = listBackupSets(backupDir());
  const siteUrl = envInfo.env.NEXT_PUBLIC_SITE_URL || "(belum disetel)";
  const demoMode = envInfo.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW || "false";

  console.log("================================================================");
  console.log("  DIAGNOSTIK & STATUS SERVER LUMAPOS");
  console.log("================================================================");
  console.log(`  OS / Platform     : ${envInfo.osLabel} (${process.arch})`);
  console.log(`  Mode Terdeteksi   : ${envInfo.mode} (${envInfo.reason})`);
  console.log(`  Folder Proyek     : ${ROOT}`);
  console.log(`  Git Branch/Commit : ${gitBranch} @ ${gitRev}`);
  console.log(`  Konfigurasi       : ${envInfo.hasEnv ? ".env.local tersedia" : "BELUM ADA (.env.local)"}`);
  console.log(`  Origin Situs      : ${siteUrl} (Demo mode: ${demoMode})`);
  console.log(`  Node.js           : v${process.versions.node}`);
  console.log(`  Docker Compose    : ${envInfo.canDocker ? "Aktif & siap" : envInfo.dockerInstalled ? "Terpasang (daemon mati/izin)" : "Tidak terpasang"}`);
  console.log(`  PostgreSQL CLI    : ${envInfo.hasPsql ? "psql tersedia" : "Tidak ada di PATH"}`);
  console.log(`  Systemd Service   : ${envInfo.hasLumaposService ? "lumapos.service terpasang" : "Tidak dipakai"}`);
  console.log(`  Status Web (:3200): ${health.ok ? "SEHAT (DB connected)" : "Mati / Belum merespons"}`);
  console.log(`  Backup Lokal      : ${sets.length} set di ${backupDir()}${sets[0] ? ` (terbaru: ${sets[0].stamp})` : ""}`);
  console.log(`  Rclone            : ${envInfo.hasRclone ? `Siap (${envInfo.rcloneRemotes.join(", ") || "belum ada remote"})` : "Tidak terpasang"}`);
  console.log(`  Cloudflared       : ${envInfo.hasCloudflared ? "Siap" : "Tidak terpasang"}`);
  console.log("================================================================");
}

async function cmdAudit(opts, envInfo, rl) {
  let sub = AUDIT_SUBCOMMANDS.has(opts.command) ? opts.command : (opts.subArgs[0] || "");
  if (!sub && !opts.nonInteractive) {
    console.log("Pilih jenis audit/operasi:");
    console.log("  [1] ready   - Pemeriksaan kesiapan produksi lengkap");
    console.log("  [2] launch  - Audit peluncuran komersial & langganan");
    console.log("  [3] verify  - Cocokkan image/volume/domain web aktif");
    console.log("  [4] check   - Cek prasyarat update tanpa ubah layanan");
    const c = await ask(rl, "Pilihan [1-4]: ", "1");
    sub = { "1": "ready", "2": "launch", "3": "verify", "4": "check" }[c] || "ready";
  }
  sub = sub || "ready";

  if (envInfo.mode === "docker" && process.platform !== "win32" && commandExists("python3")) {
    runChecked("python3", ["-B", path.join(ROOT, "update.py"), sub]);
    return;
  }

  console.log(`[Audit Lintas-Platform (${envInfo.mode}) · ${sub}]`);
  const issues = [];
  if (!envInfo.hasEnv) issues.push(".env.local tidak ditemukan.");
  if (envInfo.env.LUMAPOS_REQUIRE_RLS !== "true") issues.push("LUMAPOS_REQUIRE_RLS harus true di produksi.");
  if (envInfo.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true") issues.push("Matikan NEXT_PUBLIC_ENABLE_DEMO_PREVIEW=false.");
  if ((envInfo.env.AUTH_SECRET || "").length < 32 || (envInfo.env.AUTH_SECRET || "").startsWith("GANTI_")) {
    issues.push("AUTH_SECRET minimal 32 karakter dan bukan placeholder.");
  }
  if ((envInfo.env.PLATFORM_ADMIN_PASSWORD || "").length < 16) {
    issues.push("PLATFORM_ADMIN_PASSWORD disarankan minimal 16 karakter.");
  }
  const health = await checkWebHealth();
  if (!health.ok) issues.push("Web (:3200/api/health) belum merespons sehat.");
  const sets = listBackupSets(backupDir());
  if (sets.length === 0) issues.push("Belum ada backup lokal di " + backupDir());

  if (issues.length === 0) {
    console.log("[OK] Pemeriksaan dasar lulus.");
  } else {
    for (const msg of issues) console.log("  [PERIKSA]", msg);
    process.exitCode = 1;
  }
}

function cmdLogs(envInfo) {
  if (envInfo.mode === "docker") {
    console.log("--- Log terakhir lumapos-web ---");
    runSync("docker", ["logs", "--tail", "60", "lumapos-web"], { inherit: true });
  } else if (envInfo.hasLumaposService) {
    console.log("--- Log systemd lumapos.service ---");
    runSync("journalctl", ["-u", "lumapos.service", "-n", "60", "--no-pager"], { inherit: true });
  } else {
    console.log("[INFO] Mode terminal aktif: log aplikasi tampil langsung di terminal tempat Anda menjalankan npm start.");
  }
  const backupLog = "/var/log/lumapos-backup.log";
  if (process.platform !== "win32" && existsSync(backupLog)) {
    console.log("\n--- Log terakhir backup (/var/log/lumapos-backup.log) ---");
    const lines = readFileSync(backupLog, "utf8").split(/\r?\n/).slice(-25).join("\n");
    console.log(lines);
  }
}

async function cmdTunnel(envInfo) {
  if (!envInfo.hasCloudflared) {
    console.log("[ERROR] cloudflared belum terpasang di sistem ini.");
    if (process.platform === "win32") {
      console.log("        Pasang di Windows: winget install Cloudflare.cloudflared");
    } else if (process.platform === "darwin") {
      console.log("        Pasang di macOS: brew install cloudflared");
    } else {
      console.log("        Pasang di Ubuntu/Debian: lihat https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/");
    }
    process.exitCode = 1;
    return;
  }

  const health = await checkWebHealth();
  if (!health.ok) {
    console.log("[PERINGATAN] Web LumaPOS di http://127.0.0.1:3200 belum aktif. Jalankan menu [3] terlebih dahulu agar tunnel bisa melayani halaman.");
  }

  const token = process.env.CLOUDFLARE_TUNNEL_TOKEN || envInfo.env.CLOUDFLARE_TUNNEL_TOKEN || "";
  const args = token
    ? ["tunnel", "--no-autoupdate", "run"]
    : ["tunnel", "--url", "http://127.0.0.1:3200"];
  console.log(
    token
      ? "[INFO] Menjalankan Cloudflare Tunnel permanen (token dari env)..."
      : "[INFO] Menjalankan Cloudflare Quick Tunnel sementara ke http://127.0.0.1:3200 (Tekan Ctrl+C untuk berhenti)..."
  );

  await new Promise((resolve) => {
    const child = spawn("cloudflared", args, {
      cwd: ROOT,
      stdio: "inherit",
      env: token ? { ...process.env, TUNNEL_TOKEN: token } : process.env,
    });
    child.on("exit", () => resolve());
    child.on("error", (err) => {
      console.error("[ERROR] Gagal menjalankan cloudflared:", err.message);
      resolve();
    });
  });
}

async function cmdSchedule(opts, envInfo, rl) {
  if (process.platform === "win32") {
    const taskName = "LumaPOS-AutoBackup";
    const existing = runSync("schtasks.exe", ["/Query", "/TN", taskName]);
    console.log(existing.status === 0 ? `Jadwal Windows '${taskName}' saat ini: AKTIF` : `Jadwal Windows '${taskName}' saat ini: Belum ada`);
    if (opts.nonInteractive) return;
    console.log("  [1] Pasang / Perbarui jadwal backup harian (Task Scheduler)");
    console.log("  [2] Hapus jadwal backup");
    console.log("  [0] Kembali");
    const choice = await ask(rl, "Pilihan [0-2]: ", "0");
    if (choice === "1") {
      const timeStr = await ask(rl, "Jam backup harian format HH:MM (default 02:00): ", "02:00");
      const psScript = path.join(ROOT, "lumapos.ps1");
      const action = `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${psScript}" backup -NonInteractive`;
      runChecked("schtasks.exe", ["/Create", "/F", "/SC", "DAILY", "/ST", timeStr, "/TN", taskName, "/TR", action]);
      console.log(`[OK] Task Scheduler '${taskName}' dipasang setiap hari pukul ${timeStr}.`);
    } else if (choice === "2") {
      runSync("schtasks.exe", ["/Delete", "/F", "/TN", taskName], { inherit: true });
      console.log(`[OK] Task Scheduler '${taskName}' dihapus.`);
    }
    return;
  }

  const currentCron = runSync("crontab", ["-l"]);
  const cronText = currentCron.status === 0 ? currentCron.stdout : "";
  const activeLines = cronText
    .split(/\r?\n/)
    .filter((l) => l.includes("lumapos-auto-backup") || l.includes("/scripts/backup-lumapos.sh"));
  console.log("Jadwal backup LumaPOS di crontab saat ini:");
  console.log(activeLines.length ? activeLines.map((l) => "  " + l).join("\n") : "  (Belum terpasang)");
  if (opts.nonInteractive) return;

  console.log("  [1] Pasang / Ubah jadwal backup harian");
  console.log("  [2] Nonaktifkan jadwal backup LumaPOS");
  console.log("  [0] Kembali");
  const choice = await ask(rl, "Pilihan [0-2]: ", "0");
  if (choice === "1") {
    const hourStr = await ask(rl, "Jam backup (0-23, default 2 untuk 02:00): ", "2");
    const minStr = await ask(rl, "Menit (0-59, default 0): ", "0");
    let remote = "";
    if (envInfo.rcloneRemotes.length > 0) {
      console.log("Remote rclone terdeteksi:", envInfo.rcloneRemotes.join(", "));
      remote = await ask(
        rl,
        `Tujuan rclone (mis. ${envInfo.rcloneRemotes[0]}lumapos-backups, Enter untuk lokal saja): `,
        ""
      );
    } else {
      remote = await ask(rl, "Tujuan rclone (opsional, Enter untuk lokal saja): ", "");
    }
    const newLine = buildCronLine({
      repoDir: ROOT,
      rcloneRemote: remote,
      hour: Number(hourStr),
      minute: Number(minStr),
    });
    const cleaned = removeCronLines(cronText);
    const updated = (cleaned ? cleaned + "\n" : "") + newLine + "\n";
    const res = runSync("crontab", ["-"], { input: updated });
    if (res.status !== 0) throw new Error(`Gagal memperbarui crontab: ${res.stderr}`);
    console.log("[OK] Jadwal cron backup otomatis dipasang:");
    console.log("    " + newLine);
  } else if (choice === "2") {
    const cleaned = removeCronLines(cronText);
    const updated = cleaned ? cleaned + "\n" : "";
    const res = runSync("crontab", ["-"], { input: updated });
    if (res.status !== 0) throw new Error(`Gagal memperbarui crontab: ${res.stderr}`);
    console.log("[OK] Jadwal backup otomatis LumaPOS dihapus dari crontab.");
  }
}

async function cmdUninstall(opts, envInfo, rl) {
  const dir = backupDir();
  console.log("================================================================");
  console.log("  UNINSTALL LUMAPOS (AMAN & BERTAHAP)");
  console.log(`  Mode: ${envInfo.mode} | OS: ${envInfo.osLabel}`);
  console.log(`  Catatan: Folder backup (${dir}) TIDAK PERNAH dihapus otomatis.`);
  console.log("================================================================");

  if (opts.dryRun) {
    console.log("[DRY-RUN] Langkah yang akan dijalankan tanpa --dry-run:");
    if (envInfo.mode === "docker") {
      console.log("  1. Hentikan & hapus container via `docker compose --env-file .env.local -f docker-compose.yml down` (tanpa menghapus volume).");
    } else {
      console.log("  1. Hentikan & hapus lumapos.service (bila ada di Linux systemd).");
    }
    console.log("  2. Konfirmasi terpisah hapus artefak build (.next / image lokal).");
    console.log("  3. Konfirmasi terpisah (default: Tidak) hapus data persisten (volume/DB, uploads, .env.local).");
    return;
  }

  let proceed = opts.nonInteractive;
  if (!proceed) {
    const ans = await ask(rl, "Lanjutkan menghentikan layanan & menghapus instalasi aplikasi? [y/N]: ", "n");
    proceed = /^y(a|es)?$/i.test(ans);
  }
  if (!proceed) {
    console.log("Uninstall dibatalkan.");
    return;
  }

  console.log("[1/3] Menghentikan layanan & container...");
  if (envInfo.mode === "docker" && envInfo.dockerInstalled) {
    const args = ["compose"];
    if (envInfo.hasEnv) args.push("--env-file", ".env.local");
    args.push("-f", "docker-compose.yml", "down");
    runSync("docker", args, { inherit: true });
  }
  if (process.platform === "linux" && envInfo.hasLumaposService) {
    runSync("systemctl", ["disable", "--now", "lumapos.service"]);
    try {
      runAsRoot(["systemctl", "disable", "--now", "lumapos.service"]);
      runAsRoot(["rm", "-f", "/etc/systemd/system/lumapos.service"]);
      runAsRoot(["systemctl", "daemon-reload"]);
    } catch {
      /* ignore if no root */
    }
  }

  console.log("[2/3] Membersihkan artefak build (.next)...");
  rmSync(path.join(ROOT, ".next"), { recursive: true, force: true });

  let purgeData = false;
  if (!opts.nonInteractive) {
    const ans = await ask(
      rl,
      "[3/3] Hapus JUGA data persisten (database/volume, uploads, dan .env.local)? [y/N]: ",
      "n"
    );
    if (/^y(a|es)?$/i.test(ans)) {
      const phrase = await ask(rl, "Ketik persis 'HAPUS DATA' untuk konfirmasi penghapusan database & .env.local: ", "");
      purgeData = phrase === "HAPUS DATA";
    }
  }

  if (purgeData) {
    if (envInfo.mode === "docker" && envInfo.dockerInstalled) {
      const args = ["compose"];
      if (envInfo.hasEnv) args.push("--env-file", ".env.local");
      args.push("-f", "docker-compose.yml", "down", "-v", "--rmi", "local");
      runSync("docker", args, { inherit: true });
    } else if (envInfo.hasPsql) {
      const pgPass = await askHiddenPassword("Sandi postgres lokal untuk menghapus database lumapos_db");
      const dropSql = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='lumapos_db' AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS lumapos_db;
DROP ROLE IF EXISTS lumapos_app, lumapos_auth, lumapos_platform;`;
      runSync(
        psqlBin(),
        ["-w", "-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-c", dropSql],
        { env: { ...process.env, PGPASSWORD: pgPass }, inherit: true }
      );
    }
    rmSync(path.join(ROOT, ".env.local"), { force: true });
    rmSync(path.join(ROOT, "uploads"), { recursive: true, force: true });
    console.log("[OK] Data persisten aplikasi dan .env.local telah dihapus.");
  } else {
    console.log("[OK] Data persisten (.env.local, database/volume, uploads) tetap dipertahankan.");
  }
  console.log(`Selesai. Arsip cadangan di ${dir} tetap aman.`);
}

async function showMenu(opts) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      clearScreen();
      const envInfo = detectEnvironment(probeSystem(), opts.mode);
      const health = await checkWebHealth();
      const rev = runSync("git", ["rev-parse", "--short", "HEAD"]).stdout.trim() || "-";
      const statusText = health.ok
        ? `${C.ok}Aktif (:3200)${C.reset}`
        : envInfo.installed
        ? `${C.warn}Siaga / Terpasang${C.reset}`
        : `${C.dim}Belum Terpasang${C.reset}`;
      console.log(`${C.accent}================================================================${C.reset}`);
      console.log(`  ${C.bold}LUMAPOS · MANAJER 1-PINTU${C.reset} ${C.dim}(${rev})${C.reset}`);
      console.log(`  OS: ${envInfo.osLabel} | Mode: ${envInfo.mode} | Web: ${statusText}`);
      console.log(`${C.accent}----------------------------------------------------------------${C.reset}`);
      console.log(`  ${"[1] Install / Pasang".padEnd(31)} [7]  Diagnostik (doctor)`);
      console.log(`  ${"[2] Update (Auto-Backup)".padEnd(31)} [8]  Audit Produksi (ready)`);
      console.log(`  ${"[3] Start / Restart".padEnd(31)} [9]  Lihat Log`);
      console.log(`  ${"[4] Stop Aplikasi".padEnd(31)} [10] Cloudflare Tunnel`);
      console.log(`  ${"[5] Backup Data".padEnd(31)} [11] Jadwal Auto-Backup`);
      console.log(`  ${"[6] Restore Backup".padEnd(31)} [12] Uninstall Aman`);
      console.log("  [0] Keluar");
      console.log(`${C.accent}----------------------------------------------------------------${C.reset}`);

      const choice = await ask(rl, "Pilih menu [0-12]: ", "0");
      if (choice === "0" || choice.toLowerCase() === "q") break;

      const map = {
        "1": "install",
        "2": "update",
        "3": "restart",
        "4": "stop",
        "5": "backup",
        "6": "restore",
        "7": "doctor",
        "8": "audit",
        "9": "logs",
        "10": "tunnel",
        "11": "schedule",
        "12": "uninstall",
      };
      const cmd = map[choice];
      if (!cmd) {
        console.log(`${C.warn}Pilihan tidak dikenal. Masukkan angka 0 sampai 12.${C_reset}`);
        continue;
      }
      console.log("");
      try {
        await runCommand({ ...opts, command: cmd }, envInfo, rl);
      } catch (err) {
        console.error(`${C.err}[ERROR] ${err.message}${C_reset}`);
      }
      if (process.stdout.isTTY) {
        await ask(rl, `\n${C.dim}Tekan Enter untuk kembali ke menu...${C.reset}`, "");
      }
    }
  } finally {
    rl.close();
  }
}

async function runCommand(opts, envInfo, rl) {
  switch (opts.command) {
    case "install":
      await cmdInstall(opts, envInfo, rl);
      break;
    case "update":
      await cmdUpdate(opts, envInfo);
      break;
    case "start":
    case "restart":
      await cmdStartOrRestart(envInfo, opts);
      break;
    case "stop":
      await cmdStop(envInfo, opts);
      break;
    case "backup":
      await cmdBackup(opts, envInfo, rl);
      break;
    case "restore":
      await cmdRestore(opts, envInfo);
      break;
    case "doctor":
    case "status":
      await cmdDoctor(envInfo);
      break;
    case "audit":
    case "ready":
    case "launch":
    case "check":
    case "verify":
    case "rollback":
    case "cleanup":
      await cmdAudit(opts, envInfo, rl);
      break;
    case "logs":
      cmdLogs(envInfo);
      break;
    case "tunnel":
      await cmdTunnel(envInfo);
      break;
    case "schedule":
      await cmdSchedule(opts, envInfo, rl);
      break;
    case "uninstall":
      await cmdUninstall(opts, envInfo, rl);
      break;
    case "help":
      console.log("Penggunaan: lumapos.sh|lumapos.ps1 [install|update|start|stop|backup|restore|doctor|audit|logs|tunnel|schedule|uninstall] [--mode auto|docker|native] [--dry-run] [--non-interactive]");
      break;
    default:
      throw new Error(`Perintah tidak dikenal: ${opts.command}`);
  }
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.command) {
    if (opts.nonInteractive) {
      await cmdDoctor(detectEnvironment(probeSystem(), opts.mode));
      return;
    }
    await showMenu(opts);
    return;
  }

  const envInfo = detectEnvironment(probeSystem(), opts.mode);
  const rl = opts.nonInteractive
    ? null
    : readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    await runCommand(opts, envInfo, rl);
  } finally {
    rl?.close();
  }
}

const isEntry = (() => {
  try {
    return process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
})();

if (isEntry) {
  main().catch((err) => {
    console.error(`[ERROR] ${err.message}`);
    process.exitCode = 1;
  });
}
